# QuickBooks Online API Integration - Documentation

## Overview

This project provides a complete API integration with QuickBooks Online (QBO) to:
1. Connect to QuickBooks account
2. Create and record supplier invoices as **Bills** in QuickBooks
3. Match Bills with bank transactions (Revolut)
4. Create Bill Payments to reconcile Bills with bank transactions
5. Categorize bank transactions and Bills in QuickBooks

## ⚠️ IMPORTANT: Bills vs Invoices Terminology

**CRITICAL ACCOUNTING CONCEPT:**

In QuickBooks, there are two different types of "invoices":

1. **Invoice (Sales Invoice)**
   - Money that **customers owe YOU**
   - Used when you sell products/services
   - Increases Accounts Receivable (AR)
   - Example: You invoice a customer for services

2. **Bill (Purchase Invoice / Supplier Invoice)**
   - Money that **YOU owe suppliers**
   - Used when suppliers invoice you
   - Increases Accounts Payable (AP)
   - Example: Supplier sends you an invoice for office supplies

**For this project:**
- Supplier invoices (from email) → **Bills** in QuickBooks ✅
- Revolut transactions → **Bank Transactions** in QuickBooks
- Matching → **Bill Payment** (links Bill to Bank Transaction)

**Correct Accounting Flow:**
```
Supplier Invoice (email) 
    ↓
Bill (in QuickBooks) 
    ↓
Bill Payment (links Bill to Bank Transaction)
    ↓
Bank Transaction (Revolut payment)
```

**Why this matters:**
- Using the wrong entity (Invoice instead of Bill) will mess up your accounting
- Bills increase Accounts Payable (what you owe)
- Invoices increase Accounts Receivable (what customers owe you)
- They are completely different accounting concepts!

## Configuration

### Initial Setup (Required)
The project requires these environment variables in `.env` file:

```env
PORT=3000
QBO_ENV=sandbox  # or "production" for production
INTUIT_CLIENT_ID=your_client_id
INTUIT_CLIENT_SECRET=your_client_secret
```

**Note:** `INTUIT_REFRESH_TOKEN` and `QBO_REALM_ID` are obtained **after** OAuth authorization, not before.

### After OAuth Authorization
After completing OAuth flow, add these to your `.env`:

```env
INTUIT_REFRESH_TOKEN=your_refresh_token_from_oauth
QBO_REALM_ID=your_realm_id_from_oauth
```

## API Endpoints

### 1. Connection & Authentication

#### GET `/api/connect/authorize`
**Start OAuth Flow** - Redirects to Intuit authorization page.

**Required:** `INTUIT_CLIENT_ID` and `INTUIT_CLIENT_SECRET` in `.env`

**Usage:**
1. Visit: `http://localhost:3000/api/connect/authorize`
2. You'll be redirected to Intuit to sign in and authorize
3. After authorization, you'll be redirected to `/api/connect/callback`
4. The callback will return your `refresh_token` and `realmId`
5. Add these to your `.env` file

---

#### GET `/api/connect/callback`
**OAuth Callback** - Handles the redirect from Intuit after authorization.

This endpoint is called automatically by Intuit. It returns:

```json
{
  "status": "SUCCESS",
  "message": "QuickBooks connection established successfully!",
  "tokens": {
    "accessToken": "eyJraWQiOi...",
    "refreshToken": "L0115...",
    "realmId": "1234567890",
    "expiresIn": 3600
  },
  "instructions": {
    "step1": "Add these values to your .env file:",
    "envVars": {
      "INTUIT_REFRESH_TOKEN": "L0115...",
      "QBO_REALM_ID": "1234567890"
    }
  }
}
```

**Action Required:** Copy the `refreshToken` and `realmId` to your `.env` file.

---

#### GET `/api/connect`
**Connect to QuickBooks** - Validates connection and returns company information.

**If no refresh token exists:**
```json
{
  "status": "OAUTH_REQUIRED",
  "message": "OAuth authorization required to connect to QuickBooks",
  "authorizeUrl": "http://localhost:3000/api/connect/authorize",
  "instructions": [
    "1. Visit the authorizeUrl above to start OAuth flow",
    "2. Sign in to QuickBooks and authorize the app",
    "3. You'll be redirected back with tokens",
    "4. Add the refresh token and realm ID to your .env file",
    "5. Call this endpoint again to verify connection"
  ]
}
```

