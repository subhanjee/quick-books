const qboService = require('../services/qboService');
const { getAccessToken } = require('../services/authService');
const axios = require('axios');
const config = require('../config/config');

/**
 * ====================================================================================
 * ACCOUNTING FLOW EXPLANATION (CRITICAL FOR UNDERSTANDING THIS ENDPOINT):
 * ====================================================================================
 * 
 * Supplier Invoice → Bill → Bill Payment → Bank Transaction
 * 
 * 1. SUPPLIER INVOICE (from email):
 *    - This is what the supplier sends you
 *    - Represents money YOU OWE to the supplier
 *    - In QuickBooks: This becomes a "Bill" (NOT an Invoice)
 * 
 * 2. BILL (in QuickBooks):
 *    - Created from supplier invoice
 *    - Increases Accounts Payable (AP)
 *    - Records the expense
 *    - Status: UNPAID (Balance > 0)
 * 
 * 3. REVOLUT BANK TRANSACTION:
 *    - The actual payment made from your bank account
 *    - Shows money leaving your account
 *    - In QuickBooks: This is a bank transaction (Expense, Check, etc.)
 * 
 * 4. BILL PAYMENT (in QuickBooks):
 *    - Links the Bill to the Bank Transaction
 *    - Closes the Bill (sets Balance = 0)
 *    - Reduces bank balance
 *    - This is the RECONCILIATION step
 * 
 * CORRECT QUICKBOOKS ENTITY MAPPING:
 * - Supplier Invoice → Bill (NOT Invoice)
 * - Revolut Transaction → Bank Transaction (Expense/Check/Deposit)
 * - Matching → Bill Payment (links Bill to Bank Transaction)
 * 
 * ====================================================================================
 */

/**
 * Match supplier invoice (Bill) with bank transactions (e.g., Revolut transactions)
 * 
 * This endpoint:
 * 1. Finds the Bill in QuickBooks (created from supplier invoice)
 * 2. Finds matching bank transaction in QuickBooks
 * 3. Optionally creates Bill Payment to link them (if autoPay is true)
 * 
 * IMPORTANT: This endpoint works with BILLS, not Invoices.
 * Supplier invoices are Bills in QuickBooks accounting terminology.
 */
