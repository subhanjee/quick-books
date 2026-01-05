# Testing in Sandbox Environment

## Overview

This guide explains how to test the QuickBooks integration in the **Sandbox** environment locally, even if your production data is in a different environment.

## Setting Up Sandbox Testing

### Step 1: Configure Environment Variables

Update your `.env` file to use **Sandbox** credentials:

```env
PORT=3000
QBO_ENV=sandbox
INTUIT_CLIENT_ID=your_sandbox_client_id
INTUIT_CLIENT_SECRET=your_sandbox_client_secret
OAUTH_REDIRECT_URI_SANDBOX=http://localhost:3000/api/connect/callback
```

**Important:**
- Use **Sandbox App** credentials (not Production)
- Get these from: https://developer.intuit.com/app/developer/dashboard
- Select your **Sandbox App** (not Production App)
- Go to "Keys & OAuth" section

### Step 2: Set Up Sandbox Redirect URI

1. Go to https://developer.intuit.com/app/developer/dashboard
2. Select your **Sandbox App**
3. Go to "Keys & OAuth" section
4. Add redirect URI: `http://localhost:3000/api/connect/callback`
5. Save changes

### Step 3: Create Sandbox Company

1. Go to https://developer.intuit.com/app/developer/dashboard
2. Select your **Sandbox App**
3. Go to "Sandbox companies" section
4. Click "Create sandbox company" or "Add sandbox company"
5. Follow the setup wizard to create a test company

### Step 4: Connect to Sandbox

1. Make sure your `.env` has `QBO_ENV=sandbox`
2. Restart your server
3. Visit: `http://localhost:3000/api/connect/authorize`
4. Sign in with your Intuit account
5. Authorize the app
6. You'll get a refresh token - add it to `.env`:

```env
INTUIT_REFRESH_TOKEN=your_sandbox_refresh_token
QBO_REALM_ID=your_sandbox_realm_id
```

7. Restart server again

### Step 5: Set Up Test Data in Sandbox

In your Sandbox QuickBooks company, create test data:

1. **Create a Vendor:**
   - Go to Expenses → Vendors
   - Create vendor: "Bob's Burger Joint" (or your test vendor)

2. **Create a Bill:**
   - Go to Expenses → Bills
   - Create a bill with:
     - Vendor: Your test vendor
     - Bill #: INV-003 (or your test number)
     - Date: 2025-12-30 (or your test date)
     - Amount: 5000.00 (or your test amount)

3. **Import/Create Bank Transaction:**
   - Go to Banking → Bank transactions
   - You can manually add a transaction or import from bank
   - Create a transaction with:
     - Amount: 5000.00 (matching your bill)
     - Date: Within ±7 days of bill date
     - Payee: Your test vendor name

### Step 6: Test the API

Now you can test the `/api/pay-approve` endpoint:

```bash
POST http://localhost:3000/api/pay-approve
Content-Type: application/json

{
  "invoiceData": {
    "details": {
      "customFields": {
        "invoice_number": "INV-003",
        "date": "2025-12-30",
        "gross_amount": "5000.00 USD",
        "supplier": "Bob's Burger Joint",
        "account_name": "Bob's Burger Joint"
      }
    }
  },
  "autoCreateBill": false,
  "autoCreateBillPayment": true
}
```

## Key Differences: Sandbox vs Production

| Aspect | Sandbox | Production |
|--------|---------|------------|
| Environment Variable | `QBO_ENV=sandbox` | `QBO_ENV=production` |
| App Type | Sandbox App | Production App |
| Client ID/Secret | From Sandbox App | From Production App |
| Redirect URI | `http://localhost:3000/...` | `https://yourdomain.com/...` |
| API Base URL | `sandbox-quickbooks.api.intuit.com` | `quickbooks.api.intuit.com` |
| Data | Test data | Real business data |
| Refresh Token Lifetime | ~100 days | Longer |

## Troubleshooting

### "No sandbox companies found"
- Make sure you've created a sandbox company in Intuit Developer Portal
- Use Sandbox App credentials (not Production)

### "Redirect URI mismatch"
- Ensure redirect URI in Sandbox App settings matches exactly
- Use `http://localhost:3000/api/connect/callback` for local testing
- Check `OAUTH_REDIRECT_URI_SANDBOX` in `.env`

### "Bill not found"
- Create the bill in Sandbox QuickBooks first
- Or set `autoCreateBill: true` in the request

### "Payment not found"
- Make sure the bank transaction exists in Sandbox QuickBooks
- Verify amount matches (within $1)
- Verify date is within ±7 days of bill date

## Switching Between Sandbox and Production

To switch environments:

1. **Update `.env` file:**
   ```env
   # For Sandbox:
   QBO_ENV=sandbox
   INTUIT_CLIENT_ID=sandbox_client_id
   INTUIT_CLIENT_SECRET=sandbox_client_secret
   OAUTH_REDIRECT_URI_SANDBOX=http://localhost:3000/api/connect/callback
   
   # For Production:
   QBO_ENV=production
   INTUIT_CLIENT_ID=production_client_id
   INTUIT_CLIENT_SECRET=production_client_secret
   OAUTH_REDIRECT_URI_PRODUCTION=https://yourdomain.com/api/connect/callback
   ```

2. **Use matching credentials:**
   - Sandbox environment → Sandbox App credentials
   - Production environment → Production App credentials

3. **Restart server** after changing `.env`

## Best Practices

1. **Always test in Sandbox first** before using Production
2. **Use separate apps** - Don't mix Sandbox and Production credentials
3. **Keep test data separate** - Use clearly named test vendors/bills
4. **Verify redirect URIs** match what's configured in Intuit Developer Portal
5. **Check server logs** for detailed error messages


