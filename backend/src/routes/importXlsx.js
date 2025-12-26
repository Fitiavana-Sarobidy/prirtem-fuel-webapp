const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const { pool } = require("../../db/pool");
const { requireRole } = require("../middleware/auth");
const { detectCategoryName, parseStockCardSheet, sha1 } = require("../services/importXlsx");
const { applyMovement } = require("../services/stock");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const router = express.Router();

router.post("/xlsx", requireRole(["LOGISTIQUE"]), upload.single("file"), async (req, res, next) => {
  const client = await pool.connect();
  try {
    if (!req.file) return res.status(400).json({ message:"Missing file" });
    const filename = req.file.originalname || "import.xlsx";
    const categoryName = detectCategoryName(filename);

    await client.query("BEGIN");

    let category_id = null;
    if (categoryName) {
      const slug = categoryName.toLowerCase()
        .normalize("NFD").replace(/\p{Diacritic}/gu,"")
        .replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g,"");
      const cat = await client.query(
        `INSERT INTO categories(name, slug) VALUES($1,$2)
         ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name
         RETURNING id`,
        [categoryName, slug]
      );
      category_id = cat.rows[0].id;
    }

    const wb = XLSX.read(req.file.buffer, { type: "buffer", cellDates: true });
    const sheets = wb.SheetNames;

    const stats = {
      filename,
      categoryName,
      sheets: sheets.length,
      items_upserted: 0,
      suppliers_upserted: 0,
      movements_inserted: 0,
      movements_skipped_duplicates: 0,
      errors: [],
    };

    for (const sheetName of sheets) {
      const ws = wb.Sheets[sheetName];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });

      const parsed = parseStockCardSheet(aoa, sheetName);
      if (parsed.errors.length) {
        stats.errors.push({ sheet: sheetName, errors: parsed.errors });
        continue;
      }

      const itemName = parsed.article || sheetName;
      const itemRef = parsed.reference || null;

      // Upsert item robuste (gère les 2 contraintes uniques: (category_id,name) et (category_id,reference))
let itemRow = null;

const refClean = (itemRef && String(itemRef).trim()) ? String(itemRef).trim() : null;
const nameClean = (itemName && String(itemName).trim()) ? String(itemName).trim() : sheetName;

// 1) Cherche par référence si dispo
if (refClean) {
  const found = await client.query(
    `SELECT * FROM items WHERE category_id IS NOT DISTINCT FROM $1 AND reference=$2 LIMIT 1`,
    [category_id, refClean]
  );
  if (found.rowCount) itemRow = found.rows[0];
}

// 2) Sinon cherche par nom
if (!itemRow) {
  const found = await client.query(
    `SELECT * FROM items WHERE category_id IS NOT DISTINCT FROM $1 AND name=$2 LIMIT 1`,
    [category_id, nameClean]
  );
  if (found.rowCount) itemRow = found.rows[0];
}

// 3) Update ou insert
if (itemRow) {
  try {
    const up = await client.query(
      `UPDATE items
       SET name=$2,
           description=COALESCE($3, description),
           reference=COALESCE($4, reference)
       WHERE id=$1
       RETURNING *`,
      [itemRow.id, nameClean, parsed.description || null, refClean]
    );
    itemRow = up.rows[0];
  } catch (e) {
    // Si conflit sur référence, update sans toucher reference
    if (e.code === "23505") {
      const up = await client.query(
        `UPDATE items
         SET name=$2,
             description=COALESCE($3, description)
         WHERE id=$1
         RETURNING *`,
        [itemRow.id, nameClean, parsed.description || null]
      );
      itemRow = up.rows[0];
    } else {
      throw e;
    }
  }
} else {
  try {
    const ins = await client.query(
      `INSERT INTO items(category_id, name, reference, description)
       VALUES($1,$2,$3,$4)
       RETURNING *`,
      [category_id, nameClean, refClean, parsed.description || null]
    );
    itemRow = ins.rows[0];
  } catch (e) {
    if (e.code === "23505") {
      // si doublon, re-select
      const byName = await client.query(
        `SELECT * FROM items WHERE category_id IS NOT DISTINCT FROM $1 AND name=$2 LIMIT 1`,
        [category_id, nameClean]
      );
      if (byName.rowCount) itemRow = byName.rows[0];
      else if (refClean) {
        const byRef = await client.query(
          `SELECT * FROM items WHERE category_id IS NOT DISTINCT FROM $1 AND reference=$2 LIMIT 1`,
          [category_id, refClean]
        );
        if (byRef.rowCount) itemRow = byRef.rows[0];
      }
      if (!itemRow) throw e;
    } else {
      throw e;
    }
  }
}

stats.items_upserted += 1;


      // Entries
      for (const e of parsed.entries) {
        if (!e.date) continue;
        let supplier_id = null;
        if (e.supplier && typeof e.supplier === "string" && e.supplier.trim() && e.supplier.trim().toUpperCase() !== "TOTAL") {
          const s = await client.query(
            `INSERT INTO suppliers(name) VALUES($1)
             ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name
             RETURNING id`,
            [e.supplier.trim()]
          );
          supplier_id = s.rows[0].id;
          stats.suppliers_upserted += 1;
        }

        const computedAmount = (Number.isFinite(e.amount) ? Math.round(e.amount) :
          (Number.isFinite(e.pu) ? Math.round(e.pu * e.qty) : null));
        const unitPrice = Number.isFinite(e.pu) ? Math.round(e.pu) : null;

        const source_hash = sha1([filename, sheetName, "IN", e.date, e.qty, unitPrice, e.supplier, e.ref_be].join("|"));
        try {
          await applyMovement(client, {
            item_id: itemRow.id,
            movement_type: "IN",
            movement_date: e.date,
            quantity: e.qty,
            unit: e.unit || "Unité",
            unit_price: unitPrice,
            amount: computedAmount,
            supplier_id,
            ref_be: e.ref_be || null,
            created_by: req.user.id,
            source_hash,
          });
          stats.movements_inserted += 1;
        } catch (err) {
          // duplicate?
          if (String(err.message || "").includes("duplicate key") || err.code === "23505") {
            stats.movements_skipped_duplicates += 1;
          } else {
            stats.errors.push({ sheet: sheetName, type:"IN", rowIndex: e.rowIndex, message: err.message });
          }
        }
      }

      // Exits
      for (const o of parsed.exits) {
        if (!o.date) continue;
        const computedAmount = (Number.isFinite(o.amount) ? Math.round(o.amount) :
          (Number.isFinite(o.pu) ? Math.round(o.pu * o.qty) : null));
        const unitPrice = Number.isFinite(o.pu) ? Math.round(o.pu) : null;

        const source_hash = sha1([filename, sheetName, "OUT", o.date, o.qty, unitPrice, o.beneficiary, o.ref_bs].join("|"));
        try {
          await applyMovement(client, {
            item_id: itemRow.id,
            movement_type: "OUT",
            movement_date: o.date,
            quantity: o.qty,
            unit: "Unité",
            unit_price: unitPrice,
            amount: computedAmount,
            beneficiary: (o.beneficiary && typeof o.beneficiary === "string") ? o.beneficiary.trim() : null,
            ref_bs: o.ref_bs || null,
            created_by: req.user.id,
            source_hash,
          });
          stats.movements_inserted += 1;
        } catch (err) {
          if (String(err.message || "").includes("duplicate key") || err.code === "23505") {
            stats.movements_skipped_duplicates += 1;
          } else {
            stats.errors.push({ sheet: sheetName, type:"OUT", rowIndex: o.rowIndex, message: err.message });
          }
        }
      }
    }

    await client.query("COMMIT");
    res.json(stats);
  } catch (e) {
    await client.query("ROLLBACK");
    next(e);
  } finally {
    client.release();
  }
});

module.exports = router;
