const qboService = require('../services/qboService');
const { getAccessToken } = require('../services/authService');
const axios = require('axios');
const config = require('../config/config');

/**
 * ====================================================================================
 * PAY/APPROVE BUTTON WORKFLOW - CLIENT WEBSITE INTEGRATION
 * ====================================================================================
 * 
 * This endpoint is designed for a client website where users:
 * 1. Receive bills/invoices via email
 * 2. Click "Pay" or "Approve" button
 * 3. System checks for payment in Revolut Account (QuickBooks bank transactions)
 * 4. Matches Bill with Bank Transaction and creates Bill Payment
 * 
 * WORKFLOW:
 * User clicks "Pay/Approve" → Check Revolut transactions in QBO → Match & Pay Bill
 * 
 * ====================================================================================
 */

/**
 * Pay/Approve Button Handler
 * 
 * This endpoint is called when user clicks "Pay" or "Approve" button on website.
 * It:
 * 1. Finds the Bill in QuickBooks (from invoice data)
 * 2. Searches for matching Revolut transaction in QuickBooks bank transactions
 * 3. Creates Bill Payment if match found
 * 4. Returns status for UI display
 * 
 * Request Body:
 * {
 *   "invoiceData": {
 *     "details": {
 *       "customFields": {
 *         "invoice_number": "INV-001",
 *         "date": "2025-01-15",
 *         "gross_amount": "1000.00 USD",
 *         "supplier": "Supplier Name",
 *         "account_name": "Account Name"
 *       }
 *     }
 *   },
 *   "autoCreateBill": true,  // Default: true - creates Bill if not found
 *   "autoCreateBillPayment": true,  // Default: true - creates Bill Payment if match found
 *   "categories": {  // Optional: Automatic categorization like Dext
 *     "bankTransaction": {
 *       "accountId": "67",  // Optional: provide accountId OR accountName (or both)
 *       "accountName": "Office Supplies"  // Optional: case-insensitive matching
 *     },
 *     "bill": {
 *       "accountId": "80",  // Optional: provide accountId OR accountName (or both)
 *       "accountName": "Office Expenses"  // Optional: case-insensitive matching
 *     }
 *   }
 * }
 * 
 * NOTE: System automatically searches QuickBooks bank transactions (including Revolut account)
 * to find matching payment. No need to provide revolutTransaction in request.
 * 
 * AUTOMATIC CATEGORIZATION (Like Dext):
 * - If 'categories' are provided, the system will automatically categorize:
 *   1. The matched bank transaction (updates expense account on transaction line items)
 *   2. The Bill (updates expense account on Bill line items)
 * - This works exactly like Dext's automatic categorization feature
 * - Categories are optional - if not provided, transactions will be matched and paid but not categorized
 * - You can provide EITHER accountId OR accountName (or both) - accountName is case-insensitive
 * - Use GET /api/categorize/accounts to get list of available accounts
 * 
 * Response:
 * - If match found and paid: Returns success with Bill Payment details and categorization results
 * - If match found but already paid: Returns already paid status
 * - If no match found: Returns "PAYMENT_NOT_FOUND" with detailed explanation
 * - If bill not found: Automatically creates Bill (if vendor exists) or returns VENDOR_NOT_FOUND
 */