**If refresh token exists:**
- Validates all credentials
- Tests authentication by obtaining an access token
- Fetches company information to confirm connection
- Returns detailed connection status and company details

**Response (Success):**
```json
{
  "status": "SUCCESS",
  "message": "Successfully connected to QuickBooks",
  "connection": {
    "environment": "sandbox",
    "isSandbox": true,
    "realmId": "123456789",
    "baseUrl": "https://sandbox-quickbooks.api.intuit.com"
  },
  "company": {
    "companyName": "Your Company Name",
    "legalName": "Your Legal Name",
    "email": "company@example.com",
    "phone": "123-456-7890",
    "country": "US",
    "fiscalYearStartMonth": "January"
  },
  "authentication": {
    "status": "VALID",
    "tokenObtained": true
  },
  "timestamp": "2025-01-20T10:30:00.000Z"
}
```

**Response (Success - After OAuth):**
```json
{
  "status": "SUCCESS",
  "message": "Successfully connected to QuickBooks",
  "connection": {
    "environment": "sandbox",
    "isSandbox": true,
    "realmId": "123456789",
    "baseUrl": "https://sandbox-quickbooks.api.intuit.com"
  },
  "company": {
    "companyName": "Your Company Name",
    "legalName": "Your Legal Name",
    "email": "company@example.com",
    "phone": "123-456-7890",
    "country": "US",
    "fiscalYearStartMonth": "January"
  },
  "authentication": {
    "status": "VALID",
    "tokenObtained": true
  },
  "timestamp": "2025-01-20T10:30:00.000Z"
}
```

**Response (Failure - Authentication Error):**
```json
{
  "status": "FAILED",
  "error": "Authentication failed",
  "message": "OAuth Error: {...}",
  "troubleshooting": [
    "1. Verify your credentials in the .env file",
    "2. Check if your refresh token has expired",
    "3. Ensure you're using the correct credentials for sandbox/production",
    "4. Re-authorize your app in the Intuit Developer Portal if needed"
  ]
}
```

---

#### GET `/auth/token`
Get QuickBooks access token.

**Response:**
```json
{
  "access_token": "eyJraWQiOi..."
}
```

---

### 2. Invoice Management

#### POST `/invoice/create`
Create an invoice in QuickBooks from parsed invoice data.

**Request Body:**
```json
{
  "details": {
    "customFields": {
      "invoice_number": "INV-001",
      "date": "2025-01-15",
      "gross_amount": "1000.00 USD",
      "net_amount": "900.00 USD",
      "vat": "100.00",
      "supplier": "Supplier Name",
      "account_name": "Account Name",
      "account_no": "1234567890",
      "bank_name": "Bank Name",
      "service_or_product": "Service Description",
      "currency": "USD"
    },
    "rawText": "Invoice text content..."
  },
  "s3_file_path": "optional/path/to/pdf"
}
```

**Response:**
```json
{
  "message": "Invoice created successfully in QBO",
  "action": "CREATED",
  "qboInvoiceId": "123",
  "qboDocNumber": "INV-001",
  "details": {
    "invoiceNumber": "INV-001",
    "lineItems": 1,
    "subtotal": 1000,
    "tax": 100,
    "total": 1000,
    "currency": "USD",
    "date": "2025-01-15",
    "status": "CREATED"
  }
}
```

**Note:** This endpoint automatically checks if the invoice already exists before creating it.

---

#### POST `/search/find-invoice`
Search for an invoice in QuickBooks transactions.

**Request Body:** Same as `/invoice/create`

**Response:**
```json
{
  "message": "Invoice found in QBO",
  "status": "PAID",
  "invoice": {
    "id": "123",
    "docNumber": "INV-001",
    "txnDate": "2025-01-15",
    "totalAmount": 1000,
    "balance": 0,
    "status": "PAID"
  },
  "relatedPayments": [...]
}
```

---

### 3. Bill Management

