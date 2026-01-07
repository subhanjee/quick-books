# Bank Transaction Categorization - How It Works (Like Dext)

## Overview

This document explains how bank transaction categorization works in QuickBooks and how it's been implemented in your codebase, similar to how Dext automatically categorizes transactions.

## What is "Payment Not Found"?

When you hit `/api/pay-approve` and get `"PAYMENT_NOT_FOUND"`, it means:

1. **The bank transaction hasn't been imported to QuickBooks yet**
   - Bank feeds sync periodically (usually every few hours)
   - The transaction needs to be imported from your bank (Revolut) to QuickBooks first
   - Go to QuickBooks → Banking → Review transactions to see imported transactions

2. **The transaction doesn't match the search criteria**
   - Amount tolerance: ±$1 (e.g., invoice is $150, payment must be between $149-$151)
   - Date tolerance: ±7 days (e.g., invoice date is 2025-11-11, payment date must be between 2025-11-04 and 2025-11-18)

3. **The transaction exists but in a different format**
   - The system searches: Deposits, Checks, Expenses, Purchases, CreditCardCharges
   - If your transaction is in a different type, it won't be found

## How Bank Transaction Categorization Works (Like Dext)

### In QuickBooks:
1. **Bank Feeds Import**: Transactions are automatically imported from your bank (Revolut) to QuickBooks
2. **Uncategorized Transactions**: These appear in QuickBooks Banking → Review transactions
3. **Categorization**: Each transaction needs to be assigned to an expense account (category)
   - Example: "Office Supplies", "Office Expenses", "Travel", etc.

### In Your Code (Now Updated):
The `/api/pay-approve` endpoint now supports automatic categorization:

```json
{
  "invoiceData": { ... },
  "autoCreateBill": true,
  "autoCreateBillPayment": true,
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
}
```

**What happens:**
1. System finds or creates the Bill
2. System searches for matching bank transaction in QuickBooks
3. If found, creates Bill Payment
4. **NEW**: If `categories` are provided, automatically categorizes:
   - The bank transaction (updates expense account on transaction line items)
   - The Bill (updates expense account on Bill line items)

## How It Works Technically

### 1. Bank Transaction Search
The system searches through all QuickBooks bank transactions:
- **Deposits**: Money coming into your account
- **Checks**: Payments made by check
- **Expenses**: Direct expense transactions
- **Purchases**: Purchase transactions
- **CreditCardCharges**: Credit card transactions

### 2. Matching Logic
Matches transactions based on:
- **Amount**: Within ±$1 tolerance
- **Date**: Within ±7 days tolerance
- **Account**: Prioritizes Revolut accounts
- **Payee/Supplier**: Matches supplier name if available

### 3. Categorization
When a match is found and categories are provided:
- **Bank Transaction**: Updates the `AccountRef` in transaction line items to the specified expense account
- **Bill**: Updates the `AccountRef` in Bill line items to the specified expense account

This is exactly how Dext works - it automatically categorizes transactions based on rules and matching.

## Example Request with Categorization

```json
{
  "invoiceData": {
    "details": {
      "customFields": {
        "invoice_number": " ",
        "date": "2025-11-11",
        "gross_amount": "150",
        "supplier": "Lara's Lamination",
        "account_name": "LARA'S LAMINATION"
      }
    }
  },
  "autoCreateBill": true,
  "autoCreateBillPayment": true,
  "categories": {
    "bankTransaction": {
      "accountName": "Office Supplies"  // ✅ Just accountName works! No accountId needed
    },
    "bill": {
      "accountName": "Office Expenses"  // ✅ Just accountName works! No accountId needed
    }
  }
}
```

**Or with accountId:**
```json
{
  "categories": {
    "bankTransaction": {
      "accountId": "67"  // ✅ Just accountId also works!
    },
    "bill": {
      "accountId": "80"
    }
  }
}
```

**Or with both (most reliable):**
```json
{
  "categories": {
    "bankTransaction": {
      "accountId": "67",
      "accountName": "Office Supplies"
    }
  }
}
```

