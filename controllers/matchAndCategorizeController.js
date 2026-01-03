const qboService = require('../services/qboService');

/**
 * ====================================================================================
 * ACCOUNTING FLOW EXPLANATION (CRITICAL FOR UNDERSTANDING THIS ENDPOINT):
 * ====================================================================================
 * 
 * Supplier Invoice → Bill → Bill Payment → Bank Transaction
 * 
 * IMPORTANT: Supplier invoices are BILLS in QuickBooks, not Invoices.
 * - Invoice = Money customers owe YOU (Sales Invoice)
 * - Bill = Money YOU owe suppliers (Purchase Invoice)
 * 
 * This endpoint:
 * 1. Matches a Bill (supplier invoice) with a bank transaction
 * 2. Categorizes the bank transaction (expense account)
 * 3. Categorizes the Bill (expense account via line items)
 * 
 * Request Body:
 * {
 *   "invoiceData": { ... },  // Supplier invoice data (becomes Bill)
 *   "revolutTransaction": { ... },
 *   "categories": {
 *     "bankTransaction": {
 *       "accountId": "67",
 *       "accountName": "Office Supplies"
 *     },
 *     "bill": {  // NOTE: Changed from "invoice" to "bill"
 *       "accountId": "80",
 *       "accountName": "Office Expenses"
 *     }
 *   }
 * }
 * ====================================================================================
 */
