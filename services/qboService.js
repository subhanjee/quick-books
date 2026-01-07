


    const { getAccessToken } = require('./authService');
    const { postRequest } = require('../utils/requestHelper');
    const config = require('../config/config');

    const QBO_BASE_URL = `${config.qbo.baseUrl}/v3/company/${config.qbo.realmId}`;

    const fetchUnpaidInvoices = async () => {
    const token = await getAccessToken();
    console.log("Using access token for QBO request:", token); // DEBUG

    if (!token) throw new Error("Access token is missing");

    const body = {
        "BatchItemRequest": [
        {
            "bId": "1",
            "query": "SELECT * FROM Invoice WHERE Balance != '0' ORDER BY TxnDate DESC"
        }
        ]
    };

    return postRequest(`${QBO_BASE_URL}/batch?minorversion=75`, body, {
        Authorization: `Bearer ${token}`, // already trimmed in authService
        'Content-Type': 'application/json',
        Accept: 'application/json',
    });
    };



    // Fetch paid invoices
    const fetchPaidInvoices = async () => {
    const token = await getAccessToken();
    console.log("Using access token for QBO request:", token);

    const body = {
        "BatchItemRequest": [
        {
            "bId": "1",
            "query": "SELECT * FROM Invoice WHERE Balance = '0' ORDER BY TxnDate DESC"
        }
        ]
    };

    return postRequest(`${QBO_BASE_URL}/batch?minorversion=75`, body, {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
    });
    };




    // Add this function to your existing qboService.js
