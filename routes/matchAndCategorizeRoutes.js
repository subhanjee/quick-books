const express = require('express');
const router = express.Router();
const { matchAndCategorize } = require('../controllers/matchAndCategorizeController');

// POST /api/match-and-categorize - Match invoice with bank transaction and categorize both
router.post('/', matchAndCategorize);

module.exports = router;











