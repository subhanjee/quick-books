// const express = require('express');
// const router = express.Router();
// const { createInvoiceController, fetchInvoiceController } = require('../controllers/invoiceController');

// router.post('/', createInvoiceController);
// router.get('/:id', fetchInvoiceController);

// module.exports = router;


// const express = require('express');
// const router = express.Router();
// const { getUnpaidInvoicesController } = require('../controllers/invoiceController');

// router.get('/unpaid', getUnpaidInvoicesController);

// module.exports = router;




const express = require('express');
const router = express.Router();
const { getUnpaidInvoicesController, getPaidInvoicesController } = require('../controllers/invoiceController');

// Route for unpaid invoices
router.get('/unpaid', getUnpaidInvoicesController);

// Route for paid invoices
router.get('/paid', getPaidInvoicesController);

module.exports = router;
