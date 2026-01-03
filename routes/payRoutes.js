// C:\Users\anil\Desktop\Anil\CustomCode\qbo-node-app\routes\payRoutes.js

const express = require('express');
const router = express.Router();
const { payInvoiceFromParsedData } = require('../controllers/payInvoiceController');

// Route to pay invoice using parsed data
// Uses the SAME JSON format as /search/find-invoice
router.post('/pay-invoice', payInvoiceFromParsedData);

module.exports = router;