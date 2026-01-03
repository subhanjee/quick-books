

const qboService = require('../services/qboService');

// const createInvoiceFromParsedData = async (req, res) => {
//   try {
//     // Get the parsed invoice JSON from request body
//     const parsedInvoice = req.body;
    
//     if (!parsedInvoice || !parsedInvoice.details || !parsedInvoice.details.customFields) {
//       return res.status(400).json({ 
//         error: "Invalid request. Please provide parsed invoice data." 
//       });
//     }

//     const customFields = parsedInvoice.details.customFields;
//     const rawText = parsedInvoice.details.rawText || '';
    
//     // Extract and validate required data
//     if (!customFields.invoice_number) {
//       return res.status(400).json({ 
//         error: "Missing required field: invoice_number" 
//       });
//     }

//     // Parse amounts
//     let grossAmount = 0;
//     let taxAmount = 0;
//     let netAmount = 0;
    
//     try {
//       if (customFields.gross_amount) {
//         grossAmount = parseFloat(customFields.gross_amount.replace(/[^0-9.-]+/g, ''));
//       }
//       if (customFields.vat) {
//         taxAmount = parseFloat(customFields.vat.replace(/[^0-9.-]+/g, ''));
//       }
//       if (customFields.net_amount) {
//         netAmount = parseFloat(customFields.net_amount.replace(/[^0-9.-]+/g, ''));
//       }
//     } catch (error) {
//       console.log("Warning: Could not parse amounts:", error.message);
//     }

//     // Parse line items from raw text
//     const lineItems = qboService.parseLineItemsFromRawText(rawText);
    
//     // If no line items found, try to create from service description
//     let finalLineItems = lineItems;
//     if (lineItems.length === 0 && customFields.service_or_product && grossAmount > 0) {
//       finalLineItems = [{
//         description: customFields.service_or_product,
//         amount: grossAmount,
//         unitPrice: grossAmount,
//         quantity: 1
//       }];
//     }

//     // Calculate total from line items if available
//     const calculatedTotal = finalLineItems.reduce((sum, item) => sum + item.amount, 0);
//     if (calculatedTotal > 0 && grossAmount === 0) {
//       grossAmount = calculatedTotal;
//     }

//     // Get invoice date
//     let invoiceDate = customFields.date;
//     if (!invoiceDate) {
//       // Try to extract date from raw text
//       const dateMatch = rawText.match(/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/);
//       if (dateMatch) {
//         invoiceDate = formatDate(dateMatch[0]);
//       } else {
//         invoiceDate = new Date().toISOString().split('T')[0];
//       }
//     }

//     // Clean invoice number
//     const invoiceNumber = customFields.invoice_number.replace('#', '').trim();
    
//     // Build customer memo from bank details
//     let customerMemo = '';
//     if (customFields.bank_name && customFields.account_name) {
//       customerMemo = `Payment via ${customFields.bank_name}. Account: ${customFields.account_name}`;
//       if (customFields.account_no) {
//         customerMemo += ` (${customFields.account_no})`;
//       }
//     }

//     // Build private note
//     let privateNote = 'Created from parsed invoice';
//     if (parsedInvoice.s3_file_path) {
//       privateNote += `. PDF: ${parsedInvoice.s3_file_path}`;
//     }
//     if (customFields.supplier) {
//       privateNote += ` | Supplier: ${customFields.supplier}`;
//     }

//     // Prepare complete invoice data for QBO
//     const invoiceData = {
//       invoiceNumber: invoiceNumber,
//       invoiceDate: invoiceDate,
//       grossAmount: grossAmount,
//       taxAmount: taxAmount,
//       netAmount: netAmount,
//       currency: customFields.currency || "USD",
//       lineItems: finalLineItems,
//       serviceDescription: customFields.service_or_product || "Services",
//       customerMemo: customerMemo,
//       privateNote: privateNote
//     };

//     console.log("Creating QBO invoice with extracted data:", {
//       invoiceNumber: invoiceNumber,
//       date: invoiceDate,
//       lineItemsCount: finalLineItems.length,
//       totalAmount: grossAmount,
//       currency: invoiceData.currency
//     });

//     // Create invoice in QBO
//     const result = await qboService.createInvoiceInQBO(invoiceData);

