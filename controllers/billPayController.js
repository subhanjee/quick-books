
const qboService = require('../services/qboService');
const axios = require('axios');
const config = require('../config/config');
const { getAccessToken } = require('../services/authService'); // FIXED: Import from authService

/**
 * ====================================================================================
 * ACCOUNTING FLOW EXPLANATION (CRITICAL FOR UNDERSTANDING THIS ENDPOINT):
 * ====================================================================================
 * 
 * Supplier Invoice → Bill → Bill Payment → Bank Transaction
 * 
 * 1. BILL (in QuickBooks):
 *    - Created from supplier invoice
 *    - Status: UNPAID (Balance > 0)
 *    - Represents money YOU OWE to the supplier
 * 
 * 2. REVOLUT BANK TRANSACTION:
 *    - The actual payment made from your bank account
 *    - Shows money leaving your account
 *    - In QuickBooks: This is a bank transaction (Expense, Check, etc.)
 * 
 * 3. BILL PAYMENT (in QuickBooks):
 *    - Created by this endpoint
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
 * ACCOUNTING IMPACT:
 * - Bill Payment reduces Accounts Payable (AP)
 * - Bill Payment reduces Bank Account balance
 * - Bill status changes from UNPAID to PAID
 * 
 * ====================================================================================
 */

/**
 * Create a Bill Payment in QuickBooks to pay a Bill
 * 
 * This endpoint:
 * 1. Finds the Bill by invoice number and vendor
 * 2. Checks if Bill is already paid
 * 3. Creates Bill Payment to link Bill to bank account
 * 4. Closes the Bill (sets Balance = 0)
 * 
 * This is the RECONCILIATION step that links:
 * - The Bill (what you owe) → Bank Transaction (what you paid)
 * 
 * Request Body: Same structure as /bill/create
 * Response: Bill Payment details with updated Bill status
 */
const createBillPayment = async (req, res) => {
  try {
    const parsed = req.body;

    if (!parsed || !parsed.details || !parsed.details.customFields) {
      return res.status(400).json({
        error: "Invalid parsed invoice format"
      });
    }

    const custom = parsed.details.customFields;
    const rawText = parsed.details.rawText || "";

    // Step 1: Extract vendor details from JSON
    const accountName = custom.account_name; // "Studio Shodwe"
    const accountNo = custom.account_no;     // "1234567890"
    
    // Extract email and phone from raw text
    const { email, phone } = extractEmailAndPhoneFromRawText(rawText);

    console.log("Step 1: Extracted vendor details:", {
      accountName,
      accountNo,
      email,
      phone
    });

    // Step 2: Check if vendor exists
    console.log(`Step 2: Checking if vendor exists - Account: "${accountName}", Email: "${email}", Phone: "${phone}"`);
    
    const vendor = await qboService.findVendorByDetails(accountName, email, phone);
    
    if (!vendor) {
      console.log(`Step 3: Vendor "${accountName}" NOT FOUND`);
      
      return res.status(404).json({
        message: "Vendor not found in QBO",
        error: "Please create vendor first in QuickBooks",
        vendorDetails: {
          accountName: accountName,
          accountNumber: accountNo,
          email: email || "Extract from invoice",
          phone: phone || "Extract from invoice",
          suggestedDisplayName: custom.supplier || accountName
        },
        instructions: [
          "1. Go to QuickBooks Online",
          "2. Navigate to Expenses → Vendors",
          "3. Click 'New vendor'",
          "4. Enter the vendor details above",
          "5. Save the vendor",
          "6. Try submitting this invoice again"
        ]
      });
    }

    console.log(`Step 3: Vendor found - ID: ${vendor.Id}, Name: ${vendor.DisplayName}`);

    // Step 4: Extract bill data
    const docNumber = custom.invoice_number?.replace('#', '').trim();
    
    console.log(`Step 4: Searching for bill with DocNumber: "${docNumber}"`);

    // Step 5: Check if bill already exists
    let existingBill = null;
    try {
      const query = `SELECT * FROM Bill WHERE DocNumber = '${docNumber}'`;
      console.log(`Querying: ${query}`);
      
      const qboResponse = await qboService.queryQBO(query);
      const bills = qboResponse?.QueryResponse?.Bill || [];
      
      if (bills.length > 0) {
        // Check if any bill matches this vendor
        for (const bill of bills) {
          if (bill.VendorRef?.value === vendor.Id.toString()) {
            existingBill = bill;
            break;
          }
        }
        
        if (!existingBill) {
          console.log(`✗ Bill with DocNumber "${docNumber}" exists but for different vendor`);
          return res.status(400).json({
            message: "Bill exists but belongs to different vendor",
            error: "Cannot process payment for different vendor"
          });
        }
      } else {
        console.log(`✗ Bill with DocNumber "${docNumber}" NOT FOUND`);
        return res.status(404).json({
          message: "Bill not found in QBO",
          error: "Please create bill first before making payment"
        });
      }
      
    } catch (billCheckError) {
      console.error(`✗ Error checking for bill: ${billCheckError.message}`);
      return res.status(500).json({
        error: billCheckError.message,
        message: "Failed to check bill existence"
      });
    }

    // Step 6: Check bill status
    console.log(`Step 6: Checking bill status - ID: ${existingBill.Id}, Balance: ${existingBill.Balance}`);
    
    const balance = existingBill.Balance || 0;
    const isPaid = balance === 0;
    
    if (isPaid) {
      console.log(`✓ Bill is already PAID`);
      return res.status(409).json({
        message: "Bill is already PAID in QBO",
        status: "PAID",
        billId: existingBill.Id,
        docNumber: existingBill.DocNumber,
        txnDate: existingBill.TxnDate,
        totalAmount: existingBill.TotalAmt,
        balance: existingBill.Balance,
        vendorName: existingBill.VendorRef?.name || vendor.DisplayName,
        vendor_id: vendor.Id,
        vendor_email: vendor.PrimaryEmailAddr?.Address || email || "",
        vendor_phone: vendor.PrimaryPhone?.FreeFormNumber || phone || "",
        dueDate: existingBill.DueDate,
        privateNote: existingBill.PrivateNote || ""
      });
    }

    console.log(`✓ Bill is UNPAID - Balance: ${balance}, Proceeding with payment...`);

    // Step 7: Create Bill Payment
    console.log(`Step 7: Creating bill payment for Bill ID: ${existingBill.Id}`);
    
    const paymentResult = await createBillPaymentInQBO(existingBill, vendor);

    console.log("✓ Step 8: Bill payment created successfully");

    res.json({
      message: "Bill payment created successfully in QBO",
      status: "PAID",
      billPayment: {
        id: paymentResult.BillPayment.Id,
        txnDate: paymentResult.BillPayment.TxnDate,
        totalAmount: paymentResult.BillPayment.TotalAmt
      },
      originalBill: {
        id: existingBill.Id,
        docNumber: existingBill.DocNumber,
        txnDate: existingBill.TxnDate,
        totalAmount: existingBill.TotalAmt,
        balance: 0, // Now paid
        vendorName: existingBill.VendorRef?.name || vendor.DisplayName
      },
      vendor: {
        id: vendor.Id,
        name: vendor.DisplayName || vendor.CompanyName,
        email: vendor.PrimaryEmailAddr?.Address || "",
        phone: vendor.PrimaryPhone?.FreeFormNumber || ""
      }
    });

  } catch (error) {
    console.error("✗ Error creating bill payment:", error.response?.data || error);
    console.error("Full error:", error);
    
    res.status(500).json({
      error: error.response?.data || error.message,
      message: "Failed to create bill payment in QBO"
    });
  }
};

