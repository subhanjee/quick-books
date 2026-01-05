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
 *   "autoCreateBillPayment": true  // Default: true - creates Bill Payment if match found
 * }
 * 
 * NOTE: System automatically searches QuickBooks bank transactions (including Revolut account)
 * to find matching payment. No need to provide revolutTransaction in request.
 * 
 * Response:
 * - If match found and paid: Returns success with Bill Payment details
 * - If match found but already paid: Returns already paid status
 * - If no match found: Returns "payment_not_found" with instructions
 * - If bill not found: Returns error with instructions to create bill first
 */
const handlePayApprove = async (req, res) => {
  try {
    const { invoiceData, autoCreateBillPayment = true, autoCreateBill = false } = req.body;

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
    const invoiceNumber = customFields.invoice_number?.replace('#', '').trim();
    const invoiceAmount = parseFloat(customFields.gross_amount?.replace(/[^0-9.-]+/g, '')) || 
                         parseFloat(customFields.net_amount?.replace(/[^0-9.-]+/g, '')) || 0;
    const invoiceDate = customFields.date;

    console.log("Invoice Number:", invoiceNumber);
    console.log("Invoice Amount:", invoiceAmount);
    console.log("Invoice Date:", invoiceDate);

    // Track if bill was created or found
    let billCreated = false;

    // ========================================================================
    // STEP 1: FIND OR CREATE BILL IN QUICKBOOKS
    // ========================================================================
    console.log(`Step 1: Finding Bill in QuickBooks (autoCreateBill: ${autoCreateBill ? 'enabled' : 'disabled'})...`);
    
    const billQuery = `SELECT * FROM Bill WHERE DocNumber = '${invoiceNumber.replace(/'/g, "''")}'`;
    const billResponse = await qboService.queryQBO(billQuery);
    const bills = billResponse?.QueryResponse?.Bill || [];
    
    let bill = null;
    if (bills.length > 0) {
      // If multiple bills, try to match by vendor
      const accountName = customFields.account_name;
      const rawText = invoiceData.details.rawText || "";
      const { email, phone } = extractEmailAndPhoneFromRawText(rawText);
      
      if (accountName) {
        const vendor = await qboService.findVendorByDetails(accountName, email, phone);
        if (vendor) {
          bill = bills.find(b => b.VendorRef?.value === vendor.Id.toString());
        }
      }
      
      if (!bill) {
        bill = bills[0]; // Use first bill if vendor match not found
      }
    }

    // If Bill not found, create it automatically (only if autoCreateBill is true)
    if (!bill) {
      if (!autoCreateBill) {
        // Bill not found and autoCreateBill is false - return error
        return res.status(404).json({
          status: "BILL_NOT_FOUND",
          message: "Bill not found in QuickBooks. Cannot process payment without bill.",
          invoiceNumber: invoiceNumber,
          instructions: [
            "1. Create the bill in QuickBooks first",
            "2. Or set autoCreateBill: true in the request to automatically create the bill",
            "3. Then try again"
          ],
          uiMessage: "⚠ Bill not found. Please create the bill in QuickBooks first, or enable auto-create."
        });
      }
      
      console.log("Bill not found. Creating new Bill (autoCreateBill: true)...");
      
      try {
        const accountName = customFields.account_name;
        const rawText = invoiceData.details.rawText || "";
        const { email, phone } = extractEmailAndPhoneFromRawText(rawText);
        
        // Find or require vendor
        const vendor = await qboService.findVendorByDetails(accountName, email, phone);
        
        if (!vendor) {
          return res.status(404).json({
            status: "VENDOR_NOT_FOUND",
            message: "Vendor not found in QuickBooks. Cannot create Bill without vendor.",
            vendorDetails: {
              accountName: accountName,
              email: email,
              phone: phone,
              suggestedDisplayName: customFields.supplier || accountName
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
        
        console.log("✓ Vendor found:", vendor.Id, vendor.DisplayName);
        
        // Prepare bill data
        const billData = {
          vendorName: vendor.DisplayName || vendor.CompanyName,
          docNumber: invoiceNumber,
          txnDate: invoiceDate || new Date().toISOString().split('T')[0],
          dueDate: qboService.calculateDueDate(invoiceDate || new Date().toISOString().split('T')[0], 30),
          totalAmount: invoiceAmount || 0,
          privateNote: `Invoice parsed from system. Bank: ${customFields.bank_name || 'N/A'}, Acc No: ${customFields.account_no || 'N/A'}`,
          lineItems: qboService.parseLineItemsFromRawText(rawText)
        };
        
        // Create Bill
        const billResult = await qboService.createBillInQBO(billData, vendor.Id);
        bill = billResult.Bill;
        billCreated = true;
        
        console.log("✓ Bill created successfully:", bill.Id);
        
      } catch (error) {
        console.error("Error creating Bill:", error.message);
        return res.status(500).json({
          status: "BILL_CREATION_ERROR",
          error: "Failed to create Bill in QuickBooks",
          details: error.response?.data || error.message,
          uiMessage: "⚠ Failed to create bill. Please try again or create manually."
        });
      }
    } else {
      console.log("✓ Bill found:", bill.Id, "Balance:", bill.Balance);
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
    let searchCriteria = {
      amount: invoiceAmount,
      dateRange: "±7 days",
      tolerance: "$1"
    };

    try {
      // Fetch all bank transactions from QuickBooks
      // These include Revolut account transactions that have been imported to QuickBooks
      const bankTransactions = await qboService.fetchBankTransactions();
      
      if (!bankTransactions || !bankTransactions.BatchItemResponse) {
        throw new Error("Failed to fetch bank transactions from QBO");
      }

      const bankBatchResponses = bankTransactions.BatchItemResponse;
      
      // Search criteria based on invoice details
      const searchAmount = invoiceAmount;
      const searchDate = invoiceDate;
      
      console.log("=== TRANSACTION SEARCH DEBUG ===");
      console.log("Search Amount:", searchAmount);
      console.log("Search Date:", searchDate);
      console.log("Amount Tolerance: ±$1");
      console.log("Date Tolerance: ±7 days");
      
      // Debug: Count transactions by type
      let totalTransactions = 0;
      for (const batchResponse of bankBatchResponses) {
        const queryResponse = batchResponse.QueryResponse;
        let count = 0;
        if (queryResponse?.Deposit) count = Array.isArray(queryResponse.Deposit) ? queryResponse.Deposit.length : (queryResponse.Deposit ? 1 : 0);
        else if (queryResponse?.Check) count = Array.isArray(queryResponse.Check) ? queryResponse.Check.length : (queryResponse.Check ? 1 : 0);
        else if (queryResponse?.Expense) count = Array.isArray(queryResponse.Expense) ? queryResponse.Expense.length : (queryResponse.Expense ? 1 : 0);
        else if (queryResponse?.Purchase) count = Array.isArray(queryResponse.Purchase) ? queryResponse.Purchase.length : (queryResponse.Purchase ? 1 : 0);
        else if (queryResponse?.CreditCardCharge) count = Array.isArray(queryResponse.CreditCardCharge) ? queryResponse.CreditCardCharge.length : (queryResponse.CreditCardCharge ? 1 : 0);
        totalTransactions += count;
        if (count > 0) {
          console.log(`  ${batchResponse.bId}: ${count} transactions`);
        }
      }
      console.log(`Total transactions to search: ${totalTransactions}`);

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
            const txnAmount = parseFloat(txn.TotalAmt || txn.Amount || 0);
            const amountDiff = Math.abs(txnAmount - searchAmount);
            
            // Debug: Log transactions with amounts close to search amount (within $100 for debugging)
            if (amountDiff <= 100) {
              console.log(`  Checking ${batchResponse.bId}: Amount=${txnAmount}, Date=${txn.TxnDate}, ID=${txn.Id}, Diff=$${amountDiff.toFixed(2)}`);
            }
            
            // Match by amount (within $1 tolerance)
            if (amountDiff <= 1) {
              console.log(`  ✓ Amount match found! Amount=${txnAmount}, Date=${txn.TxnDate}, ID=${txn.Id}`);
              
              // Match by date (within 7 days tolerance)
              let dateMatches = true;
              if (searchDate) {
                try {
                  const txnDate = new Date(txn.TxnDate);
                  const searchDateObj = new Date(searchDate);
                  const dateDiff = Math.abs(txnDate - searchDateObj) / (1000 * 60 * 60 * 24); // days
                  dateMatches = dateDiff <= 7;
                  
                  if (!dateMatches) {
                    console.log(`    ✗ Date mismatch: TxnDate=${txn.TxnDate}, SearchDate=${searchDate}, Diff=${dateDiff.toFixed(1)} days (max 7)`);
                  } else {
                    console.log(`    ✓ Date match: Diff=${dateDiff.toFixed(1)} days`);
                  }
                } catch (dateError) {
                  console.error(`    ✗ Date parsing error:`, dateError.message);
                  dateMatches = false;
                }
              }
              
              if (dateMatches) {
                // Check if transaction is from Revolut account
                // Revolut accounts in QuickBooks: "Revolut USD", "Revolut Current", etc.
                const accountName = txn.AccountRef?.name || "";
                const entityName = txn.EntityRef?.name || ""; // Payee in QuickBooks UI
                
                // Check if account name contains "Revolut" (case-insensitive)
                // QuickBooks shows accounts like "Revolut USD", "Revolut Current"
                const isRevolutAccount = accountName.toLowerCase().includes("revolut");
                
                // Additional checks for Revolut indicators:
                // - Check PrivateNote or Memo for Revolut references
                // - Check Entity (Payee) name for supplier matches
                const memo = txn.PrivateNote || txn.Memo || "";
                const hasRevolutInMemo = memo.toLowerCase().includes("revolut");
                
                // Check if payee/supplier name matches invoice supplier
                const supplierMatch = customFields.supplier && entityName && 
                                    entityName.toLowerCase().includes(customFields.supplier.toLowerCase());
                
                // Priority matching:
                // 1. Revolut account + amount/date match
                // 2. Any account + amount/date + supplier name match
                // 3. Any account + amount/date match
                if (isRevolutAccount || supplierMatch || !matchedTransaction) {
                  matchedTransaction = txn;
                  transactionType = batchResponse.bId === "deposits" ? "Deposit" :
                                   batchResponse.bId === "checks" ? "Check" :
                                   batchResponse.bId === "expenses" ? "Expense" :
                                   batchResponse.bId === "purchases" ? "Purchase" :
                                   batchResponse.bId === "creditcardcharges" ? "CreditCardCharge" : "Unknown";
                  matchedAccountName = accountName;
                  
                  // If we found a perfect match (Revolut account + supplier match), stop searching
                  if (isRevolutAccount && supplierMatch) {
                    console.log("✓ Found perfect match: Revolut account + Supplier match");
                    console.log("  Account:", accountName);
                    console.log("  Payee:", entityName);
                    break;
                  }
                }
              }
            }
          }
          
          // If we found a perfect Revolut match, stop searching
          if (matchedTransaction && matchedAccountName && matchedAccountName.toLowerCase().includes("revolut")) {
            const entityName = matchedTransaction.EntityRef?.name || "";
            if (customFields.supplier && entityName && entityName.toLowerCase().includes(customFields.supplier.toLowerCase())) {
              break;
            }
          }
        }
      }
    } catch (error) {
      console.error("Error searching for bank transactions:", error.message);
      return res.status(500).json({
        status: "SEARCH_ERROR",
        error: "Failed to search for Revolut payment in QuickBooks",
        details: error.message
      });
    }

    // ========================================================================
    // STEP 3: HANDLE MATCH RESULTS
    // ========================================================================
    
    console.log("=== SEARCH COMPLETE ===");
    if (matchedTransaction) {
      console.log("✓ Match found!");
    } else {
      console.log("✗ No match found after searching all transactions");
    }
    console.log("========================");
    
    if (!matchedTransaction) {
      // No matching payment found in QuickBooks bank transactions
      return res.json({
        status: "PAYMENT_NOT_FOUND",
        message: "No matching payment found in QuickBooks bank transactions",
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
          dateTolerance: "±7 days"
        },
        searchedAccounts: "All QuickBooks bank accounts (including Revolut)",
        uiMessage: "⚠ No payment found in QuickBooks. The payment may not have been imported yet, or the amount/date doesn't match.",
        instructions: [
          "1. Verify the payment has been made from your Revolut account",
          "2. Ensure the Revolut transaction has been imported to QuickBooks bank transactions",
          "3. Wait a few minutes and try again if payment was just made",
          "4. Check that the payment amount matches the invoice amount (within $1)",
          "5. Check that the payment date is within 7 days of the invoice date"
        ],
        nextSteps: [
          "Import Revolut transactions to QuickBooks bank account",
          "Or manually create Bill Payment using /api/bill-payment/pay endpoint"
        ]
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

      // Create Bill Payment
      const billPayment = await createBillPaymentForMatch(
        bill, 
        vendor, 
        matchedTransaction.TxnDate || customFields.date
      );

      console.log("✓ Bill Payment created:", billPayment?.BillPayment?.Id);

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
        uiMessage: billCreated 
          ? "✓ Bill created and paid successfully! Invoice has been reconciled with Revolut payment."
          : "✓ Invoice paid successfully! Bill has been reconciled with Revolut payment.",
        workflow: {
          billCreated: billCreated,
          paymentMatched: true,
          billPaymentCreated: true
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

