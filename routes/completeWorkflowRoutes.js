const express = require('express');
const router = express.Router();
const { completeWorkflow } = require('../controllers/completeWorkflowController');

/**
 * Complete Workflow Route
 * 
 * This endpoint handles the complete workflow from supplier invoice to reconciled payment:
 * 1. Create or find Bill in QuickBooks
 * 2. Match with Revolut bank transaction
 * 3. Create Bill Payment to link them
 * 4. Categorize both transactions
 * 
 * POST /api/complete-workflow
 */
router.post('/', completeWorkflow);

module.exports = router;
