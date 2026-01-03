const express = require('express');
const router = express.Router();
const { handlePayApprove } = require('../controllers/payApproveController');

/**
 * Pay/Approve Button Route
 * 
 * This endpoint is called when user clicks "Pay" or "Approve" button on website.
 * It checks for Revolut payment in QuickBooks and creates Bill Payment if found.
 * 
 * POST /api/pay-approve
 */
router.post('/', handlePayApprove);

module.exports = router;

