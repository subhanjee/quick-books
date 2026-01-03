const qboService = require('../services/qboService');
const { getAccessToken } = require('../services/authService');
const axios = require('axios');
const config = require('../config/config');

/**
 * ====================================================================================
 * COMPLETE WORKFLOW ENDPOINT - SUPPLIER INVOICE TO QUICKBOOKS RECONCILIATION
 * ====================================================================================
 * 
 * This endpoint implements the complete workflow described in the client requirements:
 * 
 * 1. Supplier Invoice arrives via email
 * 2. Extract invoice details (this endpoint receives parsed data)
 * 3. Create Bill in QuickBooks (if not exists)
 * 4. Match Bill with Revolut bank transaction
 * 5. Create Bill Payment to link them (reconciliation)
 * 6. Categorize both Bill and Bank Transaction
 * 
 * ACCOUNTING FLOW:
 * Supplier Invoice → Bill → Bill Payment → Bank Transaction
 * 
 * CORRECT QUICKBOOKS ENTITY MAPPING:
 * - Supplier Invoice → Bill (NOT Invoice)
 * - Revolut Transaction → Bank Transaction (Expense/Check/Deposit)
 * - Matching → Bill Payment (links Bill to Bank Transaction)
 * 
 * ====================================================================================
 */

/**
 * Complete workflow: Create Bill → Match with Bank Transaction → Create Bill Payment → Categorize
 * 
 * This endpoint handles the entire process from supplier invoice to reconciled payment:
 * 
 * Step 1: Create or find Bill in QuickBooks
 * Step 2: Find matching bank transaction (Revolut)
 * Step 3: Create Bill Payment to link Bill and Bank Transaction
 * Step 4: Categorize both Bill and Bank Transaction
 * 
 * Request Body:
 * {
 *   "invoiceData": { ... },           // Parsed supplier invoice data
 *   "revolutTransaction": { ... },    // Revolut transaction data
 *   "categories": {                    // Optional: Categories for both transactions
 *     "bill": {
 *       "accountId": "67",
 *       "accountName": "Office Supplies"
 *     },
 *     "bankTransaction": {
 *       "accountId": "67",
 *       "accountName": "Office Supplies"
 *     }
 *   },
 *   "autoCreateBill": true,            // Auto-create Bill if not found (default: true)
 *   "autoCreateBillPayment": true,     // Auto-create Bill Payment when matched (default: true)
 *   "autoCategorize": false            // Auto-categorize if categories provided (default: false)
 * }
 */