## Getting Available Categories

To get the list of available expense accounts (categories) in QuickBooks:

**Endpoint**: `GET /api/categorize/accounts`

**Response:**
```json
{
  "message": "Accounts retrieved successfully",
  "accounts": [
    {
      "id": "67",
      "name": "Office Supplies",
      "accountType": "Expense"
    },
    {
      "id": "80",
      "name": "Office Expenses",
      "accountType": "Expense"
    }
  ]
}
```

**You can use EITHER:**
- ✅ Just `accountName`: `{ "accountName": "Office Supplies" }` - **No accountId needed!**
- ✅ Just `accountId`: `{ "accountId": "67" }`
- ✅ Both: `{ "accountId": "67", "accountName": "Office Supplies" }`

**Note:** `accountName` matching is **case-insensitive**, so "Office Supplies", "office supplies", or "OFFICE SUPPLIES" all work!

## Troubleshooting

### "Payment Not Found" Error

**What to check:**
1. ✅ Is the payment actually made from your bank account?
2. ✅ Is the bank feed connected in QuickBooks?
3. ✅ Has the transaction been imported to QuickBooks? (Check Banking → Review transactions)
4. ✅ Does the amount match? (within ±$1)
5. ✅ Does the date match? (within ±7 days)

**Solution:**
- Wait for bank feed to sync (usually happens automatically every few hours)
- Manually import transactions in QuickBooks if needed
- Once transaction appears in QuickBooks, the endpoint will find it automatically

### Categorization Not Working

**What to check:**
1. ✅ Are you providing `categories` in the request body?
2. ✅ Are the `accountId` and `accountName` correct? (use `/api/categorize/accounts` to verify)
3. ✅ Is the account an Expense account type?

**Solution:**
- Verify account IDs exist in QuickBooks
- Use the correct account type (must be Expense account)
- Check the response for categorization errors

## Comparison with Dext

| Feature | Dext | Your System (Now) |
|---------|------|-------------------|
| Automatic bank feed import | ✅ Yes | ⚠️ Manual (via QuickBooks) |
| Transaction matching | ✅ Yes | ✅ Yes |
| Automatic categorization | ✅ Yes (rules-based) | ✅ Yes (manual categories) |
| Bill creation | ✅ Yes | ✅ Yes |
| Bill Payment creation | ✅ Yes | ✅ Yes |
| One-click workflow | ✅ Yes | ✅ Yes |

**Key Difference:**
- Dext uses AI/rules to automatically determine categories
- Your system requires you to provide categories in the request
- Both achieve the same result: categorized transactions in QuickBooks

## Updated Code Changes

### 1. `/api/pay-approve` Endpoint
- ✅ Now accepts `categories` parameter
- ✅ Automatically categorizes bank transactions when found
- ✅ Automatically categorizes Bills when categories provided
- ✅ Better error messages explaining "payment not found"

### 2. Enhanced Error Messages
- ✅ Detailed explanation of "payment not found"
- ✅ Instructions on how to resolve the issue
- ✅ Information about bank feed sync timing

### 3. Response Format
- ✅ Includes `categorization` object in success response
- ✅ Shows status of each categorization (SUCCESS/FAILED)
- ✅ Includes workflow steps performed

## Next Steps

1. **Test the updated endpoint** with your request body including `categories`
2. **Verify bank feed connection** in QuickBooks
3. **Check transaction import** timing (may need to wait for sync)
4. **Use `/api/categorize/accounts`** to get available expense accounts

## Summary

Your `/api/pay-approve` endpoint now works like Dext:
- ✅ Automatically finds bank transactions in QuickBooks
- ✅ Matches them with Bills
- ✅ Creates Bill Payments
- ✅ **NEW**: Automatically categorizes transactions (if categories provided)

The "payment not found" error simply means the bank transaction hasn't been imported to QuickBooks yet, or doesn't match the search criteria. Once it's in QuickBooks, the system will find and categorize it automatically!

