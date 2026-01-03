// const { getAccessToken } = require('../services/authService');

// const tokenController = async (req, res) => {
//   try {
//     const token = await getAccessToken();
//     res.json({ access_token: token });
//   } catch (err) {
//     res.status(500).json({ error: err.message });
//   }
// };

// module.exports = { tokenController };

const { getAccessToken } = require('../services/authService');

const tokenController = async (req, res) => {
  try {
    const token = await getAccessToken();
    res.json({ access_token: token });
  } catch (err) {
    console.error("Error fetching access token:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data || err.message });
  }
};

module.exports = { tokenController };
