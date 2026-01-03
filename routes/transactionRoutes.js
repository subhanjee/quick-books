const express = require('express');
const router = express.Router();
const { fetchTransactionsController } = require('../controllers/transactionController');

router.get('/', fetchTransactionsController);

module.exports = router;