const handlePayApprove = async (req, res) => {
  try {
    const { 
      invoiceData, 
      autoCreateBill = true,
      autoCreateBillPayment = true,
      categories  // Optional: for automatic categorization like Dext
    } = req.body;

    // Validate input
    if (!invoiceData || !invoiceData.details || !invoiceData.details.customFields) {
      return res.status(400).json({
        error: "Invalid request. Please provide invoice data.",
        status: "ERROR"
      });
    }

    console.log("=== PAY/APPROVE BUTTON CLICKED ===");
    console.log("Automatically searching QuickBooks bank transactions for Revolut payment...");

    const customFields = invoiceData.details.customFields;
    let invoiceNumber = customFields.invoice_number?.replace('#', '').trim();
    
    // Handle empty invoice number - generate one based on supplier and date
    if (!invoiceNumber || invoiceNumber === '') {
      const supplier = customFields.supplier || customFields.account_name || 'Vendor';
      const date = customFields.date || new Date().toISOString().split('T')[0];
      const supplierCode = supplier.replace(/[^A-Z0-9]/g, '').substring(0, 5).toUpperCase();
      const dateCode = date.replace(/-/g, '').substring(0, 8);
      invoiceNumber = `${supplierCode}-${dateCode}`;
      console.log("⚠ Invoice number was empty, generated:", invoiceNumber);
    }
    
    const invoiceAmount = parseFloat(customFields.gross_amount?.replace(/[^0-9.-]+/g, '')) || 
                         parseFloat(customFields.net_amount?.replace(/[^0-9.-]+/g, '')) || 0;
    const invoiceDate = customFields.date;

    console.log("=== REQUEST DETAILS ===");
    console.log("Invoice Number:", invoiceNumber);
    console.log("Invoice Amount:", invoiceAmount);
    console.log("Invoice Date:", invoiceDate);
    console.log("Supplier:", customFields.supplier);
    console.log("Account Name:", customFields.account_name);

    // Track if bill was created or found
    let billCreated = false;

    // ========================================================================
    // STEP 1: FIND OR CREATE BILL IN QUICKBOOKS
    // ========================================================================
    console.log("Step 1: Finding Bill in QuickBooks (will create if not found)...");
    
    const billQuery = `SELECT * FROM Bill WHERE DocNumber = '${invoiceNumber.replace(/'/g, "''")}'`;
    const billResponse = await qboService.queryQBO(billQuery);
    const bills = billResponse?.QueryResponse?.Bill || [];
    
    let bill = null;
    if (bills.length > 0) {
      // If multiple bills, try to match by vendor
      // Prioritize supplier name from request
      const supplierName = customFields.supplier || customFields.account_name;
      const rawText = invoiceData.details.rawText || "";
      const { email, phone } = extractEmailAndPhoneFromRawText(rawText);
      
      let vendor = null;
      if (supplierName) {
        vendor = await qboService.findVendorByDetails(supplierName, email, phone);
      }
      
      if (vendor) {
        bill = bills.find(b => b.VendorRef?.value === vendor.Id.toString());
      }
      
      if (!bill) {
        bill = bills[0]; // Use first bill if vendor match not found
      }
    }

    // If Bill not found, create it automatically
    if (!bill) {
      console.log("Bill not found. Creating new Bill...");
      
      try {
        // Prioritize supplier name from request, fallback to account_name
        const supplierName = customFields.supplier || customFields.account_name;
        const accountName = customFields.account_name;
        const rawText = invoiceData.details.rawText || "";
        const { email, phone } = extractEmailAndPhoneFromRawText(rawText);
        
        console.log("=== VENDOR SEARCH ===");
        console.log("Searching for vendor with:", {
          supplierName: supplierName,
          accountName: accountName,
          email: email,
          phone: phone
        });
        
        // Try to find vendor by supplier name first (more specific)
        let vendor = null;
        if (supplierName) {
          console.log(`Attempting to find vendor by supplier name: "${supplierName}"`);
          vendor = await qboService.findVendorByDetails(supplierName, email, phone);
          if (vendor) {
            console.log(`✓ Vendor found by supplier name: "${vendor.DisplayName || vendor.CompanyName}" (ID: ${vendor.Id})`);
          } else {
            console.log(`✗ Vendor not found by supplier name: "${supplierName}"`);
          }
        }
        
        // If not found, try account_name
        if (!vendor && accountName && accountName !== supplierName) {
          console.log(`Attempting to find vendor by account_name: "${accountName}"`);
          vendor = await qboService.findVendorByDetails(accountName, email, phone);
          if (vendor) {
            console.log(`✓ Vendor found by account_name: "${vendor.DisplayName || vendor.CompanyName}" (ID: ${vendor.Id})`);
          } else {
            console.log(`✗ Vendor not found by account_name: "${accountName}"`);
          }
        }
        
        if (!vendor) {
          return res.status(404).json({
            status: "VENDOR_NOT_FOUND",
            message: "Vendor not found in QuickBooks. Cannot create Bill without vendor.",
            vendorDetails: {
              supplierName: supplierName,
              accountName: accountName,
              email: email,
              phone: phone,
              suggestedDisplayName: supplierName || accountName
            },
            instructions: [
              "1. Go to QuickBooks Online",
              "2. Navigate to Expenses → Vendors",
              "3. Click 'New vendor'",
              "4. Enter the vendor details above",
              "5. Save the vendor",
              "6. Try again"
            ],
            uiMessage: "⚠ Vendor not found. Please create vendor in QuickBooks first."
          });
        }
        
        console.log("✓ Vendor found:", vendor.Id, vendor.DisplayName, vendor.CompanyName);
        console.log("  Request supplier:", supplierName);
        console.log("  Request account_name:", accountName);
        console.log("  Matched vendor DisplayName:", vendor.DisplayName);
        console.log("  Matched vendor CompanyName:", vendor.CompanyName);
        
        // Use supplier name from request if available, otherwise use vendor's display name
        const vendorNameForBill = supplierName || vendor.DisplayName || vendor.CompanyName;
        
        console.log("  Using vendor name for Bill:", vendorNameForBill);
        console.log("  Using vendor ID for Bill:", vendor.Id);
        
        // Prepare bill data
        const billData = {
          vendorName: vendorNameForBill,
          docNumber: invoiceNumber,
          txnDate: invoiceDate || new Date().toISOString().split('T')[0],
          dueDate: qboService.calculateDueDate(invoiceDate || new Date().toISOString().split('T')[0], 30),
          totalAmount: invoiceAmount || 0,
          privateNote: `Invoice parsed from system. Bank: ${customFields.bank_name || 'N/A'}, Acc No: ${customFields.account_no || 'N/A'}`,
          lineItems: qboService.parseLineItemsFromRawText(rawText)
        };
        
        console.log("=== CREATING BILL ===");
        console.log("Bill data:", JSON.stringify(billData, null, 2));
        
        // Create Bill
        const billResult = await qboService.createBillInQBO(billData, vendor.Id);
        
        if (!billResult || !billResult.Bill) {
          throw new Error("Bill creation returned no result");
        }
        
        bill = billResult.Bill;
        billCreated = true;
        
        console.log("✓ Bill created successfully:", bill.Id, "DocNumber:", bill.DocNumber, "Vendor:", bill.VendorRef?.name);
        
      } catch (error) {
        console.error("Error creating Bill:", error.message);
        console.error("Error details:", error.response?.data || error);
        return res.status(500).json({
          status: "BILL_CREATION_ERROR",
          error: "Failed to create Bill in QuickBooks",
          details: error.response?.data || error.message,
          uiMessage: "⚠ Failed to create bill. Please try again or create manually."
        });
      }
    } else {
      console.log("✓ Bill found:", bill.Id, "Balance:", bill.Balance, "Vendor:", bill.VendorRef?.name);
    }

    // Check if bill is already paid
    const billBalance = parseFloat(bill.Balance) || 0;
    if (billBalance === 0) {
      return res.json({
        status: "ALREADY_PAID",
        message: "This bill has already been paid",
        bill: {
          id: bill.Id,
          docNumber: bill.DocNumber,
          balance: bill.Balance,
          status: "PAID"
        },
        uiMessage: "✓ This invoice has already been paid and reconciled."
      });
    }

    // ========================================================================
    // STEP 2: SEARCH FOR REVOLUT PAYMENT IN QUICKBOOKS BANK TRANSACTIONS
    // ========================================================================
    console.log("Step 2: Searching QuickBooks bank transactions for Revolut payment...");
    console.log("Searching for payment matching:");
    console.log("  - Amount:", invoiceAmount, "(tolerance: ±$1)");
    console.log("  - Date:", invoiceDate, "(tolerance: ±7 days)");
    
    let matchedTransaction = null;
    let transactionType = null;
    let matchedAccountName = null;
    let totalTransactionsFound = 0; // Track for debugging
    let searchCriteria = {
      amount: invoiceAmount,
      dateRange: "±7 days",
      tolerance: "$1"
    };

    try {
      // Calculate date range for search (±7 days from invoice date)
      let startDate = null;
      let endDate = null;
      if (invoiceDate) {
        const invoiceDateObj = new Date(invoiceDate);
        startDate = new Date(invoiceDateObj);
        startDate.setDate(startDate.getDate() - 7); // 7 days before
        endDate = new Date(invoiceDateObj);
        endDate.setDate(endDate.getDate() + 7); // 7 days after
        
        startDate = startDate.toISOString().split('T')[0];
        endDate = endDate.toISOString().split('T')[0];
      }
      
      console.log("=== BANK TRANSACTION SEARCH ===");
      console.log("Search Amount:", invoiceAmount);
      console.log("Search Date:", invoiceDate);
      console.log("Date Range:", startDate, "to", endDate);
      
      // Fetch bank transactions with date filtering to narrow search
      // This is more efficient and ensures we get recent transactions
      const bankTransactions = await qboService.fetchBankTransactions(startDate, endDate);
      
      if (!bankTransactions || !bankTransactions.BatchItemResponse) {
        throw new Error("Failed to fetch bank transactions from QBO");
      }

      const bankBatchResponses = bankTransactions.BatchItemResponse;
      
      // Log how many transactions we got
      totalTransactionsFound = 0;
      for (const batchResponse of bankBatchResponses) {
        const queryResponse = batchResponse.QueryResponse;
        let count = 0;
        if (queryResponse?.Deposit) count += Array.isArray(queryResponse.Deposit) ? queryResponse.Deposit.length : 1;
        if (queryResponse?.Check) count += Array.isArray(queryResponse.Check) ? queryResponse.Check.length : 1;
        if (queryResponse?.Expense) count += Array.isArray(queryResponse.Expense) ? queryResponse.Expense.length : 1;
        if (queryResponse?.Purchase) count += Array.isArray(queryResponse.Purchase) ? queryResponse.Purchase.length : 1;
        if (queryResponse?.CreditCardCharge) count += Array.isArray(queryResponse.CreditCardCharge) ? queryResponse.CreditCardCharge.length : 1;
        totalTransactionsFound += count;
        console.log(`  ${batchResponse.bId}: ${count} transactions`);
      }
      console.log(`Total transactions in date range: ${totalTransactionsFound}`);
      
      // Search criteria based on invoice details
      const searchAmount = invoiceAmount;
      const searchDate = invoiceDate;

      // Search through all bank transaction types
      // Revolut transactions appear in QuickBooks as bank transactions that need categorization
      // They can be Expenses, Checks, Purchases, or other transaction types
      // Based on QuickBooks UI: transactions have Date, Bank Detail, Payee, Amount, Account, VAT, Memo
      for (const batchResponse of bankBatchResponses) {
        let transactions = null;
        const queryResponse = batchResponse.QueryResponse;
        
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
          // Search for matching transaction
          for (const txn of transactions) {
            const txnAmount = Math.abs(parseFloat(txn.TotalAmt || txn.Amount || 0));
            const amountDiff = Math.abs(txnAmount - searchAmount);
            
            // Log transaction details for debugging
            const txnDate = txn.TxnDate || "";
            const accountName = txn.AccountRef?.name || "";
            const entityName = txn.EntityRef?.name || "";
            const memo = txn.PrivateNote || txn.Memo || "";
            
            // Match by amount (within $1 tolerance)
            if (amountDiff <= 1) {
              // Match by date (within 7 days tolerance)
              let dateMatches = true;
              let dateDiff = 0;
              if (searchDate && txnDate) {
                const txnDateObj = new Date(txnDate);
                const searchDateObj = new Date(searchDate);
                dateDiff = Math.abs(txnDateObj - searchDateObj) / (1000 * 60 * 60 * 24); // days
                dateMatches = dateDiff <= 7;
              }
              
              if (dateMatches) {
                // Check if transaction is from Revolut account
                // Revolut accounts in QuickBooks: "Revolut USD", "Revolut Current", etc.
                const isRevolutAccount = accountName.toLowerCase().includes("revolut");
                
                // Additional checks for Revolut indicators:
                // - Check PrivateNote or Memo for Revolut references
                const hasRevolutInMemo = memo.toLowerCase().includes("revolut");
                
                // Check if payee/supplier name matches invoice supplier
                // Also check description field (some transactions use Description instead of Entity)
                const description = txn.Description || "";
                const supplierName = customFields.supplier || customFields.account_name || "";
                const supplierMatch = supplierName && (
                  (entityName && entityName.toLowerCase().includes(supplierName.toLowerCase())) ||
                  (description && description.toLowerCase().includes(supplierName.toLowerCase()))
                );
                
                // Log potential matches for debugging
                console.log(`  Potential match found:`);
                console.log(`    Type: ${batchResponse.bId}, ID: ${txn.Id}`);
                console.log(`    Amount: ${txnAmount} (diff: ${amountDiff.toFixed(2)})`);
                console.log(`    Date: ${txnDate} (diff: ${dateDiff.toFixed(1)} days)`);
                console.log(`    Account: ${accountName}`);
                console.log(`    Payee: ${entityName}`);
                console.log(`    Description: ${description}`);
                console.log(`    Memo: ${memo}`);
                console.log(`    Supplier Match: ${supplierMatch}`);
                
                // Priority matching:
                // 1. Any account + amount/date + supplier name match (BEST)
                // 2. Revolut account + amount/date match
                // 3. Any account + amount/date match
                if (supplierMatch || isRevolutAccount || !matchedTransaction) {
                  // If we have a supplier match, prioritize it
                  if (supplierMatch && (!matchedTransaction || !matchedTransaction.EntityRef?.name)) {
                    matchedTransaction = txn;
                    transactionType = batchResponse.bId === "deposits" ? "Deposit" :
                                     batchResponse.bId === "checks" ? "Check" :
                                     batchResponse.bId === "expenses" ? "Expense" :
                                     batchResponse.bId === "purchases" ? "Purchase" :
                                     batchResponse.bId === "creditcardcharges" ? "CreditCardCharge" : "Unknown";
                    matchedAccountName = accountName;
                    
                    console.log("✓ Found match with supplier name!");
                    // If perfect match (supplier + amount + date), stop searching
                    if (supplierMatch && amountDiff <= 0.01 && dateDiff <= 1) {
                      console.log("✓ Perfect match found - stopping search");
                      break;
                    }
                  } else if (!matchedTransaction) {
                    matchedTransaction = txn;
                    transactionType = batchResponse.bId === "deposits" ? "Deposit" :
                                     batchResponse.bId === "checks" ? "Check" :
                                     batchResponse.bId === "expenses" ? "Expense" :
                                     batchResponse.bId === "purchases" ? "Purchase" :
                                     batchResponse.bId === "creditcardcharges" ? "CreditCardCharge" : "Unknown";
                    matchedAccountName = accountName;
                  }
                }
              }
            }
          }
          
        }
      }
      
      // Log final match result
      if (matchedTransaction) {
        console.log("✓ MATCH FOUND!");
        console.log("  Transaction ID:", matchedTransaction.Id);
        console.log("  Type:", transactionType);
        console.log("  Amount:", matchedTransaction.TotalAmt || matchedTransaction.Amount);
        console.log("  Date:", matchedTransaction.TxnDate);
        console.log("  Account:", matchedAccountName);
        console.log("  Payee:", matchedTransaction.EntityRef?.name || "");
      } else {
        console.log("✗ NO MATCH FOUND");
        console.log("  Searched", totalTransactionsFound, "transactions");
        console.log("  Looking for: Amount=$" + searchAmount + ", Date=" + searchDate);
      }
    } catch (error) {
      console.error("Error searching for bank transactions:", error.message);
      console.error("Error stack:", error.stack);
      return res.status(500).json({
        status: "SEARCH_ERROR",
        error: "Failed to search for Revolut payment in QuickBooks",
        details: error.message
      });
    }

    // ========================================================================
    // STEP 3: HANDLE MATCH RESULTS
    // ========================================================================
    
    if (!matchedTransaction) {
      // No matching payment found in QuickBooks bank transactions
      // This means the bank transaction hasn't been imported to QuickBooks yet
      // or it doesn't match the search criteria (amount ±$1, date ±7 days)
      
      // Try fetching without date filter to see if transaction exists outside date range
      let allTransactionsCount = 0;
      try {
        const allBankTransactions = await qboService.fetchBankTransactions();
        if (allBankTransactions?.BatchItemResponse) {
          for (const batchResponse of allBankTransactions.BatchItemResponse) {
            const queryResponse = batchResponse.QueryResponse;
            if (queryResponse?.Deposit) allTransactionsCount += Array.isArray(queryResponse.Deposit) ? queryResponse.Deposit.length : 1;
            if (queryResponse?.Check) allTransactionsCount += Array.isArray(queryResponse.Check) ? queryResponse.Check.length : 1;
            if (queryResponse?.Expense) allTransactionsCount += Array.isArray(queryResponse.Expense) ? queryResponse.Expense.length : 1;
            if (queryResponse?.Purchase) allTransactionsCount += Array.isArray(queryResponse.Purchase) ? queryResponse.Purchase.length : 1;
            if (queryResponse?.CreditCardCharge) allTransactionsCount += Array.isArray(queryResponse.CreditCardCharge) ? queryResponse.CreditCardCharge.length : 1;
          }
        }
      } catch (err) {
        console.error("Error fetching all transactions:", err.message);
      }
      
      return res.json({
        status: "PAYMENT_NOT_FOUND",
        message: "No matching payment found in QuickBooks bank transactions",
        debugInfo: {
          searchPerformed: true,
          transactionsInDateRange: totalTransactionsFound || 0,
          totalTransactionsInQBO: allTransactionsCount || 0,
          note: "If you see the transaction in QuickBooks UI but it's not found here, it might be in a different transaction type or state"
        },
        workflowExplanation: {
          whatHappened: "The system executed these steps in order:",
          steps: [
            {
              step: 1,
              action: "Bill Creation/Search",
              result: billCreated ? "✓ Bill created successfully" : "✓ Bill found in QuickBooks",
              billDetails: {
                id: bill.Id,
                docNumber: bill.DocNumber,
                amount: bill.TotalAmt,
                balance: bill.Balance,
                status: "UNPAID"
              }
            },
            {
              step: 2,
              action: "Bank Transaction Search",
              result: "✗ No matching bank transaction found in QuickBooks",
              searchCriteria: {
                amount: invoiceAmount,
                date: invoiceDate,
                amountTolerance: "±$1",
                dateTolerance: "±7 days"
              }
            }
          ],
          importantNote: "Bill creation and bank transaction matching are TWO SEPARATE steps. The Bill was created/found, but the matching bank transaction hasn't been imported to QuickBooks yet (or doesn't match the search criteria)."
        },
        explanation: {
          whatThisMeans: "The system searched QuickBooks for a bank transaction matching your invoice, but couldn't find one. This usually means:",
          reasons: [
            "The payment hasn't been imported from your bank to QuickBooks yet",
            "The payment amount doesn't match (tolerance: ±$1)",
            "The payment date is outside the search window (tolerance: ±7 days)",
            "The transaction exists but in a different account or format"
          ],
          howItWorks: "Like Dext, this system automatically searches QuickBooks bank transactions (imported from bank feeds) to find matching payments. Once found, it can automatically categorize them."
        },
        bill: {
          id: bill.Id,
          docNumber: bill.DocNumber,
          balance: bill.Balance,
          amount: bill.TotalAmt,
          status: "UNPAID"
        },
        searchCriteria: {
          amount: invoiceAmount,
          date: invoiceDate,
          amountTolerance: "±$1",
          dateTolerance: "±7 days",
          searchedTransactionTypes: ["Deposit", "Check", "Expense", "Purchase", "CreditCardCharge"]
        },
        searchedAccounts: "All QuickBooks bank accounts (including Revolut)",
        uiMessage: "⚠ Payment not found in QuickBooks. The bank transaction may not have been imported yet.",
        instructions: [
          "1. Verify the payment has been made from your Revolut/bank account",
          "2. Ensure bank feed is connected and transactions are being imported to QuickBooks",
          "3. Go to QuickBooks → Banking → Review transactions",
          "4. Wait a few minutes and try again if payment was just made (bank feeds sync periodically)",
          "5. Check that the payment amount matches the invoice amount (within $1)",
          "6. Check that the payment date is within 7 days of the invoice date",
          "7. Once the transaction appears in QuickBooks, this endpoint will automatically find and categorize it"
        ],
        nextSteps: [
          "Connect bank feed in QuickBooks (Banking → Connect account)",
          "Import Revolut transactions to QuickBooks bank account",
          "Wait for bank feed to sync (usually happens automatically every few hours)",
          "Once the bank transaction appears in QuickBooks, call this endpoint again - it will automatically find and match it with the Bill",
          "Or manually create Bill Payment using /api/bill-payment/pay endpoint"
        ],
        note: "Bank transaction categorization (like Dext) will work automatically once the transaction is found in QuickBooks. Just provide 'categories' in your request body.",
        whatToDoNext: {
          option1: "Wait and Retry (Recommended)",
          option1Steps: [
            "1. Ensure bank feed is connected in QuickBooks",
            "2. Wait for bank transactions to sync (check QuickBooks → Banking → Review transactions)",
            "3. Once you see the transaction in QuickBooks, call this endpoint again with the same request",
            "4. The system will automatically find the bank transaction, match it with the Bill, create Bill Payment, and categorize both (if categories provided)"
          ],
          option2: "Manual Bill Payment",
          option2Steps: [
            "1. Use /api/bill-payment/pay endpoint to manually create Bill Payment",
            "2. This will pay the Bill even without matching bank transaction"
          ]
        }
      });
    }

    // Payment found! Now create Bill Payment if autoCreateBillPayment is true
      if (matchedTransaction) {
        const entityName = matchedTransaction.EntityRef?.name || "";
        const memo = matchedTransaction.PrivateNote || matchedTransaction.Memo || "";
        
        console.log("✓ Payment found:", matchedTransaction.Id, "Type:", transactionType);
        console.log("  Account:", matchedAccountName || "Unknown");
        console.log("  Payee/Entity:", entityName || "Not specified");
        console.log("  Amount:", matchedTransaction.TotalAmt || matchedTransaction.Amount);
        console.log("  Date:", matchedTransaction.TxnDate);
        console.log("  Memo/Bank Detail:", memo || "Not specified");
      }

    if (!autoCreateBillPayment) {
      return res.json({
        status: "PAYMENT_FOUND",
        message: "Revolut payment found but Bill Payment not created (autoCreateBillPayment: false)",
        bill: {
          id: bill.Id,
          docNumber: bill.DocNumber,
          balance: bill.Balance,
          status: "UNPAID"
        },
        bankTransaction: {
          id: matchedTransaction.Id,
          type: transactionType,
          amount: matchedTransaction.TotalAmt || matchedTransaction.Amount,
          date: matchedTransaction.TxnDate
        },
        actionRequired: "CREATE_BILL_PAYMENT",
        endpoint: "/api/bill-payment/pay",
        uiMessage: "✓ Payment found. Click to confirm and create Bill Payment."
      });
    }

    // ========================================================================
    // STEP 4: CREATE BILL PAYMENT
    // ========================================================================
    console.log("Step 3: Creating Bill Payment...");
    
    try {
      const vendorId = bill.VendorRef?.value;
      if (!vendorId) {
        return res.status(400).json({
          status: "ERROR",
          error: "Vendor not found in Bill",
          message: "Cannot create Bill Payment without vendor information"
        });
      }

      // Get vendor details
      const vendorQuery = `SELECT * FROM Vendor WHERE Id = '${vendorId}'`;
      const vendorResponse = await qboService.queryQBO(vendorQuery);
      const vendor = vendorResponse?.QueryResponse?.Vendor?.[0];

      if (!vendor) {
        return res.status(400).json({
          status: "ERROR",
          error: "Vendor not found",
          message: "Cannot create Bill Payment without vendor"
        });
      }

      console.log("Using vendor for Bill Payment:", vendor.Id, vendor.DisplayName);

      // Create Bill Payment
      const billPayment = await createBillPaymentForMatch(
        bill, 
        vendor, 
        matchedTransaction.TxnDate || customFields.date
      );

      console.log("✓ Bill Payment created:", billPayment?.BillPayment?.Id);

      // ========================================================================
      // STEP 5: CREATE EXPENSE TRANSACTION
      // ========================================================================
      console.log("Step 5: Creating Expense transaction...");
      
      let expenseTransaction = null;
      let expenseCreated = false;
      
      try {
        // Use supplier name from request body, not from matched transaction
        const supplierName = customFields.supplier || customFields.account_name;
        const vendorNameForExpense = supplierName || vendor.DisplayName || vendor.CompanyName;
        
        console.log("=== CREATING EXPENSE TRANSACTION ===");
        console.log("Expense transaction vendor details:", {
          supplierName: supplierName,
          accountName: customFields.account_name,
          vendorNameForExpense: vendorNameForExpense,
          vendorId: vendor.Id,
          vendorDisplayName: vendor.DisplayName,
          vendorCompanyName: vendor.CompanyName
        });
        
        // Prepare expense data
        const rawText = invoiceData.details.rawText || "";
        const expenseData = {
          vendorName: vendorNameForExpense,  // Use supplier from request, not matched transaction
          totalAmount: bill.TotalAmt,
          txnDate: matchedTransaction.TxnDate || customFields.date,
          description: `Payment for ${bill.DocNumber} - ${supplierName || vendor.DisplayName}`,
          privateNote: `Bill Payment: ${bill.DocNumber}. Bank: ${customFields.bank_name || 'N/A'}, Acc No: ${customFields.account_no || 'N/A'}`,
          docNumber: `EXP-${bill.DocNumber}`,
          accountId: matchedTransaction.AccountRef?.value || "35",
          accountName: matchedAccountName || matchedTransaction.AccountRef?.name || "Checking",
          lineItems: qboService.parseLineItemsFromRawText(rawText) || [{
            description: `Payment for ${bill.DocNumber}`,
            amount: bill.TotalAmt
          }]
        };
        
        console.log("Expense data:", JSON.stringify(expenseData, null, 2));
        
        // Create Expense transaction using the same vendor as the Bill
        const expenseResult = await qboService.createExpenseInQBO(expenseData, vendor.Id);
        
        if (!expenseResult || !expenseResult.Expense) {
          throw new Error("Expense creation returned no result");
        }
        
        expenseTransaction = expenseResult.Expense;
        expenseCreated = true;
        
        console.log("✓ Expense transaction created:", expenseTransaction?.Id, "DocNumber:", expenseTransaction?.DocNumber);
        
      } catch (expenseError) {
        console.error("Error creating Expense transaction:", expenseError.message);
        console.error("Error details:", expenseError.response?.data || expenseError);
        // Don't fail the entire request if expense creation fails
        // Log the error but continue with success response
        console.warn("⚠ Expense transaction creation failed, but Bill Payment was successful");
      }

      // ========================================================================
      // STEP 6: AUTOMATIC CATEGORIZATION (Like Dext)
      // ========================================================================
      console.log("Step 6: Automatic categorization (if categories provided)...");
      
      const categorizationResults = {
        bankTransaction: null,
        bill: null
      };
      
      // Only categorize if categories are provided
      if (categories) {
        try {
          // Fetch all accounts to validate category accounts
          const accountsResponse = await qboService.fetchAccounts();
          const accounts = accountsResponse?.QueryResponse?.Account || [];
          
          // Categorize Bank Transaction (like Dext does automatically)
          if (categories.bankTransaction && matchedTransaction) {
            // Support both accountId and accountName - if only accountName provided, we'll look it up
            const bankCategoryAccount = accounts.find(acc => {
              if (categories.bankTransaction.accountId) {
                return acc.Id === categories.bankTransaction.accountId.toString();
              }
              if (categories.bankTransaction.accountName) {
                // Case-insensitive match for account name
                return acc.Name?.toLowerCase() === categories.bankTransaction.accountName.toLowerCase();
              }
              return false;
            });
            
            if (bankCategoryAccount) {
              try {
                console.log(`Categorizing bank transaction ${transactionType} ${matchedTransaction.Id} to ${bankCategoryAccount.Name}`);
                await qboService.updateTransactionCategory(
                  transactionType,
                  matchedTransaction.Id,
                  bankCategoryAccount.Id,
                  bankCategoryAccount.Name
                );
                categorizationResults.bankTransaction = {
                  status: "SUCCESS",
                  category: {
                    accountId: bankCategoryAccount.Id,
                    accountName: bankCategoryAccount.Name,
                    accountType: bankCategoryAccount.AccountType
                  }
                };
                console.log("✓ Bank transaction categorized successfully");
              } catch (error) {
                console.error(`Error categorizing bank transaction:`, error.message);
                categorizationResults.bankTransaction = {
                  status: "FAILED",
                  error: error.response?.data || error.message
                };
              }
            } else {
              categorizationResults.bankTransaction = {
                status: "FAILED",
                error: "Category account not found in QuickBooks",
                providedCategory: categories.bankTransaction,
                suggestion: "Use GET /api/categorize/accounts to get list of available accounts. You can provide either accountId or accountName (case-insensitive)."
              };
            }
          }
          
          // Categorize Bill
          if (categories.bill && bill) {
            // Support both accountId and accountName - if only accountName provided, we'll look it up
            const billCategoryAccount = accounts.find(acc => {
              if (categories.bill.accountId) {
                return acc.Id === categories.bill.accountId.toString();
              }
              if (categories.bill.accountName) {
                // Case-insensitive match for account name
                return acc.Name?.toLowerCase() === categories.bill.accountName.toLowerCase();
              }
              return false;
            });
            
            if (billCategoryAccount) {
              try {
                console.log(`Categorizing Bill ${bill.Id} to ${billCategoryAccount.Name}`);
                await qboService.updateTransactionCategory(
                  "Bill",
                  bill.Id,
                  billCategoryAccount.Id,
                  billCategoryAccount.Name
                );
                categorizationResults.bill = {
                  status: "SUCCESS",
                  category: {
                    accountId: billCategoryAccount.Id,
                    accountName: billCategoryAccount.Name,
                    accountType: billCategoryAccount.AccountType
                  }
                };
                console.log("✓ Bill categorized successfully");
              } catch (error) {
                console.error(`Error categorizing Bill:`, error.message);
                categorizationResults.bill = {
                  status: "FAILED",
                  error: error.response?.data || error.message
                };
              }
            } else {
              categorizationResults.bill = {
                status: "FAILED",
                error: "Category account not found in QuickBooks",
                providedCategory: categories.bill,
                suggestion: "Use GET /api/categorize/accounts to get list of available accounts. You can provide either accountId or accountName (case-insensitive)."
              };
            }
          }
        } catch (error) {
          console.error("Error in categorization step:", error.message);
          // Don't fail the entire request if categorization fails
        }
      }

      // ========================================================================
      // SUCCESS RESPONSE
      // ========================================================================
      return res.json({
        status: "PAID_SUCCESS",
        message: "Bill has been paid and reconciled successfully",
        bill: {
          id: bill.Id,
          docNumber: bill.DocNumber,
          txnDate: bill.TxnDate,
          totalAmount: bill.TotalAmt,
          balance: 0, // Now paid
          status: "PAID",
          created: billCreated  // Indicates if bill was created in this request
        },
        bankTransaction: {
          id: matchedTransaction.Id,
          type: transactionType,
          amount: matchedTransaction.TotalAmt || matchedTransaction.Amount,
          date: matchedTransaction.TxnDate,
          account: matchedAccountName || matchedTransaction.AccountRef?.name || "Bank Account",
          payee: matchedTransaction.EntityRef?.name || "Not specified",
          memo: matchedTransaction.PrivateNote || matchedTransaction.Memo || "Not specified",
          bankDetail: matchedTransaction.PrivateNote || matchedTransaction.Memo || matchedTransaction.EntityRef?.name || "Not specified"
        },
        billPayment: {
          id: billPayment.BillPayment?.Id,
          txnDate: billPayment.BillPayment?.TxnDate,
          totalAmount: billPayment.BillPayment?.TotalAmt
        },
        expenseTransaction: expenseTransaction ? {
          id: expenseTransaction.Id,
          docNumber: expenseTransaction.DocNumber,
          txnDate: expenseTransaction.TxnDate,
          totalAmount: expenseTransaction.TotalAmt,
          created: expenseCreated
        } : null,
        categorization: Object.keys(categorizationResults).length > 0 ? categorizationResults : null,
        uiMessage: billCreated 
          ? "✓ Bill created and paid successfully! Invoice has been reconciled with Revolut payment."
          : "✓ Invoice paid successfully! Bill has been reconciled with Revolut payment.",
        workflow: {
          billCreated: billCreated,
          paymentMatched: true,
          billPaymentCreated: true,
          expenseTransactionCreated: expenseCreated,
          categorizationPerformed: categories ? true : false
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      console.error("Error creating Bill Payment:", error.message);
      return res.status(500).json({
        status: "PAYMENT_ERROR",
        error: "Payment found but failed to create Bill Payment",
        details: error.response?.data || error.message,
        bill: {
          id: bill.Id,
          docNumber: bill.DocNumber,
          balance: bill.Balance
        },
        bankTransaction: {
          id: matchedTransaction.Id,
          type: transactionType
        },
        uiMessage: "⚠ Error processing payment. Please try again or contact support."
      });
    }

  } catch (error) {
    console.error("Error in handlePayApprove:", error.response?.data || error.message);
    return res.status(500).json({
      status: "ERROR",
      error: error.response?.data || error.message,
      message: "Failed to process pay/approve request",
      uiMessage: "⚠ An error occurred. Please try again."
    });
  }
};

/**
 * Helper function to create Bill Payment
 */
async function createBillPaymentForMatch(bill, vendor, paymentDate) {
  try {
    const token = await getAccessToken();
    const payDate = paymentDate || new Date().toISOString().split('T')[0];
    
    const paymentData = {
      VendorRef: {
        value: vendor.Id.toString(),
        name: vendor.DisplayName || vendor.CompanyName
      },
      CheckPayment: {
        BankAccountRef: {
          value: "35",  // Default: Checking account (should be configurable)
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
      TxnDate: payDate
    };

    console.log("Creating Bill Payment:", JSON.stringify(paymentData, null, 2));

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

    return response.data;
  } catch (error) {
    console.error("Error creating Bill Payment:", error.response?.data || error.message);
    throw error;
  }
}

/**
 * Helper function to extract email and phone from raw text
 */
function extractEmailAndPhoneFromRawText(rawText) {
  try {
    const lines = rawText.split('\n');
    let email = "";
    let phone = "";
    
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (trimmedLine.includes('@') && 
          (trimmedLine.includes('.com') || trimmedLine.includes('.net') || trimmedLine.includes('.org'))) {
        email = trimmedLine;
        break;
      }
    }
    
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (trimmedLine.includes('+') || 
          trimmedLine.match(/\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/)) {
        phone = trimmedLine;
        break;
      }
    }
    
    return { email, phone };
  } catch (error) {
    console.error("Error extracting email and phone:", error);
    return { email: "", phone: "" };
  }
}

module.exports = { handlePayApprove };

