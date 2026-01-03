// C:\Users\anil\Desktop\Anil\CustomCode\qbo-node-app\controllers\payInvoiceController.js

const qboService = require('../services/qboService');
const { searchInvoiceInTransactions } = require('./searchController');

const payInvoiceFromParsedData = async (req, res) => {
  try {
    // Get the parsed invoice JSON from request body (same format as search)
    const parsedInvoice = req.body;

    if (!parsedInvoice || !parsedInvoice.details || !parsedInvoice.details.customFields) {
      return res.status(400).json({
        error: "Invalid request. Please provide parsed invoice data."
      });
    }

    console.log("Step 1: Searching for invoice to pay...");

    // STEP 1: Use existing search function to find the invoice
    const searchResult = await searchInvoiceInQBO(parsedInvoice);

    if (!searchResult || searchResult.status === "NOT_FOUND") {
      return res.status(404).json({
        message: "Invoice NOT found in QBO",
        status: "NOT_FOUND",
        parsedInvoiceData: {
          invoiceNumber: parsedInvoice.details.customFields.invoice_number?.replace('#', ''),
          date: parsedInvoice.details.customFields.date,
          amount: parsedInvoice.details.customFields.gross_amount
        },
        suggestion: "Create the invoice first using /invoice/create endpoint"
      });
    }

    // STEP 2: Check if invoice is already PAID
    if (searchResult.status === "PAID" || searchResult.invoice.status === "PAID") {
      return res.status(200).json({
        message: "Invoice is already PAID",
        status: "ALREADY_PAID",
        invoice: {
          id: searchResult.invoice.id,
          docNumber: searchResult.invoice.docNumber,
          totalAmount: searchResult.invoice.totalAmount,
          balance: searchResult.invoice.balance,
          status: "PAID",
          createdTime: searchResult.invoice.createdTime
        },
        relatedPayments: searchResult.relatedPayments || []
      });
    }

    // STEP 3: Invoice is UNPAID - Proceed with payment
    console.log(`Invoice ${searchResult.invoice.id} is UNPAID. Creating payment...`);

    const invoiceId = searchResult.invoice.id;
    const amountToPay = searchResult.invoice.totalAmount || searchResult.invoice.balance;

    // STEP 4: Create payment using the exact QBO API format you provided
    const paymentData = {
      invoiceId: invoiceId,
      amount: amountToPay,
      customerId: "1" // Default customer (Amy's Bird Sanctuary)
    };

    console.log(`Creating payment for invoice ${invoiceId}, amount: ${amountToPay}`);

    const paymentResult = await qboService.createPaymentInQBO(paymentData);

    // STEP 5: Format response
    const response = {
      message: "Payment created successfully",
      status: "PAID",
      invoice: {
        id: searchResult.invoice.id,
        docNumber: searchResult.invoice.docNumber,
        previousBalance: searchResult.invoice.balance,
        amountPaid: amountToPay,
        newBalance: 0,
        status: "PAID"
      },
      payment: {
        id: paymentResult.Payment?.Id,
        txnDate: paymentResult.Payment?.TxnDate,
        totalAmount: paymentResult.Payment?.TotalAmt,
        createdTime: paymentResult.Payment?.MetaData?.CreateTime
      },
      details: {
        invoiceSearched: searchResult.parsedInvoiceData.invoiceNumber,
        amountPaid: amountToPay,
        paymentMethod: "QBO Payment",
        paymentLinkedToInvoice: invoiceId
      }
    };

    res.status(201).json(response);

  } catch (err) {
    console.error("Error in pay invoice process:", err.message);

    let errorMessage = "Failed to process payment";
    let errorDetails = err.response?.data || err.message;

    if (err.response && err.response.data && err.response.data.Fault) {
      const fault = err.response.data.Fault;
      errorMessage = `QBO Error: ${fault.Error?.[0]?.Message || "Unknown error"}`;
    }

    res.status(500).json({
      error: errorMessage,
      details: errorDetails
    });
  }
};

// Helper function to search invoice (copied from your searchController logic)
async function searchInvoiceInQBO(parsedInvoice) {
  try {
    const customFields = parsedInvoice.details.customFields;
    
    // Extract search criteria
    const searchCriteria = {
      invoiceNumber: customFields.invoice_number?.replace('#', ''),
      invoiceDate: customFields.date,
      netAmount: parseFloat(customFields.net_amount?.split(' ')[0]),
      grossAmount: parseFloat(customFields.gross_amount?.split(' ')[0]),
      supplier: customFields.supplier
    };

    // Fetch ALL transactions from QBO
    const transactionsResult = await qboService.fetchAllTransactions();
    
    if (!transactionsResult || !transactionsResult.BatchItemResponse) {
      return { status: "NOT_FOUND" };
    }

    // Process the batch response
    const batchResponses = transactionsResult.BatchItemResponse;
    
    // Look for invoices
    let foundInvoice = null;
    
    for (const batchResponse of batchResponses) {
      if (batchResponse.bId === "invoices" && 
          batchResponse.QueryResponse && 
          batchResponse.QueryResponse.Invoice) {
        
        const invoices = batchResponse.QueryResponse.Invoice;
        
        foundInvoice = invoices.find(invoice => {
          // Match by invoice number (DocNumber)
          if (invoice.DocNumber === searchCriteria.invoiceNumber) {
            return true;
          }
          
          // Match by date and amount
          if (invoice.TxnDate && searchCriteria.invoiceDate) {
            const qboDate = new Date(invoice.TxnDate).toISOString().split('T')[0];
            const parsedDate = new Date(searchCriteria.invoiceDate).toISOString().split('T')[0];
            
            const amountDiff = Math.abs(invoice.TotalAmt - searchCriteria.grossAmount);
            
            if (qboDate === parsedDate && amountDiff <= 1) {
              return true;
            }
          }
          
          return false;
        });
        
        if (foundInvoice) break;
      }
    }

    if (!foundInvoice) {
      return { 
        status: "NOT_FOUND",
        parsedInvoiceData: searchCriteria 
      };
    }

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

    return {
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
    };

  } catch (err) {
    console.error("Error searching for invoice:", err.message);
    return { status: "ERROR", error: err.message };
  }
}

module.exports = {
  payInvoiceFromParsedData
};