const completeWorkflow = async (req, res) => {
  try {
    const { 
      invoiceData, 
      revolutTransaction, 
      categories,
      autoCreateBill = true,
      autoCreateBillPayment = true,
      autoCategorize = false
    } = req.body;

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
    const workflowSteps = [];

    // ========================================================================
    // STEP 1: CREATE OR FIND BILL IN QUICKBOOKS
    // ========================================================================
    console.log("=== STEP 1: Creating/Finding Bill ===");
    
    let bill = null;
    let billCreated = false;
    
    try {
      // Extract invoice number
      const invoiceNumber = customFields.invoice_number?.replace('#', '').trim();
      
      // Search for existing Bill
      const billQuery = `SELECT * FROM Bill WHERE DocNumber = '${invoiceNumber.replace(/'/g, "''")}'`;
      const billResponse = await qboService.queryQBO(billQuery);
      const bills = billResponse?.QueryResponse?.Bill || [];
      
      if (bills.length > 0) {
        // Find bill by vendor match
        const accountName = customFields.account_name;
        const { email, phone } = extractEmailAndPhoneFromRawText(invoiceData.details.rawText || "");
        
        const vendor = await qboService.findVendorByDetails(accountName, email, phone);
        
        if (vendor) {
          bill = bills.find(b => b.VendorRef?.value === vendor.Id.toString());
        }
        
        if (!bill && bills.length > 0) {
          bill = bills[0]; // Use first bill if vendor match not found
        }
      }
      
      if (!bill && autoCreateBill) {
        // Create Bill using the createBillController logic
        // For simplicity, we'll call the service functions directly
        console.log("Bill not found. Creating new Bill...");
        
        const accountName = customFields.account_name;
        const { email, phone } = extractEmailAndPhoneFromRawText(invoiceData.details.rawText || "");
        
        const vendor = await qboService.findVendorByDetails(accountName, email, phone);
        
        if (!vendor) {
          return res.status(404).json({
            error: "Vendor not found",
            message: "Please create vendor first in QuickBooks",
            vendorDetails: {
              accountName: accountName,
              email: email,
              phone: phone
            }
          });
        }
        
        // Prepare bill data
        const billData = {
          vendorName: vendor.DisplayName || vendor.CompanyName,
          docNumber: invoiceNumber,
          txnDate: customFields.date,
          dueDate: qboService.calculateDueDate(customFields.date, 30),
          totalAmount: parseFloat(customFields.gross_amount?.replace(/[^0-9.-]+/g, '')) || 0,
          privateNote: `Invoice parsed from system. Bank: ${customFields.bank_name}, Acc No: ${customFields.account_no}`,
          lineItems: qboService.parseLineItemsFromRawText(invoiceData.details.rawText || "")
        };
        
        const billResult = await qboService.createBillInQBO(billData, vendor.Id);
        bill = billResult.Bill;
        billCreated = true;
        workflowSteps.push({
          step: "CREATE_BILL",
          status: "SUCCESS",
          message: "Bill created successfully",
          billId: bill.Id
        });
      } else if (bill) {
        workflowSteps.push({
          step: "FIND_BILL",
          status: "SUCCESS",
          message: "Bill found in QuickBooks",
          billId: bill.Id
        });
      } else {
        return res.status(404).json({
          error: "Bill not found and autoCreateBill is false",
          suggestion: "Set autoCreateBill to true or create Bill first using /bill/create"
        });
      }
    } catch (error) {
      console.error("Error in Step 1 (Create/Find Bill):", error.message);
      workflowSteps.push({
        step: "CREATE_BILL",
        status: "FAILED",
        error: error.message
      });
      return res.status(500).json({
        error: "Failed to create or find Bill",
        details: error.message,
        workflowSteps: workflowSteps
      });
    }

    // ========================================================================
    // STEP 2: FIND MATCHING BANK TRANSACTION
    // ========================================================================
    console.log("=== STEP 2: Finding matching bank transaction ===");
    
    let matchedTransaction = null;
    let transactionType = null;
    
    try {
      const bankTransactions = await qboService.fetchBankTransactions();
      
      if (!bankTransactions || !bankTransactions.BatchItemResponse) {
        throw new Error("Failed to fetch bank transactions from QBO");
      }

      const bankBatchResponses = bankTransactions.BatchItemResponse;
      const revolutAmount = parseFloat(revolutTransaction.amount) || 0;
      const revolutDate = revolutTransaction.date || revolutTransaction.transaction_date;

      // Search through all bank transaction types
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
          matchedTransaction = transactions.find(txn => {
            const amountDiff = Math.abs((txn.TotalAmt || txn.Amount || 0) - revolutAmount);
            
            if (revolutDate) {
              const txnDate = new Date(txn.TxnDate);
              const bankDate = new Date(revolutDate);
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
            transactionType = batchResponse.bId === "deposits" ? "Deposit" :
                             batchResponse.bId === "checks" ? "Check" :
                             batchResponse.bId === "expenses" ? "Expense" :
                             batchResponse.bId === "purchases" ? "Purchase" :
                             batchResponse.bId === "creditcardcharges" ? "CreditCardCharge" : "Unknown";
            break;
          }
        }
      }

      if (matchedTransaction) {
        workflowSteps.push({
          step: "MATCH_BANK_TRANSACTION",
          status: "SUCCESS",
          message: "Bank transaction matched",
          transactionId: matchedTransaction.Id,
          transactionType: transactionType
        });
      } else {
        workflowSteps.push({
          step: "MATCH_BANK_TRANSACTION",
          status: "NOT_FOUND",
          message: "No matching bank transaction found",
          suggestion: "Bank transaction may not be imported to QuickBooks yet"
        });
      }
    } catch (error) {
      console.error("Error in Step 2 (Match Bank Transaction):", error.message);
      workflowSteps.push({
        step: "MATCH_BANK_TRANSACTION",
        status: "FAILED",
        error: error.message
      });
    }

    // ========================================================================
    // STEP 3: CREATE BILL PAYMENT (if matched and autoCreateBillPayment is true)
    // ========================================================================
    console.log("=== STEP 3: Creating Bill Payment ===");
    
    let billPayment = null;
    
    if (matchedTransaction && autoCreateBillPayment && bill.Balance > 0) {
      try {
        const vendorId = bill.VendorRef?.value;
        if (vendorId) {
          const vendorQuery = `SELECT * FROM Vendor WHERE Id = '${vendorId}'`;
          const vendorResponse = await qboService.queryQBO(vendorQuery);
          const vendor = vendorResponse?.QueryResponse?.Vendor?.[0];
          
          if (vendor) {
            billPayment = await createBillPaymentForMatch(bill, vendor, revolutTransaction);
            workflowSteps.push({
              step: "CREATE_BILL_PAYMENT",
              status: "SUCCESS",
              message: "Bill Payment created successfully",
              billPaymentId: billPayment?.BillPayment?.Id
            });
          }
        }
      } catch (error) {
        console.error("Error in Step 3 (Create Bill Payment):", error.message);
        workflowSteps.push({
          step: "CREATE_BILL_PAYMENT",
          status: "FAILED",
          error: error.message
        });
      }
    } else if (bill.Balance === 0) {
      workflowSteps.push({
        step: "CREATE_BILL_PAYMENT",
        status: "SKIPPED",
        message: "Bill is already paid"
      });
    } else if (!matchedTransaction) {
      workflowSteps.push({
        step: "CREATE_BILL_PAYMENT",
        status: "SKIPPED",
        message: "No matching bank transaction found"
      });
    }

    // ========================================================================
    // STEP 4: CATEGORIZE (if categories provided and autoCategorize is true)
    // ========================================================================
    console.log("=== STEP 4: Categorizing transactions ===");
    
    let categorizationResults = {
      bill: null,
      bankTransaction: null
    };
    
    if (categories && autoCategorize) {
      try {
        const accountsResponse = await qboService.fetchAccounts();
        const accounts = accountsResponse?.QueryResponse?.Account || [];
        
        // Categorize Bill
        if (categories.bill) {
          const billCategoryAccount = accounts.find(acc => 
            acc.Id === categories.bill.accountId.toString() || 
            acc.Name === categories.bill.accountName
          );
          
          if (billCategoryAccount) {
            try {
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
                  accountName: billCategoryAccount.Name
                }
              };
            } catch (error) {
              categorizationResults.bill = {
                status: "FAILED",
                error: error.message
              };
            }
          }
        }
        
        // Categorize Bank Transaction
        if (categories.bankTransaction && matchedTransaction) {
          const bankCategoryAccount = accounts.find(acc => 
            acc.Id === categories.bankTransaction.accountId.toString() || 
            acc.Name === categories.bankTransaction.accountName
          );
          
          if (bankCategoryAccount) {
            try {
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
                  accountName: bankCategoryAccount.Name
                }
              };
            } catch (error) {
              categorizationResults.bankTransaction = {
                status: "FAILED",
                error: error.message
              };
            }
          }
        }
        
        workflowSteps.push({
          step: "CATEGORIZE",
          status: "SUCCESS",
          results: categorizationResults
        });
      } catch (error) {
        console.error("Error in Step 4 (Categorize):", error.message);
        workflowSteps.push({
          step: "CATEGORIZE",
          status: "FAILED",
          error: error.message
        });
      }
    } else {
      workflowSteps.push({
        step: "CATEGORIZE",
        status: "SKIPPED",
        message: "Categories not provided or autoCategorize is false"
      });
    }

    // ========================================================================
    // PREPARE FINAL RESPONSE
    // ========================================================================
    const response = {
      message: "Complete workflow executed",
      status: "SUCCESS",
      workflowSteps: workflowSteps,
      bill: {
        id: bill.Id,
        docNumber: bill.DocNumber,
        txnDate: bill.TxnDate,
        totalAmount: bill.TotalAmt,
        balance: billPayment ? 0 : bill.Balance,
        status: billPayment ? "PAID" : (bill.Balance === 0 ? "PAID" : "UNPAID"),
        vendor: bill.VendorRef?.name,
        created: billCreated
      },
      bankTransaction: matchedTransaction ? {
        id: matchedTransaction.Id,
        type: transactionType,
        txnDate: matchedTransaction.TxnDate,
        amount: matchedTransaction.TotalAmt || matchedTransaction.Amount,
        matched: true
      } : {
        matched: false,
        revolutTransaction: revolutTransaction
      },
      billPayment: billPayment ? {
        id: billPayment.BillPayment?.Id,
        txnDate: billPayment.BillPayment?.TxnDate,
        totalAmount: billPayment.BillPayment?.TotalAmt,
        created: true
      } : null,
      categorization: categorizationResults,
      notes: [
        "Supplier invoices are Bills in QuickBooks, not Invoices",
        "Bill Payment links the Bill to the Bank Transaction (reconciliation)",
        "Both transactions can be categorized for proper accounting"
      ]
    };

    res.json(response);

  } catch (error) {
    console.error("Error in complete workflow:", error.response?.data || error.message);
    res.status(500).json({
      error: error.response?.data || error.message,
      message: "Failed to execute complete workflow"
    });
  }
};

/**
 * Helper function to create Bill Payment when Bill and Bank Transaction are matched
 */
async function createBillPaymentForMatch(bill, vendor, revolutDetails) {
  try {
    const token = await getAccessToken();
    const paymentDate = revolutDetails.date || new Date().toISOString().split('T')[0];
    
    const paymentData = {
      VendorRef: {
        value: vendor.Id.toString()
      },
      CheckPayment: {
        BankAccountRef: {
          value: "35",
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

module.exports = { completeWorkflow };
