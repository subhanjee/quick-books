// Load environment variables FIRST before anything else
require('dotenv').config();

const express = require('express');
const app = express();
const config = require('./config/config');
// const checkInvoiceRoutes = require('./routes/checkInvoiceRoutes'); // Add this line

const searchRoutes = require('./routes/searchRoutes'); // Add this line
const invoiceCreateRoutes = require('./routes/invoiceCreateRoutes'); // Add this line


const payRoutes = require('./routes/payRoutes'); // Add this line

const billRoutes = require('./routes/billRoutes');

// import searchBillRoutes from "./routes/searchBillRoutes.js"
const searchBillRoutes = require('./routes/searchBillRoutes');

const billPaymentRoutes = require('./routes/billPaymentRoutes');
const matchTransactionRoutes = require('./routes/matchTransactionRoutes');
const categorizeRoutes = require('./routes/categorizeRoutes');
const matchAndCategorizeRoutes = require('./routes/matchAndCategorizeRoutes');
const completeWorkflowRoutes = require('./routes/completeWorkflowRoutes');
const payApproveRoutes = require('./routes/payApproveRoutes');
const connectionRoutes = require('./routes/connectionRoutes');

app.use(express.json());

// Routes
app.use('/auth', require('./routes/authRoutes'));
app.use('/invoices', require('./routes/invoiceRoutes'));

// app.use('/api/check-invoice', checkInvoiceRoutes); // Add this line





app.use('/search', searchRoutes); // Add this line
app.use('/invoice', invoiceCreateRoutes); // Add this line


app.use('/pay', payRoutes); // Add this line


app.use('/bill', billRoutes);


app.use("/bill", searchBillRoutes);

app.use('/api/bill-payment', billPaymentRoutes);
app.use('/api/match', matchTransactionRoutes);
app.use('/api/categorize', categorizeRoutes);
app.use('/api/match-and-categorize', matchAndCategorizeRoutes);
app.use('/api/complete-workflow', completeWorkflowRoutes);
app.use('/api/pay-approve', payApproveRoutes);
app.use('/api/connect', connectionRoutes);
// Start server
app.listen(config.port, () => {
  console.log(`Server running on http://localhost:${config.port}`);
});