const matchInvoiceWithBankTransaction = async (req, res) => {
  try {
    const { invoiceData, revolutTransaction, autoPay = false } = req.body;

    // Validate input
    if (!invoiceData || !invoiceData.details || !invoiceData.details.customFields) {
      return res.status(400).json({
        error: "Invalid request. Please provide invoice data."
      });
    }

    if (!revolutTransaction) {
      return res.status(400).json({
        error: "Invalid request. Please provide Revolut transaction data."
      });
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

    // Extract Revolut transaction details
    const revolutDetails = {
      transactionId: revolutTransaction.id || revolutTransaction.transaction_id,
      amount: parseFloat(revolutTransaction.amount) || 0,
      date: revolutTransaction.date || revolutTransaction.transaction_date,
      description: revolutTransaction.description || revolutTransaction.reference || '',
      currency: revolutTransaction.currency || 'USD',
      counterparty: revolutTransaction.counterparty || revolutTransaction.merchant || ''
    };

    console.log("Matching supplier invoice (Bill) with bank transaction:", {
      invoice: invoiceDetails,
      revolut: revolutDetails,
      autoPay: autoPay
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
          const amountDiff = Math.abs((txn.TotalAmt || txn.Amount || 0) - revolutDetails.amount);
          
          // Match by date (within 7 days tolerance)
          if (revolutDetails.date) {
            const txnDate = new Date(txn.TxnDate);
            const revolutDate = new Date(revolutDetails.date);
            const dateDiff = Math.abs(txnDate - revolutDate) / (1000 * 60 * 60 * 24);
            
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

    // Step 3: If match found and autoPay is true, create Bill Payment
    // This is the RECONCILIATION step: Bill Payment links Bill to Bank Transaction
    let billPayment = null;
    if (matchedTransaction && autoPay && foundBill.Balance > 0) {
      try {
        console.log("Auto-creating Bill Payment to link Bill to Bank Transaction...");
        
        // Get vendor from bill
        const vendorId = foundBill.VendorRef?.value;
        if (!vendorId) {
          console.warn("Cannot create Bill Payment: Vendor ID not found in Bill");
        } else {
          // Create Bill Payment to link Bill with Bank Transaction
          // This closes the Bill and reconciles it with the bank transaction
          billPayment = await createBillPaymentForMatch(foundBill, vendorId, revolutDetails);
          console.log("Bill Payment created successfully:", billPayment?.BillPayment?.Id);
        }
      } catch (paymentError) {
        console.error("Error creating Bill Payment:", paymentError.message);
        // Continue even if Bill Payment creation fails
      }
    }

    // Step 4: Prepare response
    if (matchedTransaction) {
      const response = {
        message: "Bill and bank transaction matched successfully",
        matchStatus: "MATCHED",
        bill: {
          id: foundBill.Id,
          docNumber: foundBill.DocNumber,
          txnDate: foundBill.TxnDate,
          totalAmount: foundBill.TotalAmt,
          balance: billPayment ? 0 : foundBill.Balance, // Updated if Bill Payment was created
          status: billPayment ? "PAID" : (foundBill.Balance === 0 ? "PAID" : "UNPAID"),
          vendor: foundBill.VendorRef?.name || invoiceDetails.supplier
        },
        bankTransaction: {
          id: matchedTransaction.Id,
          type: transactionType,
          txnDate: matchedTransaction.TxnDate,
          amount: matchedTransaction.TotalAmt || matchedTransaction.Amount,
          account: matchedTransaction.AccountRef?.name || "Unknown"
        },
        revolutTransaction: revolutDetails,
        matchConfidence: "HIGH",
        billPayment: billPayment ? {
          id: billPayment.BillPayment?.Id,
          txnDate: billPayment.BillPayment?.TxnDate,
          totalAmount: billPayment.BillPayment?.TotalAmt,
          status: "CREATED"
        } : null,
        nextSteps: billPayment ? [
          "Bill Payment created - Bill is now paid and reconciled with bank transaction",
          "Use /api/categorize endpoint to categorize both transactions if needed"
        ] : [
          "Use /api/bill-payment/pay endpoint to create Bill Payment and link Bill to bank transaction",
          "Use /api/categorize endpoint to categorize both transactions"
        ]
      };
      
      res.json(response);
    } else {
      res.json({
        message: "Bill found but no matching bank transaction found",
        matchStatus: "BILL_FOUND_NO_MATCH",
        bill: {
          id: foundBill.Id,
          docNumber: foundBill.DocNumber,
          txnDate: foundBill.TxnDate,
          totalAmount: foundBill.TotalAmt,
          balance: foundBill.Balance,
          status: foundBill.Balance === 0 ? "PAID" : "UNPAID",
          vendor: foundBill.VendorRef?.name || invoiceDetails.supplier
        },
        revolutTransaction: revolutDetails,
        suggestion: "The bank transaction may not be imported to QuickBooks yet, or the amounts/dates don't match closely enough.",
        note: "Supplier invoices are Bills in QuickBooks. Make sure the Revolut transaction has been imported to QuickBooks first."
      });
    }

  } catch (error) {
    console.error("Error matching bill with bank transaction:", error.response?.data || error.message);
    res.status(500).json({
      error: error.response?.data || error.message,
      message: "Failed to match bill with bank transaction"
    });
  }
};

/**
 * Helper function to create Bill Payment when Bill and Bank Transaction are matched
 * This is the RECONCILIATION step in the accounting flow:
 * Bill Payment links the Bill (what you owe) to the Bank Transaction (what you paid)
 * 
 * @param {Object} bill - The Bill object from QuickBooks
 * @param {String} vendorId - The Vendor ID from the Bill
 * @param {Object} revolutDetails - The Revolut transaction details
 * @returns {Object} Bill Payment response from QuickBooks
 */
async function createBillPaymentForMatch(bill, vendorId, revolutDetails) {
  try {
    const token = await getAccessToken();
    
    // Use the payment date from Revolut transaction, or today if not available
    const paymentDate = revolutDetails.date || new Date().toISOString().split('T')[0];
    
    // Bill Payment data structure
    // This links the Bill to the bank account payment
    const paymentData = {
      VendorRef: {
        value: vendorId.toString()
      },
      CheckPayment: {
        BankAccountRef: {
          value: "35",          // Default: Checking account (should be configurable)
          name: "Checking"
        }
      },
      TotalAmt: bill.TotalAmt,
      Line: [
        {
          Amount: bill.TotalAmt,
          LinkedTxn: [
            {
              TxnId: bill.Id,
              TxnType: "Bill"
            }
          ]
        }
      ],
      TxnDate: paymentDate
    };

    console.log("Creating Bill Payment to link Bill to Bank Transaction:", JSON.stringify(paymentData, null, 2));

    const QBO_BASE_URL = `${config.qbo.baseUrl}/v3/company/${config.qbo.realmId}`;
    
    const response = await axios.post(
      `${QBO_BASE_URL}/billpayment?minorversion=65`,
      paymentData,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      }
    );

    console.log("Bill Payment created successfully:", response.data?.BillPayment?.Id);
    return response.data;

  } catch (error) {
    console.error("Error creating Bill Payment:", error.response?.data || error.message);
    throw error;
  }
}

module.exports = { matchInvoiceWithBankTransaction };