#### POST `/bill/create`
Create a bill in QuickBooks from parsed invoice data.

**Request Body:** Same structure as `/invoice/create`

**Response:**
```json
{
  "message": "Bill created successfully in QBO",
  "status": "created",
  "vendor": {
    "id": "45",
    "name": "Vendor Name",
    "email": "vendor@example.com"
  },
  "bill": {
    "id": "123",
    "docNumber": "INV-001",
    "txnDate": "2025-01-15",
    "totalAmount": 1000,
    "balance": 1000
  }
}
```

**Note:** The vendor must exist in QuickBooks before creating a bill.

---

#### POST `/api/bill-payment/pay`
Create a bill payment in QuickBooks.

**Request Body:** Same structure as `/invoice/create`

**Response:**
```json
{
  "message": "Bill payment created successfully in QBO",
  "status": "PAID",
  "billPayment": {
    "id": "456",
    "txnDate": "2025-01-20",
    "totalAmount": 1000
  },
  "originalBill": {
    "id": "123",
    "docNumber": "INV-001",
    "balance": 0
  }
}
```

---

### 4. Match Bills with Bank Transactions

#### POST `/api/match`
Match a Bill (supplier invoice) with a Revolut (or other bank) transaction.

**⚠️ IMPORTANT:** This endpoint works with **Bills**, not Invoices. Supplier invoices are Bills in QuickBooks.

**Request Body:**
```json
{
  "invoiceData": {
    "details": {
      "customFields": {
        "invoice_number": "INV-001",
        "date": "2025-01-15",
        "gross_amount": "1000.00 USD",
        "net_amount": "900.00 USD",
        "supplier": "Supplier Name",
        "account_name": "Account Name"
      }
    }
  },
  "revolutTransaction": {
    "id": "txn_123",
    "amount": 1000.00,
    "date": "2025-01-15",
    "description": "Payment for invoice",
    "currency": "USD",
    "counterparty": "Supplier Name"
  }
}
```

**Response:**
```json
{
  "message": "Bill and bank transaction matched successfully",
  "matchStatus": "MATCHED",
  "bill": {
    "id": "123",
    "docNumber": "INV-001",
    "totalAmount": 1000,
    "status": "UNPAID",
    "vendor": "Supplier Name"
  },
  "bankTransaction": {
    "id": "789",
    "type": "Expense",
    "txnDate": "2025-01-15",
    "amount": 1000
  },
  "revolutTransaction": {
    "id": "txn_123",
    "amount": 1000.00,
    "date": "2025-01-15"
  },
  "billPayment": {
    "id": "456",
    "txnDate": "2025-01-15",
    "totalAmount": 1000,
    "status": "CREATED"
  },
  "matchConfidence": "HIGH"
}
```

**Note:** If `autoPay: true` is provided in the request, a Bill Payment will be automatically created to link the Bill to the Bank Transaction.

---

### 5. Categorize Transactions

#### POST `/api/categorize`
Categorize bank transactions and invoices in QuickBooks.

**Request Body:**
```json
{
  "transactions": [
    {
      "transactionType": "Expense",
      "transactionId": "123"
    },
    {
      "transactionType": "Invoice",
      "transactionId": "456"
    }
  ],
  "category": {
    "accountId": "67",
    "accountName": "Office Supplies"
  }
}
```

**Response:**
```json
{
  "message": "Categorized 2 transaction(s) successfully",
  "successCount": 2,
  "errorCount": 0,
  "results": [
    {
      "transactionId": "123",
      "transactionType": "Expense",
      "status": "SUCCESS",
      "category": {
        "accountId": "67",
        "accountName": "Office Supplies"
      }
    }
  ],
  "category": {
    "accountId": "67",
    "accountName": "Office Supplies",
    "accountType": "Expense"
  }
}
```

**Supported Transaction Types:**
- `Invoice`
- `Expense`
- `Deposit`
- `Check`
- `Purchase`
- `CreditCardCharge`

---

#### GET `/api/categorize/accounts`
Get all available accounts for categorization.

