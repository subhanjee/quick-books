const express = require('express');
const router = express.Router();
const { categorizeTransactions, getAccounts } = require('../controllers/categorizeTransactionController');

// POST /api/categorize - Categorize transactions
router.post('/', categorizeTransactions);

// GET /api/categorize/accounts - Get all available accounts for categorization
router.get('/accounts', getAccounts);

module.exports = router;

