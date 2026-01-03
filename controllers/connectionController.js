const qboService = require('../services/qboService');
const { getAccessToken, exchangeCodeForTokens } = require('../services/authService');
const config = require('../config/config');

/**
 * Helper function to build redirect URI consistently
 * Must match exactly between authorization request and token exchange
 */
const buildRedirectUri = (req) => {
  // If explicit redirect URI is set in environment (for production), use it
  if (config.qbo.oauthRedirectUri) {
    console.log("Using OAUTH_REDIRECT_URI from environment:", config.qbo.oauthRedirectUri);
    return config.qbo.oauthRedirectUri;
  }
  
  // Otherwise, build dynamically from request
  // Handle reverse proxy/load balancer (X-Forwarded-Proto header)
  const protocol = req.get('x-forwarded-proto') || req.protocol || 'https';
  const host = req.get('host');
  const dynamicUri = `${protocol}://${host}/api/connect/callback`;
  console.log("Building redirect URI dynamically:", dynamicUri);
  console.log("  - Protocol:", protocol);
  console.log("  - Host:", host);
  console.log("  - X-Forwarded-Proto:", req.get('x-forwarded-proto') || 'not set');
  console.log("  - req.protocol:", req.protocol);
  return dynamicUri;
};

/**
 * Initiate OAuth flow - redirects user to Intuit authorization page
 */
const authorizeQuickBooks = async (req, res) => {
  try {
    // Validate client credentials
    if (!config.qbo.clientId || !config.qbo.clientSecret) {
      return res.status(400).json({
        status: "FAILED",
        error: "Missing client credentials",
        message: "INTUIT_CLIENT_ID and INTUIT_CLIENT_SECRET are required",
        requiredEnvVars: ['INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET']
      });
    }

    // Build redirect URI (must match what's configured in Intuit Developer Portal)
    const redirectUri = buildRedirectUri(req);
    console.log("=== OAuth Authorization Request ===");
    console.log("Redirect URI being used:", redirectUri);
    console.log("IMPORTANT: This MUST match exactly what's configured in Intuit Developer Portal!");
    
    if (!config.qbo.oauthRedirectUri) {
      console.warn("⚠️  WARNING: OAUTH_REDIRECT_URI environment variable not set!");
      console.warn("   For production, set OAUTH_REDIRECT_URI in your .env file to avoid mismatches.");
      console.warn("   Expected: https://zap-cruise.casacam.net/api/connect/callback");
    }

    // OAuth scopes for QuickBooks
    const scopes = 'com.intuit.quickbooks.accounting';
    
    // Build authorization URL
    const authUrl = `https://appcenter.intuit.com/connect/oauth2?` +
      `client_id=${config.qbo.clientId}&` +
      `scope=${scopes}&` +
      `redirect_uri=${encodeURIComponent(redirectUri)}&` +
      `response_type=code&` +
      `access_type=offline&` +
      `state=quickbooks_connection`;

    console.log("Full authorization URL (client ID hidden):", authUrl.replace(config.qbo.clientId, '***'));
    console.log("===================================");

    // Redirect to Intuit authorization page
    res.redirect(authUrl);

  } catch (error) {
    console.error("Error initiating OAuth:", error.message);
    res.status(500).json({
      status: "FAILED",
      error: error.message,
      message: "Failed to initiate OAuth flow"
    });
  }
};

/**
 * Handle OAuth callback - exchange authorization code for tokens
 */
