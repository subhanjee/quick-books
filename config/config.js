// require('dotenv').config();

// module.exports = {
//   port: process.env.PORT || 3000,
//   clientId: process.env.INTUIT_CLIENT_ID,
//   clientSecret: process.env.INTUIT_CLIENT_SECRET,
//   refreshToken: process.env.INTUIT_REFRESH_TOKEN,
//   realmId: process.env.QBO_REALM_ID,
// };



// require('dotenv').config();

// module.exports = {
//   port: process.env.PORT || 3000,
//   clientId: process.env.INTUIT_CLIENT_ID,
//   clientSecret: process.env.INTUIT_CLIENT_SECRET,
//   refreshToken: process.env.INTUIT_REFRESH_TOKEN,
//   realmId: process.env.QBO_REALM_ID,
// };

require("dotenv").config();

const isSandbox = process.env.QBO_ENV !== "production";

// Helper function to clean environment variables (remove quotes, trim)
const cleanEnvVar = (value) => {
  if (!value) return value;
  let cleaned = value.trim();
  // Remove surrounding quotes if present
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || 
      (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned;
};

module.exports = {
  port: process.env.PORT || 3000,

  qbo: {
    env: process.env.QBO_ENV || "sandbox",
    isSandbox,

    clientId: cleanEnvVar(process.env.INTUIT_CLIENT_ID),
    clientSecret: cleanEnvVar(process.env.INTUIT_CLIENT_SECRET),
    refreshToken: cleanEnvVar(process.env.INTUIT_REFRESH_TOKEN),
    realmId: cleanEnvVar(process.env.QBO_REALM_ID),
    
    // Optional: Explicit redirect URI for production (must match Intuit Developer Portal)
    oauthRedirectUri: cleanEnvVar(process.env.OAUTH_REDIRECT_URI),

    baseUrl: isSandbox
      ? "https://sandbox-quickbooks.api.intuit.com"
      : "https://quickbooks.api.intuit.com",
  },
};