**Response:**
```json
{
  "message": "Accounts retrieved successfully",
  "totalAccounts": 50,
  "relevantAccounts": 25,
  "accounts": [
    {
      "id": "67",
      "name": "Office Supplies",
      "accountType": "Expense",
      "accountSubType": "SuppliesMaterials",
      "fullyQualifiedName": "Expenses:Office Supplies"
    }
  ]
}
```

---

### 6. Match and Categorize (Combined)

#### POST `/api/match-and-categorize`
Match a Bill (supplier invoice) with a bank transaction and categorize both in QuickBooks in a single operation.

**⚠️ IMPORTANT:** This endpoint works with **Bills**, not Invoices. Supplier invoices are Bills in QuickBooks.

**Request Body:**
```json
{
  "invoiceData": {
    "details": {
      "customFields": {
        "invoice_number": "INV-001",
        "date": "2025-01-15",
        "gross_amount": "1000.00 USD",
        "net_amount": "900.00 USD",
        "supplier": "Supplier Name",
        "account_name": "Account Name"
      }
    }
  },
  "revolutTransaction": {
    "id": "txn_123",
    "amount": 1000.00,
    "date": "2025-01-15",
    "description": "Payment for invoice",
    "currency": "USD",
    "counterparty": "Supplier Name"
  },
  "categories": {
    "bankTransaction": {
      "accountId": "67",
      "accountName": "Office Supplies"
    },
    "bill": {
      "accountId": "80",
      "accountName": "Office Expenses"
    }
  }
```

