

const qboService = require('../services/qboService');

const searchInvoiceInTransactions = async (req, res) => {
  try {
    // Get the parsed invoice JSON from request body
    const parsedInvoice = req.body;
    
    if (!parsedInvoice || !parsedInvoice.details || !parsedInvoice.details.customFields) {
      return res.status(400).json({ 
        error: "Invalid request. Please provide parsed invoice data." 
      });
    }

    const customFields = parsedInvoice.details.customFields;
    
    // Extract search criteria from parsed invoice
    const searchCriteria = {
      invoiceNumber: customFields.invoice_number?.replace('#', ''), // Remove # if present
      invoiceDate: customFields.date, // Format: "2025-11-24"
      netAmount: parseFloat(customFields.net_amount?.split(' ')[0]), // "450 USD" -> 450
      grossAmount: parseFloat(customFields.gross_amount?.split(' ')[0]), // "486 USD" -> 486
      supplier: customFields.supplier
    };

    console.log("Searching for invoice with criteria:", searchCriteria);

    // Fetch ALL transactions from QBO
    const transactionsResult = await qboService.fetchAllTransactions();
    
    if (!transactionsResult || !transactionsResult.BatchItemResponse) {
      return res.status(500).json({ 
        error: "Failed to fetch transactions from QBO" 
      });
    }

    // Process the batch response
    const batchResponses = transactionsResult.BatchItemResponse;
    
    // Look for invoices in the response
    let foundInvoice = null;
    
    for (const batchResponse of batchResponses) {
      // Check if this batch contains invoices
      if (batchResponse.bId === "invoices" && 
          batchResponse.QueryResponse && 
          batchResponse.QueryResponse.Invoice) {
        
        const invoices = batchResponse.QueryResponse.Invoice;
        
        // Search through all invoices
        foundInvoice = invoices.find(invoice => {
          // Match by invoice number (DocNumber)
          if (invoice.DocNumber === searchCriteria.invoiceNumber) {
            console.log(`Found exact match by DocNumber: ${invoice.DocNumber}`);
            return true;
          }
          
          // Match by date and amount (fuzzy match)
          const invoiceDate = invoice.TxnDate;
          const invoiceTotal = invoice.TotalAmt;
          
          // Check if date matches (format might differ)
          if (invoiceDate && searchCriteria.invoiceDate) {
            const qboDate = new Date(invoiceDate).toISOString().split('T')[0];
            const parsedDate = new Date(searchCriteria.invoiceDate).toISOString().split('T')[0];
            
            // Check if amounts are close (within 1 dollar for rounding differences)
            const amountDiff = Math.abs(invoiceTotal - searchCriteria.grossAmount);
            
            if (qboDate === parsedDate && amountDiff <= 1) {
              console.log(`Found match by date and amount: Date=${invoiceDate}, Amount=${invoiceTotal}`);
              return true;
            }
          }
          
          return false;
        });
        
        if (foundInvoice) break;
      }
    }

    // Prepare response
    if (foundInvoice) {
      // Get payment status
      const isPaid = foundInvoice.Balance === 0 || foundInvoice.Balance === "0";
      
      // Find related payments
      let relatedPayments = [];
      for (const batchResponse of batchResponses) {
        if (batchResponse.bId === "payments" && 
            batchResponse.QueryResponse && 
            batchResponse.QueryResponse.Payment) {
          
          const payments = batchResponse.QueryResponse.Payment;
          relatedPayments = payments.filter(payment => {
            return payment.LinkedTxn && 
                   payment.LinkedTxn.some(link => link.TxnId === foundInvoice.Id);
          });
        }
      }

      res.json({
        message: "Invoice found in QBO",
        status: isPaid ? "PAID" : "UNPAID",
        invoice: {
          id: foundInvoice.Id,
          docNumber: foundInvoice.DocNumber,
          txnDate: foundInvoice.TxnDate,
          dueDate: foundInvoice.DueDate,
          customer: foundInvoice.CustomerRef?.name,
          totalAmount: foundInvoice.TotalAmt,
          balance: foundInvoice.Balance,
          currency: foundInvoice.CurrencyRef?.value,
          status: isPaid ? "PAID" : "UNPAID",
          createdTime: foundInvoice.MetaData?.CreateTime
        },
        relatedPayments: relatedPayments.map(payment => ({
          id: payment.Id,
          txnDate: payment.TxnDate,
          totalAmount: payment.TotalAmt,
          paymentType: payment.PaymentType
        })),
        parsedInvoiceData: searchCriteria,
        matchConfidence: "HIGH"
      });
    } else {
      res.json({
        message: "Invoice NOT found in QBO",
        status: "NOT_FOUND",
        parsedInvoiceData: searchCriteria,
        searchPerformed: {
          invoicesSearched: batchResponses.find(b => b.bId === "invoices")?.QueryResponse?.Invoice?.length || 0,
          transactionsSearched: batchResponses.length
        },
        suggestion: "This invoice might not exist in QuickBooks or has different details."
      });
    }

  } catch (err) {
    console.error("Error searching for invoice:", err.response?.data || err.message);
    res.status(500).json({ 
      error: err.response?.data || err.message,
      message: "Failed to search for invoice in QBO" 
    });
  }
};

module.exports = { searchInvoiceInTransactions };