//     // Format response
//     const response = {
//       message: "Invoice created successfully in QBO",
//       qboInvoiceId: result.Invoice?.Id,
//       qboDocNumber: result.Invoice?.DocNumber || invoiceNumber,
//       details: {
//         invoiceNumber: invoiceNumber,
//         lineItems: finalLineItems.length,
//         subtotal: finalLineItems.reduce((sum, item) => sum + item.amount, 0),
//         tax: taxAmount,
//         total: grossAmount,
//         currency: invoiceData.currency,
//         date: invoiceDate,
//         status: "CREATED",
//         qboResponse: {
//           id: result.Invoice?.Id,
//           syncToken: result.Invoice?.SyncToken,
//           createTime: result.Invoice?.MetaData?.CreateTime,
//           totalAmount: result.Invoice?.TotalAmt,
//           balance: result.Invoice?.Balance
//         }
//       },
//       parsedData: {
//         originalInvoiceNumber: customFields.invoice_number,
//         supplier: customFields.supplier,
//         s3Path: parsedInvoice.s3_file_path,
//         lineItemsParsed: lineItems.length
//       }
//     };

//     res.status(201).json(response);

//   } catch (err) {
//     console.error("Error creating invoice in QBO:", err.message);
    
//     // Log detailed error for debugging
//     if (err.response && err.response.data) {
//       console.error("QBO API Error Details:", JSON.stringify(err.response.data, null, 2));
//     }

//     let errorMessage = "Failed to create invoice in QBO";
//     let errorDetails = err.response?.data || err.message;
    
//     if (err.response && err.response.data && err.response.data.Fault) {
//       const fault = err.response.data.Fault;
//       errorMessage = `QBO Error: ${fault.Error?.[0]?.Message || "Unknown error"}`;
//       errorDetails = fault.Error?.[0]?.Detail || errorDetails;
//     }

//     res.status(500).json({ 
//       error: errorMessage,
//       details: errorDetails
//     });
//   }
// };