const handleOAuthCallback = async (req, res) => {
  try {
    const { code, realmId, state, error } = req.query;

    // Check for OAuth errors
    if (error) {
      return res.status(400).json({
        status: "FAILED",
        error: "OAuth authorization failed",
        errorDetails: error,
        message: "User denied authorization or an error occurred"
      });
    }

    if (!code) {
      return res.status(400).json({
        status: "FAILED",
        error: "Missing authorization code",
        message: "Authorization code not received from Intuit"
      });
    }

    // Build redirect URI (must match authorization request EXACTLY)
    const redirectUri = buildRedirectUri(req);
    console.log("=== OAuth Token Exchange ===");
    console.log("Redirect URI being used:", redirectUri);
    console.log("Authorization code received:", code ? "Yes" : "No");
    console.log("Realm ID received:", realmId || "Not provided");
    
    if (!config.qbo.oauthRedirectUri) {
      console.warn("⚠️  WARNING: OAUTH_REDIRECT_URI environment variable not set!");
      console.warn("   The redirect URI used here MUST match the one used in the authorization request.");
    }

    console.log("Exchanging authorization code for tokens...");

    // Exchange code for tokens
    const tokens = await exchangeCodeForTokens(code, redirectUri);

    // Prepare response with tokens and instructions
    res.json({
      status: "SUCCESS",
      message: "QuickBooks connection established successfully!",
      tokens: {
        accessToken: tokens.accessToken.substring(0, 20) + "...", // Show partial for security
        refreshToken: tokens.refreshToken.substring(0, 20) + "...",
        realmId: tokens.realmId || realmId,
        expiresIn: tokens.expiresIn
      },
      instructions: {
        step1: "Add these values to your .env file:",
        envVars: {
          INTUIT_REFRESH_TOKEN: tokens.refreshToken,
          QBO_REALM_ID: tokens.realmId || realmId
        },
        step2: "Restart your server",
        step3: "Use GET /api/connect to verify connection"
      },
      nextSteps: [
        `1. Add to .env: INTUIT_REFRESH_TOKEN=${tokens.refreshToken}`,
        `2. Add to .env: QBO_REALM_ID=${tokens.realmId || realmId}`,
        "3. Restart server: npm run dev",
        "4. Test connection: GET /api/connect"
      ]
    });

  } catch (error) {
    console.error("Error handling OAuth callback:", error.message);
    res.status(500).json({
      status: "FAILED",
      error: error.message,
      message: "Failed to complete OAuth flow"
    });
  }
};

/**
 * Connect to QuickBooks and validate the connection
 * Returns company information and connection status
 */
