// import express from "express";
// import { searchBill } from "../controllers/searchBillController.js";

// const router = express.Router();

// router.post("/search-bill", searchBill);

// export default router;



const express = require('express');
const { searchBill } = require('../controllers/searchBillController');

const router = express.Router();
router.post("/search-bill", searchBill);

module.exports = router;
