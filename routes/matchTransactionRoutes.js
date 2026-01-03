const express = require('express');
const router = express.Router();
const { matchInvoiceWithBankTransaction } = require('../controllers/matchTransactionController');

// POST /api/match - Match invoice with bank transaction (Revolut)
router.post('/', matchInvoiceWithBankTransaction);

module.exports = router;