/**
 * Helper function to create Bill Payment in QuickBooks
 * 
 * This function creates a Bill Payment that:
 * 1. Links the Bill to the bank account
 * 2. Closes the Bill (sets Balance = 0)
 * 3. Reduces the bank account balance
 * 
 * ACCOUNTING IMPACT:
 * - Debits: Bank Account (reduces balance)
 * - Credits: Accounts Payable (reduces what you owe)
 * - Bill status: UNPAID → PAID
 * 
 * @param {Object} bill - The Bill object from QuickBooks
 * @param {Object} vendor - The Vendor object from QuickBooks
 * @returns {Object} Bill Payment response from QuickBooks
 */
async function createBillPaymentInQBO(bill, vendor) {
  try {
    const token = await getAccessToken(); // FIXED: Now using getAccessToken from authService
    
    // Current date in YYYY-MM-DD format
    const today = new Date().toISOString().split('T')[0];
    
    // Bill Payment data structure
    // This links the Bill (what you owe) to the Bank Account (what you paid)
    const paymentData = {
      VendorRef: {
        value: vendor.Id.toString(),
        name: vendor.DisplayName || vendor.CompanyName
      },
      CheckPayment: {
        BankAccountRef: {
          value: "35",          // Static: Checking account (should be configurable)
          name: "Checking"
        }
      },
      TotalAmt: bill.TotalAmt,  // Amount to pay (should match Bill.TotalAmt)
      Line: [
        {
          Amount: bill.TotalAmt,
          LinkedTxn: [
            {
              TxnId: bill.Id,      // Link to the Bill
              TxnType: "Bill"       // Type: Bill (not Invoice)
            }
          ]
        }
      ],
      TxnDate: today  // Payment date
    };

    console.log("Creating bill payment with data:", JSON.stringify(paymentData, null, 2));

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

    console.log("Bill payment response:", response.data);
    return response.data;

  } catch (error) {
    console.error("Error creating bill payment in QBO:", error.response?.data || error.message);
    throw error;
  }
}

// Helper function to extract email and phone from raw text
function extractEmailAndPhoneFromRawText(rawText) {
  try {
    const lines = rawText.split('\n');
    let email = "";
    let phone = "";
    
    // Extract email (look for @ and .com)
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (trimmedLine.includes('@') && 
          (trimmedLine.includes('.com') || trimmedLine.includes('.net') || trimmedLine.includes('.org'))) {
        email = trimmedLine;
        break;
      }
    }
    
    // Extract phone (look for patterns like +123-456-7890 or (123) 456-7890)
    for (const line of lines) {
      const trimmedLine = line.trim();
      // Match patterns: +XXX-XXX-XXXX, (XXX) XXX-XXXX, XXX-XXX-XXXX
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

module.exports = { createBillPayment };