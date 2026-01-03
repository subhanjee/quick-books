
const qboService = require('../services/qboService');

/**
 * ====================================================================================
 * ACCOUNTING FLOW EXPLANATION (CRITICAL FOR UNDERSTANDING THIS ENDPOINT):
 * ====================================================================================
 * 
 * Supplier Invoice → Bill → Bill Payment → Bank Transaction
 * 
 * 1. SUPPLIER INVOICE (from email):
 *    - This is what the supplier sends you via email
 *    - Represents money YOU OWE to the supplier
 *    - In QuickBooks: This becomes a "Bill" (NOT an Invoice)
 * 
 * 2. BILL (in QuickBooks):
 *    - Created from supplier invoice using this endpoint
 *    - Increases Accounts Payable (AP) - money you owe
 *    - Records the expense (debits expense account)
 *    - Status: UNPAID (Balance > 0)
 * 
 * 3. VENDOR (in QuickBooks):
 *    - The supplier/vendor must exist in QuickBooks before creating a Bill
 *    - This endpoint searches for vendor by account name, email, or phone
 *    - If vendor not found, returns error with instructions to create vendor
 * 
 * CORRECT QUICKBOOKS ENTITY MAPPING:
 * - Supplier Invoice → Bill (NOT Invoice)
 * - Invoice = Money customers owe YOU (Sales Invoice)
 * - Bill = Money YOU owe suppliers (Purchase Invoice)
 * 
 * ====================================================================================
 */

/**
 * Create a Bill in QuickBooks from parsed supplier invoice data
 * 
 * This endpoint:
 * 1. Extracts vendor details from invoice
 * 2. Searches for existing vendor in QuickBooks
 * 3. Checks if Bill already exists (duplicate detection)
 * 4. Creates new Bill if not found
 * 
 * Request Body: Same structure as /invoice/create
 * Response: Bill details with vendor information
 */
const createBillFromParsedData = async (req, res) => {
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
    const billData = {
      vendorName: vendor.DisplayName || vendor.CompanyName,
      docNumber: custom.invoice_number?.replace('#', '').trim(),
      txnDate: custom.date,
      dueDate: "",                      
      totalAmount: parseFloat(custom.gross_amount?.split(" ")[0]),
      privateNote: `Invoice parsed from system. Bank: ${custom.bank_name}, Acc No: ${custom.account_no}`,
      lineItems: [],
    };

    // Auto calculate due date = +30 days
    billData.dueDate = qboService.calculateDueDate(billData.txnDate, 30);

    // Extract line items using your parser
    billData.lineItems = qboService.parseLineItemsFromRawText(rawText);

    console.log("Step 4: Bill Data Prepared:", billData);

    // Step 5: Check if bill already exists - USING WORKING LOGIC
    console.log(`Step 5: Checking if bill already exists - DocNumber: "${billData.docNumber}"`);
    
    let existingBill = null;
    try {
      // Use the SAME query pattern that works in searchBillController.js
      const query = `SELECT * FROM Bill WHERE DocNumber = '${billData.docNumber}'`;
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
        
        if (existingBill) {
          console.log(`✓ Step 6: Bill already exists with ID: ${existingBill.Id}`);
          
          const balance = existingBill.Balance || 0;
          const isPaid = balance === 0;
          
          return res.status(409).json({
            message: "Bill already exists in QBO",
            status: isPaid ? "PAID" : "UNPAID",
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
        } else {
          console.log(`⚠ Step 6: Bill with DocNumber "${billData.docNumber}" exists but for different vendor`);
          // Continue to create bill since it's for different vendor
        }
      }
      
      console.log(`✓ Step 6: No duplicate bill found. Creating new bill...`);
      
    } catch (billCheckError) {
      console.error(`⚠ Step 6: Error checking for duplicate bill: ${billCheckError.message}`);
      console.log(`⚠ Continuing to create new bill despite check error...`);
      // Continue with bill creation even if check fails
    }

    // Step 7: Create new bill with vendor ID
    console.log(`Step 7: Creating new bill with vendor ID: ${vendor.Id}`);
    
    const result = await qboService.createBillInQBO(billData, vendor.Id);

    console.log("✓ Step 8: Bill created successfully");

    res.json({
      message: "Bill created successfully in QBO",
      status: "created",
      vendor: {
        id: vendor.Id,
        name: vendor.DisplayName || vendor.CompanyName,
        email: vendor.PrimaryEmailAddr?.Address || "",
        phone: vendor.PrimaryPhone?.FreeFormNumber || "",
        existed: true
      },
      bill: {
        id: result.Bill.Id,
        docNumber: result.Bill.DocNumber,
        txnDate: result.Bill.TxnDate,
        dueDate: result.Bill.DueDate,
        totalAmount: result.Bill.TotalAmt,
        privateNote: result.Bill.PrivateNote,
        balance: result.Bill.Balance || result.Bill.TotalAmt
      },
      lineItemsCount: billData.lineItems.length,
      sentBillData: {
        vendorName: billData.vendorName,
        docNumber: billData.docNumber,
        txnDate: billData.txnDate,
        totalAmount: billData.totalAmount
      }
    });

  } catch (error) {
    console.error("✗ Error creating bill:", error.response?.data || error);
    console.error("Full error:", error);
    
    res.status(500).json({
      error: error.response?.data || error.message,
      message: "Failed to create bill in QBO"
    });
  }
};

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

module.exports = { createBillFromParsedData };