const express = require('express');
const router = express.Router();
const { createBillFromParsedData } = require('../controllers/createBillController');

router.post('/create', createBillFromParsedData);

module.exports = router;