const matchAndCategorize = async (req, res) => {
  try {
    const { invoiceData, revolutTransaction, categories } = req.body;

    // Validate input
    if (!invoiceData || !invoiceData.details || !invoiceData.details.customFields) {
      return res.status(400).json({
        error: "Invalid request. Please provide invoice data."
      });
    }

    if (!revolutTransaction) {
      return res.status(400).json({
        error: "Invalid request. Please provide bank transaction data."
      });
    }

    if (!categories) {
      return res.status(400).json({
        error: "Invalid request. Please provide categories for both bank transaction and bill."
      });
    }

    if (!categories.bankTransaction || !categories.bankTransaction.accountId || !categories.bankTransaction.accountName) {
      return res.status(400).json({
        error: "Invalid request. Please provide bankTransaction category with accountId and accountName."
      });
    }

    // NOTE: Changed from "invoice" to "bill" - supplier invoices are Bills
    if (!categories.bill || !categories.bill.accountId || !categories.bill.accountName) {
      // Support legacy "invoice" key for backward compatibility
      if (categories.invoice && categories.invoice.accountId && categories.invoice.accountName) {
        categories.bill = categories.invoice;
      } else {
        return res.status(400).json({
          error: "Invalid request. Please provide bill category with accountId and accountName.",
          note: "Supplier invoices are Bills in QuickBooks. Use 'bill' key instead of 'invoice'."
        });
      }
    }

    const customFields = invoiceData.details.customFields;

    // Extract supplier invoice details (this will be matched with a Bill in QBO)
    const invoiceDetails = {
      invoiceNumber: customFields.invoice_number?.replace('#', '').trim(),
      invoiceDate: customFields.date,
      amount: parseFloat(customFields.gross_amount?.replace(/[^0-9.-]+/g, '')) || 
              parseFloat(customFields.net_amount?.replace(/[^0-9.-]+/g, '')) || 0,
      supplier: customFields.supplier,
      accountName: customFields.account_name
    };

    // Extract bank transaction details
    const bankDetails = {
      transactionId: revolutTransaction.id || revolutTransaction.transaction_id,
      amount: parseFloat(revolutTransaction.amount) || 0,
      date: revolutTransaction.date || revolutTransaction.transaction_date,
      description: revolutTransaction.description || revolutTransaction.reference || '',
      currency: revolutTransaction.currency || 'USD',
      counterparty: revolutTransaction.counterparty || revolutTransaction.merchant || ''
    };

    console.log("Matching and categorizing Bill with bank transaction:", {
      bill: invoiceDetails,
      bankTransaction: bankDetails,
      categories: categories
    });

    // Step 1: Find the BILL in QBO (supplier invoices are Bills, not Invoices)
    // NOTE: We search for Bills, not Invoices, because supplier invoices = Bills
    const billQuery = `SELECT * FROM Bill WHERE DocNumber = '${invoiceDetails.invoiceNumber.replace(/'/g, "''")}'`;
    console.log(`Searching for Bill with DocNumber: ${invoiceDetails.invoiceNumber}`);
    
    const billResponse = await qboService.queryQBO(billQuery);
    const bills = billResponse?.QueryResponse?.Bill || [];
    
    let foundBill = null;
    
    // Find bill by invoice number
    if (bills.length > 0) {
      foundBill = bills.find(bill => {
        // Match by invoice number (DocNumber)
        if (bill.DocNumber === invoiceDetails.invoiceNumber) {
          return true;
        }
        
        // Match by date and amount (fuzzy match)
        if (invoiceDetails.invoiceDate && invoiceDetails.amount > 0) {
          const billDate = new Date(bill.TxnDate).toISOString().split('T')[0];
          const searchDate = new Date(invoiceDetails.invoiceDate).toISOString().split('T')[0];
          const amountDiff = Math.abs(bill.TotalAmt - invoiceDetails.amount);
          
          if (billDate === searchDate && amountDiff <= 1) {
            return true;
          }
        }
        
        return false;
      });
    }

    if (!foundBill) {
      return res.status(404).json({
        message: "Bill not found in QuickBooks",
        suggestion: "Please create the bill first using /bill/create endpoint",
        invoiceDetails: invoiceDetails,
        note: "Supplier invoices are created as Bills in QuickBooks, not Invoices"
      });
    }

    // Step 2: Find matching bank transaction in QBO
    // This searches for the Revolut transaction that was already imported into QuickBooks
    const bankTransactions = await qboService.fetchBankTransactions();
    
    if (!bankTransactions || !bankTransactions.BatchItemResponse) {
      return res.status(500).json({
        error: "Failed to fetch bank transactions from QBO"
      });
    }

    const bankBatchResponses = bankTransactions.BatchItemResponse;
    let matchedTransaction = null;
    let transactionType = null;

    // Search through all bank transaction types
    // NOTE: Revolut transactions are typically imported as Expenses, Checks, or Purchases
    for (const batchResponse of bankBatchResponses) {
      let transactions = null;
      const queryResponse = batchResponse.QueryResponse;
      
      // Get transactions based on batch ID
      if (batchResponse.bId === "deposits" && queryResponse?.Deposit) {
        transactions = Array.isArray(queryResponse.Deposit) ? queryResponse.Deposit : [queryResponse.Deposit];
      } else if (batchResponse.bId === "checks" && queryResponse?.Check) {
        transactions = Array.isArray(queryResponse.Check) ? queryResponse.Check : [queryResponse.Check];
      } else if (batchResponse.bId === "expenses" && queryResponse?.Expense) {
        transactions = Array.isArray(queryResponse.Expense) ? queryResponse.Expense : [queryResponse.Expense];
      } else if (batchResponse.bId === "purchases" && queryResponse?.Purchase) {
        transactions = Array.isArray(queryResponse.Purchase) ? queryResponse.Purchase : [queryResponse.Purchase];
      } else if (batchResponse.bId === "creditcardcharges" && queryResponse?.CreditCardCharge) {
        transactions = Array.isArray(queryResponse.CreditCardCharge) ? queryResponse.CreditCardCharge : [queryResponse.CreditCardCharge];
      }

      if (transactions && Array.isArray(transactions)) {
        matchedTransaction = transactions.find(txn => {
          // Match by amount (within $1 tolerance for rounding differences)
          const amountDiff = Math.abs((txn.TotalAmt || txn.Amount || 0) - bankDetails.amount);
          
          // Match by date (within 7 days tolerance)
          if (bankDetails.date) {
            const txnDate = new Date(txn.TxnDate);
            const bankDate = new Date(bankDetails.date);
            const dateDiff = Math.abs(txnDate - bankDate) / (1000 * 60 * 60 * 24);
            
            if (amountDiff <= 1 && dateDiff <= 7) {
              return true;
            }
          } else if (amountDiff <= 1) {
            return true;
          }
          
          return false;
        });

        if (matchedTransaction) {
          // Determine transaction type from batch ID
          transactionType = batchResponse.bId === "deposits" ? "Deposit" :
                           batchResponse.bId === "checks" ? "Check" :
                           batchResponse.bId === "expenses" ? "Expense" :
                           batchResponse.bId === "purchases" ? "Purchase" :
                           batchResponse.bId === "creditcardcharges" ? "CreditCardCharge" : "Unknown";
          break;
        }
      }
    }

    if (!matchedTransaction) {
      return res.status(404).json({
        message: "Bill found but no matching bank transaction found",
        matchStatus: "BILL_FOUND_NO_MATCH",
        bill: {
          id: foundBill.Id,
          docNumber: foundBill.DocNumber,
          txnDate: foundBill.TxnDate,
          totalAmount: foundBill.TotalAmt,
          balance: foundBill.Balance,
          vendor: foundBill.VendorRef?.name || invoiceDetails.supplier
        },
        bankTransaction: bankDetails,
        suggestion: "The bank transaction may not be imported to QuickBooks yet, or the amounts/dates don't match closely enough.",
        note: "Supplier invoices are Bills in QuickBooks. Make sure the Revolut transaction has been imported to QuickBooks first."
      });
    }

    // Step 3: Validate category accounts
    const accountsResponse = await qboService.fetchAccounts();
    const accounts = accountsResponse?.QueryResponse?.Account || [];
    
    const bankCategoryAccount = accounts.find(acc => 
      acc.Id === categories.bankTransaction.accountId.toString() || 
      acc.Name === categories.bankTransaction.accountName
    );

    // NOTE: Changed from "invoice" to "bill" - supplier invoices are Bills
    const billCategoryAccount = accounts.find(acc => 
      acc.Id === categories.bill.accountId.toString() || 
      acc.Name === categories.bill.accountName
    );

    if (!bankCategoryAccount) {
      return res.status(400).json({
        error: "Bank transaction category account not found in QuickBooks",
        providedCategory: categories.bankTransaction,
        suggestion: "Use /api/categorize/accounts endpoint to get list of available accounts"
      });
    }

    if (!billCategoryAccount) {
      return res.status(400).json({
        error: "Bill category account not found in QuickBooks",
        providedCategory: categories.bill,
        suggestion: "Use /api/categorize/accounts endpoint to get list of available accounts",
        note: "Supplier invoices are Bills in QuickBooks. Use 'bill' key instead of 'invoice' in categories."
      });
    }

    // Step 4: Categorize bank transaction
    // This updates the expense account on the bank transaction line items
    let bankCategorizationResult = null;
    let bankCategorizationError = null;
    
    try {
      console.log(`Categorizing bank transaction ${transactionType} ${matchedTransaction.Id} to ${bankCategoryAccount.Name}`);
      bankCategorizationResult = await qboService.updateTransactionCategory(
        transactionType,
        matchedTransaction.Id,
        bankCategoryAccount.Id,
        bankCategoryAccount.Name
      );
    } catch (error) {
      console.error(`Error categorizing bank transaction:`, error.message);
      bankCategorizationError = error.response?.data || error.message;
    }

    // Step 5: Categorize Bill
    // NOTE: Bills use AccountBasedExpenseLineDetail, so we update the account on line items
    // This is different from Invoices which use SalesItemLineDetail
    let billCategorizationResult = null;
    let billCategorizationError = null;
    
    try {
      console.log(`Categorizing Bill ${foundBill.Id} to ${billCategoryAccount.Name}`);
      // For Bills, we update the expense account on the line items
      billCategorizationResult = await qboService.updateTransactionCategory(
        "Bill",
        foundBill.Id,
        billCategoryAccount.Id,
        billCategoryAccount.Name
      );
    } catch (error) {
      console.error(`Error categorizing Bill:`, error.message);
      billCategorizationError = error.response?.data || error.message;
    }

    // Step 6: Prepare response
    const response = {
      message: "Bill and bank transaction matched and categorized",
      matchStatus: "MATCHED_AND_CATEGORIZED",
      bill: {
        id: foundBill.Id,
        docNumber: foundBill.DocNumber,
        txnDate: foundBill.TxnDate,
        totalAmount: foundBill.TotalAmt,
        balance: foundBill.Balance,
        status: foundBill.Balance === 0 ? "PAID" : "UNPAID",
        vendor: foundBill.VendorRef?.name || invoiceDetails.supplier
      },
      bankTransaction: {
        id: matchedTransaction.Id,
        type: transactionType,
        txnDate: matchedTransaction.TxnDate,
        amount: matchedTransaction.TotalAmt || matchedTransaction.Amount,
        account: matchedTransaction.AccountRef?.name || "Unknown"
      },
      categorization: {
        bankTransaction: {
          status: bankCategorizationResult ? "SUCCESS" : "FAILED",
          category: {
            accountId: bankCategoryAccount.Id,
            accountName: bankCategoryAccount.Name,
            accountType: bankCategoryAccount.AccountType
          },
          error: bankCategorizationError || null
        },
        bill: {
          status: billCategorizationResult ? "SUCCESS" : "FAILED",
          category: {
            accountId: billCategoryAccount.Id,
            accountName: billCategoryAccount.Name,
            accountType: billCategoryAccount.AccountType
          },
          error: billCategorizationError || null
        }
      },
      matchConfidence: "HIGH",
      note: "Supplier invoices are Bills in QuickBooks. Both transactions have been categorized."
    };

    // Determine HTTP status code
    const hasErrors = !bankCategorizationResult || !billCategorizationResult;
    const statusCode = hasErrors ? 207 : 200; // 207 Multi-Status for partial success

    res.status(statusCode).json(response);

  } catch (error) {
    console.error("Error in matchAndCategorize:", error.response?.data || error.message);
    res.status(500).json({
      error: error.response?.data || error.message,
      message: "Failed to match and categorize bill with bank transaction",
      note: "Supplier invoices are Bills in QuickBooks, not Invoices"
    });
  }
};

module.exports = { matchAndCategorize };



