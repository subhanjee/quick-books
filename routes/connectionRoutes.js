const express = require('express');
const router = express.Router();
const { connectToQuickBooks, authorizeQuickBooks, handleOAuthCallback } = require('../controllers/connectionController');

// GET /api/connect - Connect to QuickBooks and validate connection
router.get('/', connectToQuickBooks);

// GET /api/connect/authorize - Initiate OAuth flow (redirects to Intuit)
router.get('/authorize', authorizeQuickBooks);

// GET /api/connect/callback - Handle OAuth callback from Intuit
router.get('/callback', handleOAuthCallback);

module.exports = router;