const connectToQuickBooks = async (req, res) => {
  try {
    console.log("Attempting to connect to QuickBooks...");
    
    // Debug: Show what env vars are loaded (without showing values)
    console.log("Environment check:");
    console.log("  INTUIT_CLIENT_ID:", config.qbo.clientId ? "✓ Set" : "✗ Missing");
    console.log("  INTUIT_CLIENT_SECRET:", config.qbo.clientSecret ? "✓ Set" : "✗ Missing");
    
    // Show refresh token preview (first 10 and last 5 chars)
    if (config.qbo.refreshToken) {
      const token = config.qbo.refreshToken.trim();
      const preview = token.length > 15 
        ? `${token.substring(0, 10)}...${token.substring(token.length - 5)}`
        : '***';
      console.log("  INTUIT_REFRESH_TOKEN:", `✓ Set (${preview}, length: ${token.length})`);
      
      // Check for common issues
      if (token.includes('"') || token.includes("'")) {
        console.warn("  ⚠ WARNING: Refresh token contains quotes. Remove quotes from .env file!");
      }
      if (!token.startsWith('L')) {
        console.warn("  ⚠ WARNING: Refresh token doesn't start with 'L'. Verify it's correct.");
      }
      if (token.length < 40) {
        console.warn("  ⚠ WARNING: Refresh token seems too short. Expected 40+ characters.");
      }
    } else {
      console.log("  INTUIT_REFRESH_TOKEN:", "✗ Missing");
    }
    
    // Clean realm ID for display (remove quotes if present)
    let realmIdDisplay = config.qbo.realmId;
    if (realmIdDisplay) {
      realmIdDisplay = realmIdDisplay.trim().replace(/^["']|["']$/g, '');
    }
    console.log("  QBO_REALM_ID:", config.qbo.realmId ? `✓ Set (${realmIdDisplay})` : "✗ Missing");
    console.log("  QBO_ENV:", config.qbo.env);
    console.log("  Base URL:", config.qbo.baseUrl);

    // Step 1: Validate client credentials (required)
    if (!config.qbo.clientId || !config.qbo.clientSecret) {
      const missing = [];
      if (!config.qbo.clientId) missing.push('INTUIT_CLIENT_ID');
      if (!config.qbo.clientSecret) missing.push('INTUIT_CLIENT_SECRET');

      return res.status(400).json({
        status: "FAILED",
        error: "Missing required client credentials",
        missingCredentials: missing,
        message: "INTUIT_CLIENT_ID and INTUIT_CLIENT_SECRET are required to connect",
        nextStep: "Set these in your .env file, then use GET /api/connect/authorize to start OAuth flow"
      });
    }

    // Step 2: Check if OAuth is needed (no refresh token)
    if (!config.qbo.refreshToken) {
      return res.status(200).json({
        status: "OAUTH_REQUIRED",
        message: "OAuth authorization required to connect to QuickBooks",
        action: "authorize",
        authorizeUrl: `${req.protocol}://${req.get('host')}/api/connect/authorize`,
        instructions: [
          "1. Visit the authorizeUrl above to start OAuth flow",
          "2. Sign in to QuickBooks and authorize the app",
          "3. You'll be redirected back with tokens",
          "4. Add the refresh token and realm ID to your .env file",
          "5. Call this endpoint again to verify connection"
        ]
      });
    }

    // Step 3: Test authentication by getting access token
    let accessToken;
    try {
      accessToken = await getAccessToken();
      if (!accessToken) {
        throw new Error("Failed to obtain access token");
      }
      console.log("✓ Authentication successful");
    } catch (authError) {
      console.error("✗ Authentication failed:", authError.message);
      
      // If refresh token is invalid, suggest re-authorization
      if (authError.message.includes('refresh_token') || authError.message.includes('invalid_grant') || authError.message.includes('Invalid refresh token')) {
        return res.status(401).json({
          status: "OAUTH_REQUIRED",
          error: "Refresh token is invalid or expired",
          message: authError.message,
          action: "reauthorize",
          authorizeUrl: `${req.protocol}://${req.get('host')}/api/connect/authorize`,
          troubleshooting: [
            "Common causes:",
            "1. Refresh token has expired (sandbox tokens expire after 100 days)",
            "2. Refresh token was copied incorrectly (extra spaces, quotes, or missing characters)",
            "3. Refresh token is for different environment (sandbox vs production)",
            "4. Refresh token was revoked in Intuit Developer Portal",
            "",
            "Solution:",
            "1. Visit the authorizeUrl above to re-authorize",
            "2. Copy the new refresh token carefully (no quotes, no extra spaces)",
            "3. Update your .env file: INTUIT_REFRESH_TOKEN=your_new_token",
            "4. Restart the server"
          ],
          checkEnvFile: [
            "Make sure your .env file looks like this (no quotes):",
            "INTUIT_REFRESH_TOKEN=L0115xxxxxxxxxxxxxxxxxxxxx",
            "",
            "NOT like this (with quotes):",
            'INTUIT_REFRESH_TOKEN="L0115xxxxxxxxxxxxxxxxxxxxx"'
          ]
        });
      }
      
      return res.status(401).json({
        status: "FAILED",
        error: "Authentication failed",
        message: authError.message,
        details: "Please check your credentials"
      });
    }

    // Step 4: Fetch company information to validate connection
    let companyInfo;
    try {
      companyInfo = await qboService.getCompanyInfo();
      console.log("✓ Company information retrieved successfully");
    } catch (companyError) {
      console.error("✗ Failed to fetch company information:", companyError.message);
      
      // If realm ID is missing, provide helpful message
      if (!config.qbo.realmId) {
        return res.status(400).json({
          status: "PARTIAL",
          error: "QBO_REALM_ID is missing",
          authentication: "SUCCESS",
          companyInfo: "FAILED",
          message: "Access token obtained but cannot fetch company info without realm ID",
          solution: "Add QBO_REALM_ID to your .env file. You can get it from the OAuth callback response."
        });
      }
      
      return res.status(500).json({
        status: "PARTIAL",
        error: "Connected but failed to fetch company information",
        authentication: "SUCCESS",
        companyInfo: "FAILED",
        message: companyError.response?.data || companyError.message,
        details: "Authentication works but cannot access company data. Check QBO_REALM_ID."
      });
    }

    // Step 4: Prepare success response
    const company = companyInfo.CompanyInfo;
    
    res.json({
      status: "SUCCESS",
      message: "Successfully connected to QuickBooks",
      connection: {
        environment: config.qbo.env,
        isSandbox: config.qbo.isSandbox,
        realmId: config.qbo.realmId,
        baseUrl: config.qbo.baseUrl
      },
      company: {
        companyName: company.CompanyName,
        legalName: company.LegalName,
        companyAddr: company.CompanyAddr,
        customerCommunicationAddr: company.CustomerCommunicationAddr,
        legalAddr: company.LegalAddr,
        country: company.Country,
        email: company.Email?.Address,
        phone: company.Phone,
        webSite: company.WebSiteAddr,
        fiscalYearStartMonth: company.FiscalYearStartMonth,
        supportedLanguages: company.SupportedLanguages,
        companyStartDate: company.CompanyStartDate,
        taxForm: company.TaxForm
      },
      authentication: {
        status: "VALID",
        tokenObtained: true
      },
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error("Error connecting to QuickBooks:", error.response?.data || error.message);
    res.status(500).json({
      status: "FAILED",
      error: error.response?.data || error.message,
      message: "Failed to connect to QuickBooks"
    });
  }
};

module.exports = { connectToQuickBooks, authorizeQuickBooks, handleOAuthCallback };