**Note:** Use `"bill"` key instead of `"invoice"` in categories. Supplier invoices are Bills in QuickBooks.
}
```

**Response:**
```json
{
  "message": "Bill and bank transaction matched and categorized",
  "matchStatus": "MATCHED_AND_CATEGORIZED",
  "bill": {
    "id": "123",
    "docNumber": "INV-001",
    "txnDate": "2025-01-15",
    "totalAmount": 1000,
    "balance": 0,
    "status": "PAID",
    "vendor": "Supplier Name"
  },
  "bankTransaction": {
    "id": "789",
    "type": "Expense",
    "txnDate": "2025-01-15",
    "amount": 1000,
    "account": "Checking Account"
  },
  "categorization": {
    "bankTransaction": {
      "status": "SUCCESS",
      "category": {
        "accountId": "67",
        "accountName": "Office Supplies",
        "accountType": "Expense"
      },
      "error": null
    },
    "bill": {
      "status": "SUCCESS",
      "category": {
        "accountId": "80",
        "accountName": "Office Expenses",
        "accountType": "Expense"
      },
      "error": null
    }
  },
  "matchConfidence": "HIGH",
  "note": "Supplier invoices are Bills in QuickBooks. Both transactions have been categorized."
}
```

**Notes:**
- This endpoint combines matching and categorization into a single operation
- Both the Bill and bank transaction must exist in QuickBooks
- The bank transaction category updates the expense account in the transaction line items
- The Bill category updates the expense account on the Bill's line items (AccountBasedExpenseLineDetail)
- Returns `207 Multi-Status` if one categorization succeeds but the other fails
- Returns `200` if both categorizations succeed
- **Use `"bill"` key in categories, not `"invoice"`** - supplier invoices are Bills in QuickBooks

---

### 7. Pay/Approve Button (Website Integration)

#### POST `/api/pay-approve`
**Pay/Approve Button Handler** - Called when user clicks "Pay" or "Approve" button on website.

This endpoint is designed for client website integration where:
1. User receives bill/invoice via email
2. User clicks "Pay" or "Approve" button on website
3. System checks for payment in Revolut Account (QuickBooks bank transactions)
4. Matches Bill with Bank Transaction and creates Bill Payment

**Request Body:**
```json
{
  "invoiceData": {
    "details": {
      "customFields": {
        "invoice_number": "INV-001",
        "date": "2025-01-15",
        "gross_amount": "1000.00 USD",
        "supplier": "Supplier Name",
        "account_name": "Account Name"
      }
    }
  },
  "autoCreateBill": true,  // Default: true - creates Bill if not found
  "autoCreateBillPayment": true,  // Default: true - creates Bill Payment if match found
  "categories": {  // Optional: Automatic categorization like Dext
    "bankTransaction": {
      "accountId": "67",  // Optional: provide accountId OR accountName (or both)
      "accountName": "Office Supplies"  // Optional: case-insensitive matching
    },
    "bill": {
      "accountId": "80",  // Optional: provide accountId OR accountName (or both)
      "accountName": "Office Expenses"  // Optional: case-insensitive matching
    }
  }
}
```

**Note:** The system automatically searches through all QuickBooks bank transactions (including Revolut account transactions) to find matching payments. You don't need to provide `revolutTransaction` in the request.

**Automatic Categorization (Like Dext):**
- If `categories` are provided, the system will automatically categorize:
  1. **Bank Transaction**: Updates the expense account on the transaction line items
  2. **Bill**: Updates the expense account on the Bill line items
- This works exactly like Dext's automatic categorization feature
- Categories are optional - if not provided, transactions will be matched and paid but not categorized
- **You can provide EITHER `accountId` OR `accountName` (or both)** - `accountName` matching is case-insensitive
- Use `GET /api/categorize/accounts` endpoint to get list of available expense accounts
- **Example with just accountName**: `{ "accountName": "Office Supplies" }` - no accountId needed!

**Response - Success (Payment Found & Paid):**
```json
{
  "status": "PAID_SUCCESS",
  "message": "Bill has been paid and reconciled successfully",
  "bill": {
    "id": "123",
    "docNumber": "INV-001",
    "balance": 0,
    "status": "PAID",
    "created": true  // true if bill was created in this request, false if it already existed
  },
  "bankTransaction": {
    "id": "789",
    "type": "Expense",
    "amount": 1000,
    "account": "Revolut Account"
  },
  "billPayment": {
    "id": "456",
    "txnDate": "2025-01-15",
    "totalAmount": 1000
  },
  "categorization": {  // Present if categories were provided
    "bankTransaction": {
      "status": "SUCCESS",
      "category": {
        "accountId": "67",
        "accountName": "Office Supplies",
        "accountType": "Expense"
      }
    },
    "bill": {
      "status": "SUCCESS",
      "category": {
        "accountId": "80",
        "accountName": "Office Expenses",
        "accountType": "Expense"
      }
    }
  },
  "workflow": {
    "billCreated": true,
    "paymentMatched": true,
    "billPaymentCreated": true,
    "categorizationPerformed": true
  },
  "uiMessage": "✓ Invoice paid successfully! Bill has been reconciled with Revolut payment."
}
```

**Response - Payment Not Found:**
```json
{
  "status": "PAYMENT_NOT_FOUND",
  "message": "No matching payment found in QuickBooks bank transactions",
  "explanation": {
    "whatThisMeans": "The system searched QuickBooks for a bank transaction matching your invoice, but couldn't find one. This usually means:",
    "reasons": [
      "The payment hasn't been imported from your bank to QuickBooks yet",
      "The payment amount doesn't match (tolerance: ±$1)",
      "The payment date is outside the search window (tolerance: ±7 days)",
      "The transaction exists but in a different account or format"
    ],
    "howItWorks": "Like Dext, this system automatically searches QuickBooks bank transactions (imported from bank feeds) to find matching payments. Once found, it can automatically categorize them."
  },
  "bill": {
    "id": "123",
    "docNumber": "INV-001",
    "balance": 1000,
    "status": "UNPAID"
  },
  "searchCriteria": {
    "amount": 1000,
    "date": "2025-01-15",
    "amountTolerance": "±$1",
    "dateTolerance": "±7 days",
    "searchedTransactionTypes": ["Deposit", "Check", "Expense", "Purchase", "CreditCardCharge"]
  },
  "uiMessage": "⚠ Payment not found in QuickBooks. The bank transaction may not have been imported yet.",
  "instructions": [
    "1. Verify the payment has been made from your Revolut/bank account",
    "2. Ensure bank feed is connected and transactions are being imported to QuickBooks",
    "3. Go to QuickBooks → Banking → Review transactions",
    "4. Wait a few minutes and try again if payment was just made (bank feeds sync periodically)",
    "5. Check that the payment amount matches the invoice amount (within $1)",
    "6. Check that the payment date is within 7 days of the invoice date",
    "7. Once the transaction appears in QuickBooks, this endpoint will automatically find and categorize it"
  ],
  "note": "Bank transaction categorization (like Dext) will work automatically once the transaction is found in QuickBooks. Just provide 'categories' in your request body."
}
```

**Response - Already Paid:**
```json
{
  "status": "ALREADY_PAID",
  "message": "This bill has already been paid",
  "bill": {
    "id": "123",
    "docNumber": "INV-001",
    "balance": 0,
    "status": "PAID"
  },
  "uiMessage": "✓ This invoice has already been paid and reconciled."
}
```

**Response - Vendor Not Found (when creating Bill):**
```json
{
  "status": "VENDOR_NOT_FOUND",
  "message": "Vendor not found in QuickBooks. Cannot create Bill without vendor.",
  "vendorDetails": {
    "accountName": "Supplier Name",
    "email": "supplier@example.com",
    "phone": "+1234567890",
    "suggestedDisplayName": "Supplier Name"
  },
  "instructions": [
    "1. Go to QuickBooks Online",
    "2. Navigate to Expenses → Vendors",
    "3. Click 'New vendor'",
    "4. Enter the vendor details above",
    "5. Save the vendor",
    "6. Try again"
  ],
  "uiMessage": "⚠ Vendor not found. Please create vendor in QuickBooks first."
}
```

**Status Codes:**
- `PAID_SUCCESS` - Payment found, Bill Payment created, bill paid
- `PAYMENT_NOT_FOUND` - No matching Revolut transaction found in QuickBooks
- `ALREADY_PAID` - Bill is already paid
- `VENDOR_NOT_FOUND` - Vendor doesn't exist (cannot create Bill)
- `BILL_CREATION_ERROR` - Error creating Bill in QuickBooks
- `ERROR` - Error occurred during processing

**Important Notes:**
- **Automatic Bill Creation**: If Bill is not found, it will be automatically created (vendor must exist first)
- **Vendor Required**: Vendor must exist in QuickBooks before Bill can be created
- **One-Click Payment**: This endpoint handles everything - Bill creation → Payment matching → Bill Payment creation
- **Automatic Categorization**: Like Dext, you can provide `categories` to automatically categorize both the bank transaction and Bill
- **Bank Transaction Search**: The system searches all QuickBooks bank transactions (Deposits, Checks, Expenses, Purchases, CreditCardCharges) imported from bank feeds
- **Payment Not Found**: This means the bank transaction hasn't been imported to QuickBooks yet, or doesn't match the search criteria (amount ±$1, date ±7 days)

**Website Integration Example:**
```javascript
// When user clicks "Pay" button
async function handlePayButton(invoiceData) {
  const response = await fetch('/api/pay-approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      invoiceData: invoiceData,
      autoCreateBillPayment: true
    })
  });
  
  const result = await response.json();
  
  // Display appropriate message based on status
  if (result.status === 'PAID_SUCCESS') {
    showSuccessMessage(result.uiMessage);
  } else if (result.status === 'PAYMENT_NOT_FOUND') {
    showWarningMessage(result.uiMessage);
    showInstructions(result.instructions);
  } else if (result.status === 'ALREADY_PAID') {
    showInfoMessage(result.uiMessage);
  } else {
    showErrorMessage(result.uiMessage || 'An error occurred');
  }
}
```

**Matching Logic:**
- Automatically searches all QuickBooks bank transactions
- Includes Revolut account transactions that have been imported to QuickBooks
- Searches transaction types: Expenses, Checks, Purchases, Deposits, Credit Card Charges
- Matches by amount (within $1 tolerance)
- Matches by date (within ±7 days)
- Prefers transactions from Revolut accounts (if identified by account name)
- No need to provide Revolut transaction details - system finds it automatically

---

### 8. Complete Workflow (All-in-One)

#### POST `/api/complete-workflow`
Complete workflow endpoint that handles the entire process from supplier invoice to reconciled payment in a single call.

This endpoint combines all steps:
1. Create or find Bill in QuickBooks
2. Match Bill with Revolut bank transaction
3. Create Bill Payment to link them (reconciliation)
4. Categorize both Bill and Bank Transaction

**Request Body:**
```json
{
  "invoiceData": {
    "details": {
      "customFields": {
        "invoice_number": "INV-001",
        "date": "2025-01-15",
        "gross_amount": "1000.00 USD",
        "net_amount": "900.00 USD",
        "supplier": "Supplier Name",
        "account_name": "Account Name"
      }
    }
  },
  "revolutTransaction": {
    "id": "txn_123",
    "amount": 1000.00,
    "date": "2025-01-15",
    "description": "Payment for invoice",
    "currency": "USD",
    "counterparty": "Supplier Name"
  },
  "categories": {
    "bill": {
      "accountId": "67",
      "accountName": "Office Supplies"
    },
    "bankTransaction": {
      "accountId": "67",
      "accountName": "Office Supplies"
    }
  },
  "autoCreateBill": true,
  "autoCreateBillPayment": true,
  "autoCategorize": false
}
```

**Response:**
```json
{
  "message": "Complete workflow executed",
  "status": "SUCCESS",
  "workflowSteps": [
    {
      "step": "CREATE_BILL",
      "status": "SUCCESS",
      "message": "Bill created successfully",
      "billId": "123"
    },
    {
      "step": "MATCH_BANK_TRANSACTION",
      "status": "SUCCESS",
      "message": "Bank transaction matched",
      "transactionId": "789",
      "transactionType": "Expense"
    },
    {
      "step": "CREATE_BILL_PAYMENT",
      "status": "SUCCESS",
      "message": "Bill Payment created successfully",
      "billPaymentId": "456"
    },
    {
      "step": "CATEGORIZE",
      "status": "SUCCESS",
      "results": {
        "bill": {
          "status": "SUCCESS",
          "category": {
            "accountId": "67",
            "accountName": "Office Supplies"
          }
        },
        "bankTransaction": {
          "status": "SUCCESS",
          "category": {
            "accountId": "67",
            "accountName": "Office Supplies"
          }
        }
      }
    }
  ],
  "bill": {
    "id": "123",
    "docNumber": "INV-001",
    "txnDate": "2025-01-15",
    "totalAmount": 1000,
    "balance": 0,
    "status": "PAID",
    "vendor": "Supplier Name",
    "created": true
  },
  "bankTransaction": {
    "id": "789",
    "type": "Expense",
    "txnDate": "2025-01-15",
    "amount": 1000,
    "matched": true
  },
  "billPayment": {
    "id": "456",
    "txnDate": "2025-01-15",
    "totalAmount": 1000,
    "created": true
  },
  "categorization": {
    "bill": {
      "status": "SUCCESS",
      "category": {
        "accountId": "67",
        "accountName": "Office Supplies"
      }
    },
    "bankTransaction": {
      "status": "SUCCESS",
      "category": {
        "accountId": "67",
        "accountName": "Office Supplies"
      }
    }
  },
  "notes": [
    "Supplier invoices are Bills in QuickBooks, not Invoices",
    "Bill Payment links the Bill to the Bank Transaction (reconciliation)",
    "Both transactions can be categorized for proper accounting"
  ]
}
```

**Parameters:**
- `autoCreateBill` (default: `true`) - Automatically create Bill if not found
- `autoCreateBillPayment` (default: `true`) - Automatically create Bill Payment when matched
- `autoCategorize` (default: `false`) - Automatically categorize if categories provided

**Use Cases:**
- Complete automation: Set all flags to `true` for full automation
- Manual review: Set `autoCreateBillPayment: false` to review matches before creating Bill Payment
- Step-by-step: Use individual endpoints for more control

---

## Error Handling

All endpoints return appropriate HTTP status codes:
- `200` - Success
- `201` - Created
- `207` - Multi-Status (partial success)
- `400` - Bad Request
- `404` - Not Found
- `409` - Conflict (e.g., invoice already exists)
- `500` - Internal Server Error

Error responses follow this format:
```json
{
  "error": "Error message",
  "details": "Detailed error information"
}
```

---

## Workflow Examples

### Complete Supplier Invoice Processing Workflow

**Option 1: Complete Workflow (Recommended)**
```bash
# Single endpoint handles everything:
POST /api/complete-workflow
```

**Option 2: Step-by-Step Workflow**

1. **Receive supplier invoice data from email**
2. **Extract invoice details** (your existing extraction system)
3. **Create Bill in QuickBooks:**
   ```bash
   POST /bill/create
   ```
   Note: Supplier invoices are **Bills**, not Invoices
4. **Match Bill with Revolut transaction:**
   ```bash
   POST /api/match
   ```
   Note: This finds the Bill and optionally creates Bill Payment
5. **Create Bill Payment (if not auto-created):**
   ```bash
   POST /api/bill-payment/pay
   ```
   This links the Bill to the Bank Transaction (reconciliation)
6. **Categorize both transactions:**
   ```bash
   POST /api/categorize
   ```
   Or use the combined endpoint:
   ```bash
   POST /api/match-and-categorize
   ```

### Bill Payment Workflow

1. **Create bill:**
   ```bash
   POST /bill/create
   ```
2. **When payment is made, create bill payment:**
   ```bash
   POST /api/bill-payment/pay
   ```

---

## Testing

Start the server:
```bash
npm run dev
```

The server will run on `http://localhost:3000` (or the port specified in `.env`).

