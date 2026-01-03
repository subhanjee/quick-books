// const axios = require('axios');

// const postRequest = async (url, data, headers = {}) => {
//   try {
//     const response = await axios.post(url, data, { headers });
//     return response.data;
//   } catch (error) {
//     console.error('Request error:', error.response?.data || error.message);
//     throw error;
//   }
// };

// const getRequest = async (url, headers = {}) => {
//   try {
//     const response = await axios.get(url, { headers });
//     return response.data;
//   } catch (error) {
//     console.error('Request error:', error.response?.data || error.message);
//     throw error;
//   }
// };

// module.exports = { postRequest, getRequest };




const axios = require('axios');

const postRequest = async (url, data, headers = {}) => {
  try {
    const response = await axios.post(url, data, { headers });
    return response.data;
  } catch (error) {
    console.error('POST Request error:', error.response?.data || error.message);
    throw error;
  }
};

const getRequest = async (url, headers = {}) => {
  try {
    const response = await axios.get(url, { headers });
    return response.data;
  } catch (error) {
    console.error('GET Request error:', error.response?.data || error.message);
    throw error;
  }
};

module.exports = { postRequest, getRequest };
