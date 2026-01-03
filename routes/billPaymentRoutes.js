const express = require('express');
const router = express.Router();
const { createBillPayment } = require('../controllers/billPayController');

// POST /api/bill-payment/pay
router.post('/pay', createBillPayment);

module.exports = router;