Test the connection:
```bash
curl http://localhost:3000/auth/token
```

---

## Notes

- All dates should be in `YYYY-MM-DD` format
- Amounts can be provided with or without currency symbols
- The system automatically handles duplicate detection
- Vendor must exist in QuickBooks before creating bills
- Transaction matching uses fuzzy matching (within $1 and 7 days)

---

## Troubleshooting

### 400 Error (Invalid Request) - OAuth Authentication
This error typically occurs when starting the server and indicates an OAuth authentication issue.

**Common Causes:**
1. **Invalid or Expired Refresh Token**
   - Refresh tokens can expire or become invalid
   - Solution: Re-authorize your app in the Intuit Developer Portal and get a new refresh token

2. **Incorrect Client Credentials**
   - Client ID or Client Secret is wrong
   - Solution: Verify credentials in your Intuit Developer app settings

3. **Environment Mismatch**
   - Using production credentials with sandbox or vice versa
   - Solution: Ensure `QBO_ENV` matches your credentials (sandbox vs production)

4. **Missing Environment Variables**
   - One or more required variables are not set
   - Solution: Check your `.env` file has all required variables

**Steps to Fix:**
1. **Test Connection:**
   ```bash
   curl http://localhost:3000/api/connect
   ```
   This will show detailed error information