const fetchAllInvoices = async () => {
  const token = await getAccessToken();
  console.log("Fetching ALL invoices (paid + unpaid)");

  const body = {
    "BatchItemRequest": [
      {
        "bId": "1",
        "query": "SELECT * FROM Invoice ORDER BY TxnDate DESC"
      }
    ]
  };

  return postRequest(`${QBO_BASE_URL}/batch?minorversion=75`, body, {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
};



// Fetch all transactions (invoices + payments + deposits + purchases + etc.)
const fetchAllTransactions = async () => {
  const token = await getAccessToken();
  console.log("Fetching ALL transactions from QBO");

  const body = {
    "BatchItemRequest": [
      // All invoices (paid + unpaid)
      {
        "bId": "invoices",
        "query": "SELECT * FROM Invoice ORDER BY TxnDate DESC"
      },
      // All payments
      {
        "bId": "payments",
        "query": "SELECT * FROM Payment ORDER BY TxnDate DESC"
      },
      // All deposits
      {
        "bId": "deposits",
        "query": "SELECT * FROM Deposit ORDER BY TxnDate DESC"
      },
      // All purchases
      {
        "bId": "purchases",
        "query": "SELECT * FROM Purchase ORDER BY TxnDate DESC"
      },
      // All checks
      {
        "bId": "checks",
        "query": "SELECT * FROM Check ORDER BY TxnDate DESC"
      },
      // All expenses
      {
        "bId": "expenses",
        "query": "SELECT * FROM Expense ORDER BY TxnDate DESC"
      },
      // All credit card charges
      {
        "bId": "creditcardcharges",
        "query": "SELECT * FROM CreditCardCharge ORDER BY TxnDate DESC"
      },
      // All transfers
      {
        "bId": "transfers",
        "query": "SELECT * FROM Transfer ORDER BY TxnDate DESC"
      }
    ]
  };

  return postRequest(`${QBO_BASE_URL}/batch?minorversion=75`, body, {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
};









// Create invoice in QBO - UPDATED to handle multiple line items
const createInvoiceInQBO = async (invoiceData) => {
  const token = await getAccessToken();
  console.log("Creating invoice in QBO with line items:", invoiceData.lineItems?.length || 0);

  // Build the QBO invoice object
  const qboInvoice = {
    Line: [],
    CustomerRef: {
      value: "1" // Default customer: Amy's Bird Sanctuary
    }
  };

  // Add line items
  if (invoiceData.lineItems && invoiceData.lineItems.length > 0) {
    invoiceData.lineItems.forEach((item, index) => {
      qboInvoice.Line.push({
        DetailType: "SalesItemLineDetail",
        Description: item.description,
        Amount: item.amount,
        SalesItemLineDetail: {
          ItemRef: {
            value: "1" // Default: Services item
          },
          Qty: item.quantity || 1,
          UnitPrice: item.unitPrice || item.amount
        }
      });
    });
  } else {
    // Fallback: Single line item with total amount
    qboInvoice.Line.push({
      DetailType: "SalesItemLineDetail",
      Description: invoiceData.serviceDescription || "Services",
      Amount: invoiceData.grossAmount,
      SalesItemLineDetail: {
        ItemRef: {
          value: "1"
        }
      }
    });
  }

  // Add optional fields if they exist
  if (invoiceData.invoiceNumber) {
    qboInvoice.DocNumber = invoiceData.invoiceNumber;
  }

  if (invoiceData.invoiceDate) {
    qboInvoice.TxnDate = invoiceData.invoiceDate;
  }

  if (invoiceData.currency) {
    qboInvoice.CurrencyRef = {
      value: invoiceData.currency
    };
  }

  if (invoiceData.customerMemo) {
    qboInvoice.CustomerMemo = {
      value: invoiceData.customerMemo
    };
  }

  if (invoiceData.privateNote) {
    qboInvoice.PrivateNote = invoiceData.privateNote;
  }

  console.log("Final QBO Invoice to create:", JSON.stringify(qboInvoice, null, 2));

  return postRequest(`${QBO_BASE_URL}/invoice?minorversion=65`, qboInvoice, {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
};


// Helper function to parse line items from raw text - IMPROVED VERSION
function parseLineItemsFromRawText(rawText) {
  try {
    if (!rawText) return [];
    
    const lineItems = [];
    const lines = rawText.split('\n');
    let inItemsSection = false;
    
    // First, try to find the total amount from the JSON customFields
    const totalMatch = rawText.match(/Total\s*[\$\£\€](\d+(?:\.\d{2})?)/i);
    const totalAmount = totalMatch ? parseFloat(totalMatch[1]) : null;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      
      // Start of items section (look for table headers)
      if (line.includes('Item & Description') || 
          line.includes('Description') || 
          line.includes('Unit Price') ||
          line.includes('Qty') ||
          line.includes('Amount') ||
          line.match(/Service\s+\d+\s+\$/) || // Match "Service 1 $100.00"
          line.match(/Product\s+\w+\s+\$/)) { // Match "Product A $50.00"
        inItemsSection = true;
        continue;
      }
      
      // End of items section
      if (inItemsSection && (line.includes('Sub-Total') || 
                             line.includes('Total') || 
                             line.includes('NOTES') ||
                             line.includes('TERMS') ||
                             line.includes('PAYMENT') ||
                             line.includes('PREPARED BY'))) {
        inItemsSection = false;
        break;
      }
      
      // Parse line items
      if (inItemsSection && line && line.length > 0) {
        // Look for dollar amounts in the line
        const dollarMatches = line.match(/\$(\d+(?:\.\d{2})?)/g);
        
        if (dollarMatches && dollarMatches.length > 0) {
          // Extract description (everything before first $)
          const firstDollarIndex = line.indexOf('$');
          let description = '';
          
          if (firstDollarIndex > 0) {
            description = line.substring(0, firstDollarIndex).trim();
          } else {
            // Try to extract words before numbers
            const words = line.split(/\s+/);
            for (const word of words) {
              if (!word.includes('$') && isNaN(parseFloat(word))) {
                description += word + ' ';
              }
            }
            description = description.trim();
          }
          
          // Get the last dollar amount as the line item amount
          const lastAmountStr = dollarMatches[dollarMatches.length - 1];
          const amount = parseFloat(lastAmountStr.replace('$', ''));
          
          if (description && amount > 0) {
            lineItems.push({
              description: description || `Item ${lineItems.length + 1}`,
              amount: amount,
              unitPrice: amount,
              quantity: 1
            });
          }
        }
      }
    }
    
    // If no line items parsed but we have a total amount, create one line item
    if (lineItems.length === 0 && totalAmount) {
      lineItems.push({
        description: "Invoice total",
        amount: totalAmount,
        unitPrice: totalAmount,
        quantity: 1
      });
    }
    
    console.log(`Parsed ${lineItems.length} line items from raw text`);
    return lineItems;
    
  } catch (error) {
    console.error("Error parsing line items from raw text:", error.message);
    return [];
  }
}

// Helper function to calculate due date
function calculateDueDate(invoiceDate, days = 30) {
  try {
    const date = new Date(invoiceDate);
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  } catch (error) {
    // If date parsing fails, use today + days
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  }
}



// Add to C:\Users\anil\Desktop\Anil\CustomCode\qbo-node-app\services\qboService.js

// Create payment in QBO - EXACT format from your Postman example
const createPaymentInQBO = async (paymentData) => {
  const token = await getAccessToken();
  console.log("Creating payment in QBO with format from Postman example");

  // EXACT format from your working Postman request
  const qboPayment = {
    CustomerRef: {
      value: paymentData.customerId || "1" // Amy's Bird Sanctuary
    },
    TotalAmt: paymentData.amount,
    Line: [
      {
        Amount: paymentData.amount,
        LinkedTxn: [
          {
            TxnId: paymentData.invoiceId,
            TxnType: "Invoice"
          }
        ]
      }
    ]
  };

  console.log("QBO Payment to create:", JSON.stringify(qboPayment, null, 2));

  return postRequest(`${QBO_BASE_URL}/payment?minorversion=65`, qboPayment, {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
};










// Generic Query function for QBO (SELECT queries)
const queryQBO = async (query) => {
  const token = await getAccessToken();

  if (!token) throw new Error("Access token missing");

  const encodedQuery = encodeURIComponent(query);

  return postRequest(
    `${QBO_BASE_URL}/query?query=${encodedQuery}&minorversion=75`,
    {},
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
  );
};





// Add to C:\Users\anil\Desktop\Anil\nncode\services\qboService.js

// Find vendor by account name, email, and phone (exact match)
const findVendorByDetails = async (accountName, email, phone) => {
  try {
    const token = await getAccessToken();
    
    if (!accountName) {
      console.error("Account name is required");
      return null;
    }
    
    // First, fetch all vendors
    const query = "SELECT * FROM Vendor MAXRESULTS 1000";
    const encodedQuery = encodeURIComponent(query);
    
    console.log(`Fetching all vendors to search for: ${accountName}`);
    
    const response = await postRequest(
      `${QBO_BASE_URL}/query?query=${encodedQuery}&minorversion=75`,
      {},
      {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }
    );
    
    if (response.QueryResponse && response.QueryResponse.Vendor) {
      const vendors = response.QueryResponse.Vendor;
      
      // Clean the search name
      const searchName = accountName.toUpperCase().trim();
      const searchNameNormalized = searchName.replace(/[^A-Z0-9]/g, ''); // Remove special chars for comparison
      
      console.log(`Searching for vendor: "${accountName}" (normalized: "${searchNameNormalized}")`);
      
      // Score vendors by match quality (higher score = better match)
      const scoredVendors = [];
      
      for (const vendor of vendors) {
        const vendorCompanyName = vendor.CompanyName || "";
        const vendorDisplayName = vendor.DisplayName || "";
        const vendorEmail = vendor.PrimaryEmailAddr?.Address || "";
        const vendorPhone = vendor.PrimaryPhone?.FreeFormNumber || "";
        
        // Clean vendor names for comparison
        const vendorName1 = vendorCompanyName.toUpperCase().trim();
        const vendorName2 = vendorDisplayName.toUpperCase().trim();
        const vendorName1Normalized = vendorName1.replace(/[^A-Z0-9]/g, '');
        const vendorName2Normalized = vendorName2.replace(/[^A-Z0-9]/g, '');
        
        let score = 0;
        let matchType = 'none';
        
        // Exact match (highest priority) - 100 points
        if (vendorName1 === searchName || vendorName2 === searchName) {
          score = 100;
          matchType = 'exact';
        }
        // Normalized exact match (remove special chars) - 90 points
        else if (vendorName1Normalized === searchNameNormalized || vendorName2Normalized === searchNameNormalized) {
          score = 90;
          matchType = 'normalized_exact';
        }
        // Starts with match - 70 points
        else if (vendorName1.startsWith(searchName) || vendorName2.startsWith(searchName) ||
                 searchName.startsWith(vendorName1) || searchName.startsWith(vendorName2)) {
          score = 70;
          matchType = 'starts_with';
        }
        // Contains match (only if search term is substantial, > 5 chars) - 50 points
        else if (searchName.length > 5 && (vendorName1.includes(searchName) || vendorName2.includes(searchName))) {
          score = 50;
          matchType = 'contains';
        }
        // Reverse contains (only if vendor name is substantial) - 30 points
        else if (vendorName1.length > 5 && (searchName.includes(vendorName1) || searchName.includes(vendorName2))) {
          score = 30;
          matchType = 'reverse_contains';
        }
        
        // Bonus points for email match (+20)
        const emailMatches = email && vendorEmail ? 
                           vendorEmail.toLowerCase().includes(email.toLowerCase()) : false;
        if (emailMatches) {
          score += 20;
        }
        
        // Bonus points for phone match (+20)
        const cleanPhone1 = phone ? phone.replace(/\D/g, '') : '';
        const cleanPhone2 = vendorPhone ? vendorPhone.replace(/\D/g, '') : '';
        const phoneMatches = cleanPhone1 && cleanPhone2 && cleanPhone1.length >= 7 ? 
                           (cleanPhone2.includes(cleanPhone1) || cleanPhone1.includes(cleanPhone2)) : false;
        if (phoneMatches) {
          score += 20;
        }
        
        // Only consider vendors with a name match (score >= 30)
        if (score >= 30) {
          scoredVendors.push({
            vendor: vendor,
            score: score,
            matchType: matchType,
            vendorName: vendorDisplayName || vendorCompanyName
          });
          
          console.log(`  Potential match: "${vendorDisplayName || vendorCompanyName}" (score: ${score}, type: ${matchType})`);
        }
      }
      
      // Sort by score (highest first) and return the best match
      if (scoredVendors.length > 0) {
        scoredVendors.sort((a, b) => b.score - a.score);
        const bestMatch = scoredVendors[0];
        
        console.log(`✓ Best vendor match: "${bestMatch.vendorName}" (score: ${bestMatch.score}, type: ${bestMatch.matchType})`);
        return bestMatch.vendor;
      }
    }
    
    console.log(`Vendor not found for account: ${accountName}`);
    return null;
    
  } catch (error) {
    console.error("Error finding vendor:", error.response?.data || error.message);
    return null;
  }
};

// Check if bill exists by DocNumber and Vendor ID


// Check if bill exists by DocNumber and Vendor ID - FIXED VERSION
// const findBillByDocNumberAndVendor = async (docNumber, vendorId, txnDate) => {
//   try {
//     const token = await getAccessToken();
    
//     if (!docNumber || !vendorId) {
//       console.error("Missing docNumber or vendorId");
//       return null;
//     }
    
//     // Clean inputs for query
//     const cleanDocNumber = docNumber.toString().replace(/'/g, "''");
    
//     // Build query - CORRECT SYNTAX for VendorRef
//     let query;
    
//     if (txnDate) {
//       // Query with DocNumber, VendorRef, AND TxnDate
//       query = `SELECT * FROM Bill WHERE DocNumber = '${cleanDocNumber}' AND VendorRef.value = '${vendorId}' AND TxnDate = '${txnDate}' MAXRESULTS 1`;
//     } else {
//       // Query with DocNumber and VendorRef only
//       query = `SELECT * FROM Bill WHERE DocNumber = '${cleanDocNumber}' AND VendorRef.value = '${vendorId}' MAXRESULTS 1`;
//     }
    
//     const encodedQuery = encodeURIComponent(query);
    
//     console.log(`Querying bill: ${query}`);
    
//     const response = await postRequest(
//       `${QBO_BASE_URL}/query?query=${encodedQuery}&minorversion=75`,
//       {},
//       {
//         Authorization: `Bearer ${token}`,
//         'Content-Type': 'application/json',
//         Accept: 'application/json',
//       }
//     );
    
//     if (response.QueryResponse && response.QueryResponse.Bill && response.QueryResponse.Bill.length > 0) {
//       const bill = response.QueryResponse.Bill[0];
//       console.log(`Bill found: ID=${bill.Id}, DocNumber=${bill.DocNumber}`);
//       return bill;
//     }
    
//     console.log(`Bill "${cleanDocNumber}" for vendor "${vendorId}" not found`);
//     return null;
    
//   } catch (error) {
//     console.error("Error finding bill:", error.response?.data || error.message);
//     return null;
//   }
// };

// Check if bill exists by DocNumber and Vendor ID - SIMPLER VERSION using queryQBO
const findBillByDocNumberAndVendor = async (docNumber, vendorId, txnDate) => {
  try {
    // Clean inputs
    const cleanDocNumber = docNumber.toString().replace(/'/g, "''");
    
    // Build query - MAXRESULTS BEFORE WHERE
    let query;
    if (txnDate) {
      query = `SELECT * FROM Bill MAXRESULTS 1 WHERE DocNumber = '${cleanDocNumber}' AND VendorRef = '${vendorId}' AND TxnDate = '${txnDate}'`;
    } else {
      query = `SELECT * FROM Bill MAXRESULTS 1 WHERE DocNumber = '${cleanDocNumber}' AND VendorRef = '${vendorId}'`;
    }
    
    console.log(`Querying bill: ${query}`);
    
    // Use your existing queryQBO function
    const response = await queryQBO(query);
    
    if (response.QueryResponse && response.QueryResponse.Bill && response.QueryResponse.Bill.length > 0) {
      const bill = response.QueryResponse.Bill[0];
      console.log(`✓ Bill found: ID=${bill.Id}, DocNumber=${bill.DocNumber}`);
      return bill;
    }
    
    console.log(`✗ Bill "${cleanDocNumber}" for vendor "${vendorId}" not found`);
    return null;
    
  } catch (error) {
    console.error("Error finding bill:", error.message);
    console.error("Full error:", error);
    return null;
  }
};


// Update createBillInQBO to accept vendorId parameter
const createBillInQBO = async (billData, vendorId) => {
  const token = await getAccessToken();

  console.log("Creating Bill in QBO with vendorId:", vendorId);
  console.log("Bill data:", billData);

  // Build QBO bill object
  const qboBill = {
    VendorRef: {
      value: vendorId.toString(),  // Use the found vendor ID
      name: billData.vendorName
    },
    Line: [],
    DocNumber: billData.docNumber,
    TxnDate: billData.txnDate,
    DueDate: billData.dueDate,
    TotalAmt: billData.totalAmount,
    PrivateNote: billData.privateNote
  };

  // Add line items
  if (billData.lineItems && billData.lineItems.length > 0) {
    billData.lineItems.forEach((item, index) => {
      qboBill.Line.push({
        DetailType: "AccountBasedExpenseLineDetail",
        Description: item.description || `Line item ${index + 1}`,
        Amount: item.amount,
        AccountBasedExpenseLineDetail: {
          AccountRef: {
            value: "35",       // Checking account ID
            name: "Checking"
          }
        }
      });
    });
  } else {
    // fallback single line item
    qboBill.Line.push({
      DetailType: "AccountBasedExpenseLineDetail",
      Description: "Invoice items",
      Amount: billData.totalAmount,
      AccountBasedExpenseLineDetail: {
        AccountRef: {
          value: "35",
          name: "Checking"
        }
      }
    });
  }

  console.log("QBO Bill JSON to create:", JSON.stringify(qboBill, null, 2));

  return postRequest(`${QBO_BASE_URL}/bill?minorversion=65`, qboBill, {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  });
};

// Create Expense transaction in QBO
const createExpenseInQBO = async (expenseData, vendorId) => {
  const token = await getAccessToken();

  console.log("Creating Expense transaction in QBO with vendorId:", vendorId);
  console.log("Expense data:", expenseData);

  // Build QBO expense object
  const qboExpense = {
    VendorRef: {
      value: vendorId.toString(),
      name: expenseData.vendorName
    },
    AccountRef: {
      value: expenseData.accountId || "35",  // Default: Checking account
      name: expenseData.accountName || "Checking"
    },
    PaymentType: expenseData.paymentType || "Cash",
    TxnDate: expenseData.txnDate || new Date().toISOString().split('T')[0],
    Line: []
  };

  // Add line items
  if (expenseData.lineItems && expenseData.lineItems.length > 0) {
    expenseData.lineItems.forEach((item, index) => {
      qboExpense.Line.push({
        DetailType: "AccountBasedExpenseLineDetail",
        Description: item.description || `Line item ${index + 1}`,
        Amount: item.amount,
        AccountBasedExpenseLineDetail: {
          AccountRef: {
            value: item.accountId || expenseData.accountId || "35",
            name: item.accountName || expenseData.accountName || "Checking"
          }
        }
      });
    });
  } else {
    // Fallback single line item
    qboExpense.Line.push({
      DetailType: "AccountBasedExpenseLineDetail",
      Description: expenseData.description || "Expense transaction",
      Amount: expenseData.totalAmount,
      AccountBasedExpenseLineDetail: {
        AccountRef: {
          value: expenseData.accountId || "35",
          name: expenseData.accountName || "Checking"
        }
      }
    });
  }

  // Add optional fields
  if (expenseData.privateNote) {
    qboExpense.PrivateNote = expenseData.privateNote;
  }

  if (expenseData.docNumber) {
    qboExpense.DocNumber = expenseData.docNumber;
  }

  console.log("QBO Expense JSON to create:", JSON.stringify(qboExpense, null, 2));

  return postRequest(`${QBO_BASE_URL}/expense?minorversion=65`, qboExpense, {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  });
};

// Fetch bank transactions (Deposits, Checks, Expenses, etc.) for matching
const fetchBankTransactions = async (startDate = null, endDate = null) => {
  const token = await getAccessToken();
  console.log("Fetching bank transactions from QBO");

  let dateFilter = "";
  if (startDate && endDate) {
    dateFilter = ` WHERE TxnDate >= '${startDate}' AND TxnDate <= '${endDate}'`;
  } else if (startDate) {
    dateFilter = ` WHERE TxnDate >= '${startDate}'`;
  } else if (endDate) {
    dateFilter = ` WHERE TxnDate <= '${endDate}'`;
  }

  const body = {
    "BatchItemRequest": [
      {
        "bId": "deposits",
        "query": `SELECT * FROM Deposit${dateFilter} ORDER BY TxnDate DESC`
      },
      {
        "bId": "checks",
        "query": `SELECT * FROM Check${dateFilter} ORDER BY TxnDate DESC`
      },
      {
        "bId": "expenses",
        "query": `SELECT * FROM Expense${dateFilter} ORDER BY TxnDate DESC`
      },
      {
        "bId": "purchases",
        "query": `SELECT * FROM Purchase${dateFilter} ORDER BY TxnDate DESC`
      },
      {
        "bId": "creditcardcharges",
        "query": `SELECT * FROM CreditCardCharge${dateFilter} ORDER BY TxnDate DESC`
      }
    ]
  };

  return postRequest(`${QBO_BASE_URL}/batch?minorversion=75`, body, {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
};

// Update transaction category in QBO
const updateTransactionCategory = async (transactionType, transactionId, accountId, accountName) => {
  const token = await getAccessToken();
  const { getRequest } = require('../utils/requestHelper');
  
  console.log(`Updating ${transactionType} ${transactionId} category to ${accountName}`);

  // First, fetch the transaction to get its current state (using GET request)
  const fetchResponse = await getRequest(
    `${QBO_BASE_URL}/${transactionType.toLowerCase()}/${transactionId}?minorversion=75`,
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
  );

  if (!fetchResponse || !fetchResponse[transactionType]) {
    throw new Error(`Transaction ${transactionId} not found`);
  }

  const transaction = fetchResponse[transactionType];

  // Update the account reference in line items
  if (transaction.Line && Array.isArray(transaction.Line)) {
    transaction.Line.forEach(line => {
      if (line.DetailType === "AccountBasedExpenseLineDetail" && line.AccountBasedExpenseLineDetail) {
        line.AccountBasedExpenseLineDetail.AccountRef = {
          value: accountId.toString(),
          name: accountName
        };
      } else if (line.DetailType === "DepositLineDetail" && line.DepositLineDetail) {
        line.DepositLineDetail.AccountRef = {
          value: accountId.toString(),
          name: accountName
        };
      } else if (line.DetailType === "ItemBasedExpenseLineDetail" && line.ItemBasedExpenseLineDetail) {
        // For item-based expenses, update the item's account
        if (line.ItemBasedExpenseLineDetail.ItemRef) {
          // Note: Item account changes require updating the item itself, not the transaction
          // This is a simplified approach - may need item update logic
        }
      }
    });
  }

  // Update the transaction (POST for update)
  return postRequest(
    `${QBO_BASE_URL}/${transactionType.toLowerCase()}?minorversion=75`,
    transaction,
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
  );
};

// Get all accounts for categorization
const fetchAccounts = async () => {
  const token = await getAccessToken();
  console.log("Fetching all accounts from QBO");

  const query = "SELECT * FROM Account MAXRESULTS 1000";
  const encodedQuery = encodeURIComponent(query);

  return postRequest(
    `${QBO_BASE_URL}/query?query=${encodedQuery}&minorversion=75`,
    {},
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
  );
};

// Update invoice category in QBO
// For invoices, we can categorize by updating the Class reference in line items
// or by updating the Item's income account (if we have access to the item)
const updateInvoiceCategory = async (invoiceId, accountId, accountName) => {
  const token = await getAccessToken();
  const { getRequest } = require('../utils/requestHelper');
  
  console.log(`Updating invoice ${invoiceId} category to ${accountName}`);

  // First, fetch the invoice to get its current state
  const fetchResponse = await getRequest(
    `${QBO_BASE_URL}/invoice/${invoiceId}?minorversion=75`,
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
  );

  if (!fetchResponse || !fetchResponse.Invoice) {
    throw new Error(`Invoice ${invoiceId} not found`);
  }

  const invoice = fetchResponse.Invoice;

  // For invoices, categorization is typically done through:
  // 1. Adding a Class to line items (if Classes are enabled)
  // 2. Updating the Item's income account (affects all invoices using that item)
  // 3. Adding a Department (if Departments are enabled)
  
  // Since updating the Item affects all invoices, we'll try to add a Class reference
  // If Classes aren't available, we'll update the line items to reference the account directly
  // Note: QuickBooks invoices use SalesItemLineDetail which references Items
  // The Item itself has an IncomeAccount, so we may need to update the Item
  
  // For now, we'll try to add the account reference to line items if possible
  // or update the Item's income account
  
  // Check if we can update line items with account reference
  // In QuickBooks, invoice line items with SalesItemLineDetail typically use the Item's income account
  // We can try to add a Class or Department reference for categorization
  
  // Update line items to include Class reference if available
  // Note: This requires Classes to be enabled in QuickBooks
  if (invoice.Line && Array.isArray(invoice.Line)) {
    invoice.Line.forEach(line => {
      if (line.DetailType === "SalesItemLineDetail" && line.SalesItemLineDetail) {
        // Try to add Class reference for categorization
        // If Class is not available, we'll need to update the Item's income account
        // For now, we'll add a note or try to update via Item
        
        // Note: QuickBooks API doesn't allow direct account changes on SalesItemLineDetail
        // The account comes from the Item's IncomeAccount
        // So we'll need to fetch and update the Item instead
        
        // However, we can add a Class reference for tracking purposes
        // Classes are optional and may not be enabled in all QuickBooks accounts
      }
    });
  }

  // Since direct account updates on invoice line items aren't supported for SalesItemLineDetail,
  // we'll update the invoice with a Class reference or add a memo
  // The most practical approach is to update the Item's income account
  
  // For this implementation, we'll try to update the invoice with a Class
  // If that fails, we'll update the Item's income account
  
  // Try to get the Item from the first line item
  let itemId = null;
  if (invoice.Line && invoice.Line.length > 0) {
    const firstLine = invoice.Line[0];
    if (firstLine.SalesItemLineDetail && firstLine.SalesItemLineDetail.ItemRef) {
      itemId = firstLine.SalesItemLineDetail.ItemRef.value;
    }
  }

  // If we have an item, try to update its income account
  if (itemId) {
    try {
      // Fetch the item
      const itemResponse = await getRequest(
        `${QBO_BASE_URL}/item/${itemId}?minorversion=75`,
        {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        }
      );

      if (itemResponse && itemResponse.Item) {
        const item = itemResponse.Item;
        
        // Update the item's income account
        if (item.IncomeAccountRef) {
          item.IncomeAccountRef.value = accountId.toString();
          item.IncomeAccountRef.name = accountName;
        } else {
          // Add income account reference if it doesn't exist
          item.IncomeAccountRef = {
            value: accountId.toString(),
            name: accountName
          };
        }

        // Update the item
        await postRequest(
          `${QBO_BASE_URL}/item?minorversion=75`,
          item,
          {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          }
        );

        console.log(`Updated Item ${itemId} income account to ${accountName}`);
      }
    } catch (itemError) {
      console.warn(`Could not update Item income account: ${itemError.message}`);
      // Continue with invoice update even if item update fails
    }
  }

  // Update the invoice with a memo or class reference
  // Add a private note about the categorization
  if (!invoice.PrivateNote) {
    invoice.PrivateNote = `Categorized to: ${accountName}`;
  } else {
    invoice.PrivateNote += ` | Categorized to: ${accountName}`;
  }

  // Update the invoice (POST for update)
  return postRequest(
    `${QBO_BASE_URL}/invoice?minorversion=75`,
    invoice,
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
  );
};

// Get company information to validate connection
const getCompanyInfo = async () => {
  const token = await getAccessToken();
  const { getRequest } = require('../utils/requestHelper');
  
  console.log("Fetching company information from QBO");

  try {
    // QuickBooks API endpoint format: /v3/company/{realmId}/companyinfo/{realmId}
    // This is the correct endpoint per QuickBooks API v3 documentation
    const url = `${config.qbo.baseUrl}/v3/company/${config.qbo.realmId}/companyinfo/${config.qbo.realmId}?minorversion=75`;
    
    console.log(`Requesting company info from: ${url.replace(config.qbo.realmId, '***')}`);
    
    const companyInfo = await getRequest(
      url,
      {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }
    );

    // Validate response structure
    if (!companyInfo || !companyInfo.CompanyInfo) {
      throw new Error("Invalid response format from QuickBooks API");
    }

    return companyInfo;
  } catch (error) {
    // Enhanced error logging for QuickBooks API
    if (error.response) {
      const status = error.response.status;
      const data = error.response.data;
      
      console.error("QBO API Error Status:", status);
      console.error("QBO API Error Data:", JSON.stringify(data, null, 2));
      
      // Check for common QBO errors
      if (status === 401) {
        throw new Error("Unauthorized: Invalid access token or token expired. Please refresh your token.");
      } else if (status === 404) {
        throw new Error(`Company not found. Verify that realmId "${config.qbo.realmId}" is correct for your QuickBooks company.`);
      } else if (status === 400) {
        const errorMsg = data?.Fault?.Error?.[0]?.Message || JSON.stringify(data);
        throw new Error(`Bad Request: ${errorMsg}`);
      } else if (status === 403) {
        throw new Error("Forbidden: Your app may not have permission to access this company, or the company may not be accessible.");
      }
    }
    
    // Re-throw with original message if it's already a formatted error
    if (error.message && error.message.includes("Unauthorized") || 
        error.message.includes("Company not found") || 
        error.message.includes("Bad Request")) {
      throw error;
    }
    
    console.error("Error fetching company info:", error.message);
    throw new Error(`Failed to fetch company information: ${error.message}`);
  }
};


    module.exports = { 
      fetchUnpaidInvoices, 
      fetchPaidInvoices, 
      fetchAllInvoices, 
      fetchAllTransactions, 
      createInvoiceInQBO, 
      calculateDueDate, 
      parseLineItemsFromRawText, 
      createPaymentInQBO, 
      createBillInQBO,
      createExpenseInQBO, 
      queryQBO, 
      findBillByDocNumberAndVendor, 
      findVendorByDetails,
      fetchBankTransactions,
      updateTransactionCategory,
      updateInvoiceCategory,
      fetchAccounts,
      getCompanyInfo
    };