// const qs = require('qs');
// const { postRequest } = require('../utils/requestHelper');
// const config = require('../config/config');

// let accessToken = null;
// let tokenExpiry = null;

// const getAccessToken = async () => {
//   if (accessToken && tokenExpiry && Date.now() < tokenExpiry) {
//     return accessToken;
//   }

//   const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');

//   const data = qs.stringify({
//     grant_type: 'refresh_token',
//     refresh_token: config.refreshToken,
//   });

//   const response = await postRequest('https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer', data, {
//     'Content-Type': 'application/x-www-form-urlencoded',
//     'Authorization': `Basic ${basicAuth}`,
//   });

//   accessToken = response.access_token;
//   tokenExpiry = Date.now() + response.expires_in * 1000;
//   return accessToken;
// };

// module.exports = { getAccessToken };

// const qs = require('qs');
// const { postRequest } = require('../utils/requestHelper');
// const config = require('../config/config');

// let accessToken = null;
// let tokenExpiry = null;

// const getAccessToken = async () => {
//   // Return cached token if still valid
//   if (accessToken && tokenExpiry && Date.now() < tokenExpiry) {
//     console.log("Using cached access token");
//     return accessToken;
//   }

//   const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');

//   const data = qs.stringify({
//     grant_type: 'refresh_token',
//     refresh_token: config.refreshToken,
//   });

//   const response = await postRequest(
//     'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
//     data,
//     {
//       'Content-Type': 'application/x-www-form-urlencoded',
//       'Authorization': `Basic ${basicAuth}`,
//     }
//   );

//   accessToken = response.access_token.trim(); // <-- trim spaces
//   tokenExpiry = Date.now() + response.expires_in * 1000;

//   console.log("New access token fetched:", accessToken);
//   return accessToken;
// };

// module.exports = { getAccessToken };




const qs = require('qs');
const { postRequest } = require('../utils/requestHelper');
const config = require('../config/config');

let accessToken = null;
let tokenExpiry = null;

// Function to validate and clean refresh token
const validateRefreshToken = (token) => {
  if (!token) return null;
  
  // Remove quotes if present (common .env file issue)
  let cleaned = token.trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || 
      (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1);
  }
  
  // QuickBooks refresh tokens typically start with "L" and are long
  if (cleaned.length < 20) {
    console.warn("⚠ Refresh token seems too short. Expected length: 40+ characters");
  }
  
  if (!cleaned.startsWith('L')) {
    console.warn("⚠ Refresh token doesn't start with 'L'. This might be incorrect.");
  }
  
  return cleaned;
};

// Function to fetch new token from Intuit using refresh token
const fetchNewAccessToken = async (refreshToken = null) => {
  // Use provided refresh token or fall back to config
  let tokenToUse = refreshToken || config.qbo.refreshToken;
  
  // Validate and clean the token
  tokenToUse = validateRefreshToken(tokenToUse);
  
  // Validate credentials (refresh token is optional if we're doing OAuth flow)
  if (!config.qbo.clientId || !config.qbo.clientSecret) {
    const missing = [];
    if (!config.qbo.clientId) missing.push('INTUIT_CLIENT_ID');
    if (!config.qbo.clientSecret) missing.push('INTUIT_CLIENT_SECRET');
    
    throw new Error(`Missing required environment variables: ${missing.join(', ')}. Please check your .env file.`);
  }

  if (!tokenToUse) {
    throw new Error('Refresh token is required. Please complete OAuth authorization first using /api/connect/authorize');
  }
  
  // Log token info for debugging (first 10 and last 5 chars only)
  const tokenPreview = tokenToUse.length > 15 
    ? `${tokenToUse.substring(0, 10)}...${tokenToUse.substring(tokenToUse.length - 5)}`
    : '***';
  console.log(`Using refresh token: ${tokenPreview} (length: ${tokenToUse.length})`);

  const basicAuth = Buffer.from(`${config.qbo.clientId}:${config.qbo.clientSecret}`).toString('base64');

  const data = qs.stringify({
    grant_type: 'refresh_token',
    refresh_token: tokenToUse,
  });

  try {
    const response = await postRequest(
      'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
      data,
      {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${basicAuth}`,
      }
    );

    if (!response || !response.access_token) {
      throw new Error('Invalid response from OAuth server. No access_token received.');
    }

    // Store token and expiry (expires_in is in seconds)
    accessToken = response.access_token.trim();
    tokenExpiry = Date.now() + (response.expires_in * 1000);

    console.log("✓ New access token fetched successfully");
    return accessToken;
  } catch (error) {
    // Enhanced error logging with specific handling for invalid_grant
    if (error.response && error.response.data) {
      const errorData = error.response.data;
      console.error("OAuth Error Details:", JSON.stringify(errorData, null, 2));
      
      // Handle specific error types
      if (errorData.error === 'invalid_grant') {
        const errorMsg = errorData.error_description || 'Invalid refresh token';
        throw new Error(`Refresh token is invalid or expired. ${errorMsg}. Please re-authorize using /api/connect/authorize`);
      }
      
      throw new Error(`OAuth Error: ${JSON.stringify(errorData)}`);
    }
    throw error;
  }
};

// Main function to get token
const getAccessToken = async () => {
  // If no token exists or token expired, fetch new one
  if (!accessToken || !tokenExpiry || Date.now() >= tokenExpiry) {
    return await fetchNewAccessToken();
  }

  // Return cached token if still valid
  return accessToken;
};

// Exchange authorization code for tokens (OAuth callback)
const exchangeCodeForTokens = async (authCode, redirectUri) => {
  if (!config.qbo.clientId || !config.qbo.clientSecret) {
    throw new Error('Client ID and Client Secret are required for OAuth');
  }

  const basicAuth = Buffer.from(`${config.qbo.clientId}:${config.qbo.clientSecret}`).toString('base64');

  const data = qs.stringify({
    grant_type: 'authorization_code',
    code: authCode,
    redirect_uri: redirectUri,
  });

  try {
    const response = await postRequest(
      'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
      data,
      {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${basicAuth}`,
      }
    );

    if (!response || !response.access_token || !response.refresh_token) {
      throw new Error('Invalid response from OAuth server. Missing tokens.');
    }

    return {
      accessToken: response.access_token.trim(),
      refreshToken: response.refresh_token,
      realmId: response.realmId, // Company ID
      expiresIn: response.expires_in,
    };
  } catch (error) {
    if (error.response && error.response.data) {
      console.error("OAuth Exchange Error:", JSON.stringify(error.response.data, null, 2));
      throw new Error(`OAuth Error: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
};

// Immediately fetch a new token when the server starts (non-blocking, only if refresh token exists)
(async () => {
  try {
    if (config.qbo.refreshToken) {
      await fetchNewAccessToken();
      console.log("✓ Access token initialized at server start.");
    } else {
      console.log("ℹ No refresh token found. Use /api/connect/authorize to start OAuth flow.");
    }
  } catch (err) {
    console.error("✗ Failed to fetch initial access token:", err.message || err);
    console.error("⚠ Server will start but API calls may fail until authentication is fixed.");
    console.error("⚠ Complete OAuth flow using /api/connect/authorize if you don't have a refresh token.");
  }
})();

module.exports = { getAccessToken, exchangeCodeForTokens, fetchNewAccessToken };