2. **Verify .env File:**
   ```env
   PORT=3000
   QBO_ENV=sandbox
   INTUIT_CLIENT_ID=your_actual_client_id
   INTUIT_CLIENT_SECRET=your_actual_client_secret
   INTUIT_REFRESH_TOKEN=your_actual_refresh_token
   QBO_REALM_ID=your_actual_realm_id
   ```

3. **Get New Refresh Token:**
   - Go to https://developer.intuit.com/app/developer/dashboard
   - Select your app
   - Go to "Keys & OAuth" section
   - Re-authorize and get a new refresh token

4. **Check Token Validity:**
   - Refresh tokens from sandbox expire after 100 days
   - Production refresh tokens can last longer but may still expire

### 401 Error (Unauthorized)
- Check that your `.env` file has correct credentials
- Verify that `INTUIT_CLIENT_ID`, `INTUIT_CLIENT_SECRET`, `INTUIT_REFRESH_TOKEN`, and `QBO_REALM_ID` are set correctly
- Ensure the refresh token is still valid
- Use `/api/connect` endpoint to get detailed error information

### Invoice Not Found
- Verify the invoice number, date, and amount match exactly
- Check that the invoice exists in your QuickBooks account

### Vendor Not Found
- Create the vendor in QuickBooks first
- Ensure vendor name, email, or phone matches

---

## Support

For issues or questions, refer to:
- QuickBooks API Documentation: https://developer.intuit.com/app/developer/qbo/docs
- Intuit Developer Portal: https://developer.intuit.com/

