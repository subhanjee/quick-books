# QuickBooks OAuth Setup Guide

## Overview

QuickBooks uses OAuth 2.0 for authentication. The refresh token is obtained **after** you authorize the app, not before.

## Quick Start

### Step 1: Set Up Basic Credentials

Create a `.env` file with your Client ID and Secret:

```env
PORT=3000
QBO_ENV=sandbox
INTUIT_CLIENT_ID=your_client_id_here
INTUIT_CLIENT_SECRET=your_client_secret_here
```

**Get these from:** https://developer.intuit.com/app/developer/dashboard

### Step 2: Start OAuth Flow

1. **Start your server:**
   ```bash
   npm run dev
   ```

2. **Visit the authorize endpoint:**
   ```
   http://localhost:3000/api/connect/authorize
   ```

3. **You'll be redirected to Intuit:**
   - Sign in to your QuickBooks account
   - Authorize the app
   - You'll be redirected back automatically

### Step 3: Get Your Tokens

After authorization, you'll see a response like:

```json
{
  "status": "SUCCESS",
  "tokens": {
    "refreshToken": "L0115xxxxxxxxxxxxxxxxxxxxx",
    "realmId": "1234567890"
  }
}
```

### Step 4: Update .env File

Add the tokens to your `.env` file:

```env
PORT=3000
QBO_ENV=sandbox
INTUIT_CLIENT_ID=your_client_id_here
INTUIT_CLIENT_SECRET=your_client_secret_here
INTUIT_REFRESH_TOKEN=L0115xxxxxxxxxxxxxxxxxxxxx
QBO_REALM_ID=1234567890
```

### Step 5: Verify Connection

Restart your server and test:

```bash
curl http://localhost:3000/api/connect
```

You should see your company information!

## Detailed Steps

### Getting Client ID and Secret

1. Go to: https://developer.intuit.com/
2. Sign in or create account
3. Go to: https://developer.intuit.com/app/developer/dashboard
4. Create a new app or select existing
5. Go to "Keys & OAuth" section
6. Copy:
   - **Client ID** → `INTUIT_CLIENT_ID`
   - **Client Secret** → `INTUIT_CLIENT_SECRET`

### Configuring Redirect URI

In your Intuit Developer app settings:

1. Go to "Keys & OAuth"
2. Add redirect URI: `http://localhost:3000/api/connect/callback`
3. For production: `https://yourdomain.com/api/connect/callback`
4. Save changes

### OAuth Flow Explained

```
1. User visits: /api/connect/authorize
   ↓
2. Server redirects to: Intuit OAuth page
   ↓
3. User signs in and authorizes app
   ↓
4. Intuit redirects to: /api/connect/callback?code=xxx&realmId=xxx
   ↓
5. Server exchanges code for tokens
   ↓
6. Server returns refresh_token and realmId
   ↓
7. User adds tokens to .env file
   ↓
8. Server can now use refresh_token for API calls
```

## Troubleshooting

### "Missing client credentials" Error

- Check that `INTUIT_CLIENT_ID` and `INTUIT_CLIENT_SECRET` are in `.env`
- Verify no extra spaces around `=`
- Restart server after updating `.env`

### "Redirect URI mismatch" Error

- Ensure redirect URI in Intuit Developer Portal matches exactly
- Should be: `http://localhost:3000/api/connect/callback`
- Check for trailing slashes or http vs https

### "Invalid authorization code" Error

- Authorization codes expire quickly (usually within 1 minute)
- Complete the OAuth flow immediately after visiting authorize endpoint
- Don't refresh the callback page

### Refresh Token Expired

- Sandbox refresh tokens expire after 100 days
- Production tokens can last longer
- Solution: Re-run OAuth flow using `/api/connect/authorize`

## Security Notes

⚠️ **Never commit your `.env` file!**

- Keep refresh tokens secret
- Don't share tokens publicly
- Rotate tokens if compromised
- Use environment variables in production (not `.env` file)

## Production Setup

For production:

1. Use HTTPS for redirect URI
2. Store tokens securely (environment variables, secrets manager)
3. Set `QBO_ENV=production` in production
4. Use production app credentials (not sandbox)

## Next Steps

After successful connection:

- ✅ Use `/api/connect` to verify connection
- ✅ Use `/invoice/create` to create invoices
- ✅ Use `/api/match` to match transactions
- ✅ Use `/api/categorize` to categorize transactions

