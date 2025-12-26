const express = require("express");
const { getInventory } = require("../services/stock");

const router = express.Router();

router.get("/", async (req, res, next) => {
  try {
    const rows = await getInventory({
      q: req.query.q ? String(req.query.q) : null,
      category_id: req.query.category_id ? Number(req.query.category_id) : null,
      low_stock: req.query.low_stock ? String(req.query.low_stock) : null,
    });
    res.json(rows);
  } catch (e) { next(e); }
});

module.exports = router;
