
const qboService = require('../services/qboService');

const getUnpaidInvoicesController = async (req, res) => {
  try {
    const result = await qboService.fetchUnpaidInvoices();
    res.json(result);
  } catch (err) {
    console.error("Error fetching unpaid invoices:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data || err.message });
  }
};



// Paid invoices
const getPaidInvoicesController = async (req, res) => {
  try {
    const result = await qboService.fetchPaidInvoices();
    res.json(result);
  } catch (err) {
    console.error("Error fetching paid invoices:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data || err.message });
  }
};

module.exports = { getUnpaidInvoicesController, getPaidInvoicesController };