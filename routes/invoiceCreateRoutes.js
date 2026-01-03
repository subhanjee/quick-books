// C:\Users\anil\Desktop\Anil\CustomCode\qbo-node-app\routes\invoiceCreateRoutes.js

const express = require('express');
const router = express.Router();
const { createInvoiceFromParsedData } = require('../controllers/invoiceCreateController');

// Route to create invoice in QBO from parsed data
router.post('/create', createInvoiceFromParsedData);

module.exports = router;