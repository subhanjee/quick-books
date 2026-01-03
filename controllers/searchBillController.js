import { queryQBO } from "../services/qboService.js";

export const searchBill = async (req, res) => {
  try {
    const parsed = req.body;

    if (!parsed || !parsed.details || !parsed.details.customFields) {
      return res.status(400).json({
        error: "Invalid request. Please provide parsed invoice data."
      });
    }

    const customFields = parsed.details.customFields;
    let invoiceNumber = customFields.invoice_number || "";

    // Remove # and trim
    invoiceNumber = invoiceNumber.replace("#", "").trim();

    // QBO Query
    const query = `SELECT * FROM Bill WHERE DocNumber = '${invoiceNumber}'`;
    const qboResponse = await queryQBO(query);

    const bills = qboResponse?.QueryResponse?.Bill || [];

    // ---------- NO BILL FOUND ----------
    if (bills.length === 0) {
      return res.json({
        status: "NOT_PRESENT",
        message: "Bill not found in QBO",
        invoiceNumber: invoiceNumber
      });
    }

    // ---------- BILL FOUND ----------
    const bill = bills[0];
    const balance = bill.Balance || 0;
    const isPaid = balance === 0;

    return res.json({
      status: isPaid ? "PAID" : "UNPAID",
      message: isPaid
        ? "Bill is present and fully paid"
        : "Bill is present but NOT paid",
      invoiceNumber: invoiceNumber,
      billDetails: {
        billId: bill.Id,
        vendorName: bill.VendorRef?.name || "",
        totalAmount: bill.TotalAmt,
        balance: bill.Balance,
        dueDate: bill.DueDate,
        txnDate: bill.TxnDate,
        privateNote: bill.PrivateNote || ""
      }
    });

  } catch (error) {
    console.error("Error searching bill:", error);
    return res.status(500).json({
      error: "Something went wrong while searching the bill",
      details: error.response?.data || error.message
    });
  }
};
