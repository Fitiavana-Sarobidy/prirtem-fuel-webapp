const express = require("express");
const ExcelJS = require("exceljs");
const { pool } = require("../../db/pool");
const { requireRole } = require("../middleware/auth");

const router = express.Router();

router.get("/inventory.csv", requireRole(["LOGISTIQUE","RAF"]), async (req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        c.name AS category,
        i.name,
        i.reference,
        i.unit,
        COALESCE(s.qty_on_hand,0) AS qty_on_hand,
        i.reorder_level
      FROM items i
      LEFT JOIN categories c ON c.id=i.category_id
      LEFT JOIN item_stock s ON s.item_id=i.id
      WHERE i.is_active=TRUE
      ORDER BY c.name NULLS LAST, i.name ASC
    `);

    const header = ["category","name","reference","unit","qty_on_hand","reorder_level"];
    const lines = [header.join(",")].concat(
      rows.map(r => header.map(h => JSON.stringify(r[h] ?? "")).join(","))
    ).join("\n");

    res.setHeader("Content-Type","text/csv; charset=utf-8");
    res.setHeader("Content-Disposition","attachment; filename=inventory.csv");
    res.send(lines);
  } catch (e) { next(e); }
});

router.get("/inventory.xlsx", requireRole(["LOGISTIQUE","RAF"]), async (req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        c.name AS category,
        i.name,
        i.reference,
        i.unit,
        COALESCE(s.qty_on_hand,0) AS qty_on_hand,
        i.reorder_level
      FROM items i
      LEFT JOIN categories c ON c.id=i.category_id
      LEFT JOIN item_stock s ON s.item_id=i.id
      WHERE i.is_active=TRUE
      ORDER BY c.name NULLS LAST, i.name ASC
    `);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Inventory");
    ws.addRow(["Catégorie","Article","Référence","Unité","Stock","Seuil"]);
    rows.forEach(r => ws.addRow([r.category, r.name, r.reference, r.unit, Number(r.qty_on_hand), Number(r.reorder_level)]));
    ws.columns.forEach(col => col.width = Math.min(40, Math.max(12, ...col.values.map(v => String(v ?? "").length))));

    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition","attachment; filename=inventory.xlsx");
    await wb.xlsx.write(res);
    res.end();
  } catch (e) { next(e); }
});

module.exports = router;
