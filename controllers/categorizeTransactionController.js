const qboService = require('../services/qboService');

/**
 * Categorize bank transactions and invoices in QuickBooks
 * This endpoint accepts transaction IDs and category/account information,
 * then updates the transactions with the specified category
 */
const categorizeTransactions = async (req, res) => {
  try {
    const { transactions, category } = req.body;

    // Validate input
    if (!transactions || !Array.isArray(transactions) || transactions.length === 0) {
      return res.status(400).json({
        error: "Invalid request. Please provide an array of transactions to categorize."
      });
    }

    if (!category || !category.accountId || !category.accountName) {
      return res.status(400).json({
        error: "Invalid request. Please provide category with accountId and accountName."
      });
    }

    console.log("Categorizing transactions:", {
      count: transactions.length,
      category: category
    });

    // Fetch all accounts to validate the category account
    const accountsResponse = await qboService.fetchAccounts();
    const accounts = accountsResponse?.QueryResponse?.Account || [];
    
    const categoryAccount = accounts.find(acc => 
      acc.Id === category.accountId.toString() || 
      acc.Name === category.accountName
    );

    if (!categoryAccount) {
      return res.status(400).json({
        error: "Category account not found in QuickBooks",
        providedCategory: category,
        suggestion: "Use /api/accounts endpoint to get list of available accounts"
      });
    }

    const results = [];
    const errors = [];

    // Process each transaction
    for (const transaction of transactions) {
      try {
        if (!transaction.transactionType || !transaction.transactionId) {
          errors.push({
            transaction,
            error: "Missing transactionType or transactionId"
          });
          continue;
        }

        console.log(`Categorizing ${transaction.transactionType} ${transaction.transactionId}`);

        // Update the transaction category
        const updateResult = await qboService.updateTransactionCategory(
          transaction.transactionType,
          transaction.transactionId,
          categoryAccount.Id,
          categoryAccount.Name
        );

        results.push({
          transactionId: transaction.transactionId,
          transactionType: transaction.transactionType,
          status: "SUCCESS",
          category: {
            accountId: categoryAccount.Id,
            accountName: categoryAccount.Name
          },
          updatedTransaction: updateResult
        });

      } catch (error) {
        console.error(`Error categorizing transaction ${transaction.transactionId}:`, error.message);
        errors.push({
          transaction,
          error: error.response?.data || error.message
        });
      }
    }

    // Prepare response
    const response = {
      message: `Categorized ${results.length} transaction(s) successfully`,
      successCount: results.length,
      errorCount: errors.length,
      results: results,
      category: {
        accountId: categoryAccount.Id,
        accountName: categoryAccount.Name,
        accountType: categoryAccount.AccountType
      }
    };

    if (errors.length > 0) {
      response.errors = errors;
      res.status(207).json(response); // 207 Multi-Status for partial success
    } else {
      res.json(response);
    }

  } catch (error) {
    console.error("Error categorizing transactions:", error.response?.data || error.message);
    res.status(500).json({
      error: error.response?.data || error.message,
      message: "Failed to categorize transactions"
    });
  }
};

/**
 * Get all available accounts for categorization
 */
const getAccounts = async (req, res) => {
  try {
    const accountsResponse = await qboService.fetchAccounts();
    const accounts = accountsResponse?.QueryResponse?.Account || [];

    // Filter to expense and income accounts (most relevant for categorization)
    const relevantAccounts = accounts.filter(acc => 
      acc.AccountType === "Expense" || 
      acc.AccountType === "Income" ||
      acc.AccountType === "Cost of Goods Sold" ||
      acc.AccountType === "Other Expense" ||
      acc.AccountType === "Other Income"
    );

    res.json({
      message: "Accounts retrieved successfully",
      totalAccounts: accounts.length,
      relevantAccounts: relevantAccounts.length,
      accounts: accounts.map(acc => ({
        id: acc.Id,
        name: acc.Name,
        accountType: acc.AccountType,
        accountSubType: acc.AccountSubType,
        fullyQualifiedName: acc.FullyQualifiedName
      })),
      relevantAccountsOnly: relevantAccounts.map(acc => ({
        id: acc.Id,
        name: acc.Name,
        accountType: acc.AccountType,
        accountSubType: acc.AccountSubType,
        fullyQualifiedName: acc.FullyQualifiedName
      }))
    });

  } catch (error) {
    console.error("Error fetching accounts:", error.response?.data || error.message);
    res.status(500).json({
      error: error.response?.data || error.message,
      message: "Failed to fetch accounts"
    });
  }
};

module.exports = { categorizeTransactions, getAccounts };

