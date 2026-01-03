// const express = require('express');
// const router = express.Router();
// const { tokenController } = require('../controllers/authController');

// router.get('/token', tokenController);

// module.exports = router;

const express = require('express');
const router = express.Router();
const { tokenController } = require('../controllers/authController');

router.get('/token', tokenController);

module.exports = router;