const createInvoiceFromParsedData = async (req, res) => {
  try {
    // Get the parsed invoice JSON from request body
    const parsedInvoice = req.body;
    
    if (!parsedInvoice || !parsedInvoice.details || !parsedInvoice.details.customFields) {
      return res.status(400).json({ 
        error: "Invalid request. Please provide parsed invoice data." 
      });
    }

    const customFields = parsedInvoice.details.customFields;
    
    // STEP 1: SEARCH FOR EXISTING INVOICE (Same logic as searchController.js)
    
    // Extract search criteria from parsed invoice
    const searchCriteria = {
      invoiceNumber: customFields.invoice_number?.replace('#', '').trim(),
      invoiceDate: customFields.date,
      netAmount: customFields.net_amount ? parseFloat(customFields.net_amount.replace(/[^0-9.-]+/g, '')) : 0,
      grossAmount: customFields.gross_amount ? parseFloat(customFields.gross_amount.replace(/[^0-9.-]+/g, '')) : 0,
      supplier: customFields.supplier
    };

    console.log("First searching for existing invoice with criteria:", searchCriteria);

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

    // STEP 2: IF INVOICE FOUND, RETURN IT (Don't create)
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

      return res.json({
        message: "Invoice already exists in QBO",
        status: isPaid ? "PAID" : "UNPAID",
        action: "SKIPPED_CREATION",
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
    }

    // STEP 3: IF INVOICE NOT FOUND, CREATE IT (Original logic)
    console.log("Invoice not found. Proceeding with creation...");
    
    const rawText = parsedInvoice.details.rawText || '';
    
    // Extract and validate required data
    if (!customFields.invoice_number) {
      return res.status(400).json({ 
        error: "Missing required field: invoice_number" 
      });
    }

    // Parse amounts
    let grossAmount = searchCriteria.grossAmount || 0;
    let taxAmount = customFields.vat ? parseFloat(customFields.vat.replace(/[^0-9.-]+/g, '')) : 0;
    let netAmount = searchCriteria.netAmount || 0;

    // Parse line items from raw text
    const lineItems = qboService.parseLineItemsFromRawText(rawText);
    
    // If no line items found, try to create from service description
    let finalLineItems = lineItems;
    if (lineItems.length === 0 && customFields.service_or_product && grossAmount > 0) {
      finalLineItems = [{
        description: customFields.service_or_product,
        amount: grossAmount,
        unitPrice: grossAmount,
        quantity: 1
      }];
    }

    // Calculate total from line items if available
    const calculatedTotal = finalLineItems.reduce((sum, item) => sum + item.amount, 0);
    if (calculatedTotal > 0 && grossAmount === 0) {
      grossAmount = calculatedTotal;
    }

    // Get invoice date
    let invoiceDate = customFields.date;
    if (!invoiceDate) {
      // Try to extract date from raw text
      const dateMatch = rawText.match(/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/);
      if (dateMatch) {
        invoiceDate = formatDate(dateMatch[0]);
      } else {
        invoiceDate = new Date().toISOString().split('T')[0];
      }
    }

    // Clean invoice number
    const invoiceNumber = searchCriteria.invoiceNumber;
    
    // Build customer memo from bank details
    let customerMemo = '';
    if (customFields.bank_name && customFields.account_name) {
      customerMemo = `Payment via ${customFields.bank_name}. Account: ${customFields.account_name}`;
      if (customFields.account_no) {
        customerMemo += ` (${customFields.account_no})`;
      }
    }

    // Build private note
    let privateNote = 'Created from parsed invoice';
    if (parsedInvoice.s3_file_path) {
      privateNote += `. PDF: ${parsedInvoice.s3_file_path}`;
    }
    if (customFields.supplier) {
      privateNote += ` | Supplier: ${customFields.supplier}`;
    }

    // Prepare complete invoice data for QBO
    const invoiceData = {
      invoiceNumber: invoiceNumber,
      invoiceDate: invoiceDate,
      grossAmount: grossAmount,
      taxAmount: taxAmount,
      netAmount: netAmount,
      currency: customFields.currency || "USD",
      lineItems: finalLineItems,
      serviceDescription: customFields.service_or_product || "Services",
      customerMemo: customerMemo,
      privateNote: privateNote
    };

    console.log("Creating QBO invoice with extracted data:", {
      invoiceNumber: invoiceNumber,
      date: invoiceDate,
      lineItemsCount: finalLineItems.length,
      totalAmount: grossAmount,
      currency: invoiceData.currency
    });

    // Create invoice in QBO
    const result = await qboService.createInvoiceInQBO(invoiceData);

    // Format response
    const response = {
      message: "Invoice created successfully in QBO",
      action: "CREATED",
      qboInvoiceId: result.Invoice?.Id,
      qboDocNumber: result.Invoice?.DocNumber || invoiceNumber,
      details: {
        invoiceNumber: invoiceNumber,
        lineItems: finalLineItems.length,
        subtotal: finalLineItems.reduce((sum, item) => sum + item.amount, 0),
        tax: taxAmount,
        total: grossAmount,
        currency: invoiceData.currency,
        date: invoiceDate,
        status: "CREATED",
        qboResponse: {
          id: result.Invoice?.Id,
          syncToken: result.Invoice?.SyncToken,
          createTime: result.Invoice?.MetaData?.CreateTime,
          totalAmount: result.Invoice?.TotalAmt,
          balance: result.Invoice?.Balance
        }
      },
      parsedData: {
        originalInvoiceNumber: customFields.invoice_number,
        supplier: customFields.supplier,
        s3Path: parsedInvoice.s3_file_path,
        lineItemsParsed: lineItems.length
      },
      searchPerformed: {
        status: "NOT_FOUND",
        criteria: searchCriteria
      }
    };

    res.status(201).json(response);

  } catch (err) {
    console.error("Error in createInvoiceFromParsedData:", err.message);
    
    // Log detailed error for debugging
    if (err.response && err.response.data) {
      console.error("QBO API Error Details:", JSON.stringify(err.response.data, null, 2));
    }

    let errorMessage = "Failed to process invoice";
    let errorDetails = err.response?.data || err.message;
    
    if (err.response && err.response.data && err.response.data.Fault) {
      const fault = err.response.data.Fault;
      errorMessage = `QBO Error: ${fault.Error?.[0]?.Message || "Unknown error"}`;
      errorDetails = fault.Error?.[0]?.Detail || errorDetails;
    }

    res.status(500).json({ 
      error: errorMessage,
      details: errorDetails
    });
  }
};

// Helper function to format date
function formatDate(dateStr) {
  try {
    // Handle various date formats: dd/mm/yyyy, mm/dd/yyyy, etc.
    const parts = dateStr.split(/[\/\-]/);
    if (parts.length === 3) {
      let day, month, year;
      
      if (parts[0].length === 4) {
        // yyyy-mm-dd format
        year = parts[0];
        month = parts[1];
        day = parts[2];
      } else {
        // Assume dd/mm/yyyy or mm/dd/yyyy
        if (parseInt(parts[0]) > 12) {
          // dd/mm/yyyy
          day = parts[0];
          month = parts[1];
          year = parts[2];
        } else {
          // mm/dd/yyyy
          month = parts[0];
          day = parts[1];
          year = parts[2];
        }
      }
      
      // Ensure 4-digit year
      if (year.length === 2) {
        year = '20' + year;
      }
      
      // Format as YYYY-MM-DD
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  } catch (error) {
    console.log("Could not parse date:", dateStr, error.message);
  }
  
  // Return today's date as fallback
  return new Date().toISOString().split('T')[0];
}

module.exports = { createInvoiceFromParsedData };