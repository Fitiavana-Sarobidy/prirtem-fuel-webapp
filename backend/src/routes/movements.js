const express = require("express");
const { z } = require("zod");
const { pool } = require("../../db/pool");
const { requireRole } = require("../middleware/auth");
const { applyMovement } = require("../services/stock");

const router = express.Router();

router.get("/", async (req, res, next) => {
  try {
    const { type, item_id, date_from, date_to, q } = req.query;
    const params = [];
    let where = "WHERE 1=1";

    if (type) { params.push(type); where += ` AND m.movement_type=$${params.length}`; }
    if (item_id) { params.push(Number(item_id)); where += ` AND m.item_id=$${params.length}`; }
    if (date_from) { params.push(String(date_from)); where += ` AND m.movement_date >= $${params.length}`; }
    if (date_to) { params.push(String(date_to)); where += ` AND m.movement_date <= $${params.length}`; }
    if (q) {
      params.push(`%${q}%`);
      where += ` AND (i.name ILIKE $${params.length} OR i.reference ILIKE $${params.length} OR m.beneficiary ILIKE $${params.length})`;
    }

    const { rows } = await pool.query(`
      SELECT m.*, i.name AS item_name, i.reference, c.name AS category_name, s.name AS supplier_name
      FROM stock_movements m
      JOIN items i ON i.id = m.item_id
      LEFT JOIN categories c ON c.id = i.category_id
      LEFT JOIN suppliers s ON s.id = m.supplier_id
      ${where}
      ORDER BY m.movement_date DESC, m.id DESC
      LIMIT 2000
    `, params);

    res.json(rows);
  } catch (e) { next(e); }
});

const inSchema = z.object({
  item_id: z.number(),
  movement_date: z.string().min(10),
  quantity: z.number().positive(),
  unit: z.string().min(1).optional(),
  unit_price: z.number().int().nonnegative().optional(),
  supplier_name: z.string().min(1).optional(),
  ref_be: z.string().optional().nullable(),
});

router.post("/in", requireRole(["LOGISTIQUE"]), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const body = inSchema.parse(req.body);
    await client.query("BEGIN");

    let supplier_id = null;
    if (body.supplier_name) {
      const up = await client.query(
        `INSERT INTO suppliers(name) VALUES($1)
         ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name
         RETURNING id`,
        [body.supplier_name]
      );
      supplier_id = up.rows[0].id;
    }

    const amount = (Number.isFinite(body.unit_price) ? Math.round(body.unit_price * body.quantity) : null);

    const mov = await applyMovement(client, {
      item_id: body.item_id,
      movement_type: "IN",
      movement_date: body.movement_date,
      quantity: body.quantity,
      unit: body.unit || "Unité",
      unit_price: Number.isFinite(body.unit_price) ? body.unit_price : null,
      amount,
      supplier_id,
      ref_be: body.ref_be || null,
      created_by: req.user.id
    });

    await client.query("COMMIT");
    res.status(201).json(mov);
  } catch (e) {
    await client.query("ROLLBACK");
    next(e);
  } finally {
    client.release();
  }
});

const outSchema = z.object({
  item_id: z.number(),
  movement_date: z.string().min(10),
  quantity: z.number().positive(),
  unit: z.string().min(1).optional(),
  unit_price: z.number().int().nonnegative().optional(),
  beneficiary: z.string().min(1),
  ref_bs: z.string().optional().nullable(),
});

router.post("/out", requireRole(["LOGISTIQUE"]), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const body = outSchema.parse(req.body);
    await client.query("BEGIN");

    const amount = (Number.isFinite(body.unit_price) ? Math.round(body.unit_price * body.quantity) : null);

    const mov = await applyMovement(client, {
      item_id: body.item_id,
      movement_type: "OUT",
      movement_date: body.movement_date,
      quantity: body.quantity,
      unit: body.unit || "Unité",
      unit_price: Number.isFinite(body.unit_price) ? body.unit_price : null,
      amount,
      beneficiary: body.beneficiary,
      ref_bs: body.ref_bs || null,
      created_by: req.user.id
    });

    await client.query("COMMIT");
    res.status(201).json(mov);
  } catch (e) {
    await client.query("ROLLBACK");
    next(e);
  } finally {
    client.release();
  }
});

module.exports = router;
