// C:\Users\anil\Desktop\Anil\CustomCode\qbo-node-app\routes\searchRoutes.js

const express = require('express');
const router = express.Router();
const { searchInvoiceInTransactions } = require('../controllers/searchController');

// Route to search for parsed invoice in QBO transactions
router.post('/find-invoice', searchInvoiceInTransactions);

module.exports = router;