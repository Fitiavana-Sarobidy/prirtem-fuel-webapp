const express = require("express");
const { z } = require("zod");
const { pool } = require("../../db/pool");
const { requireRole } = require("../middleware/auth");

const router = express.Router();

router.get("/", async (req, res, next) => {
  try {
    const q = req.query.q ? String(req.query.q) : null;
    const category_id = req.query.category_id ? Number(req.query.category_id) : null;

    const params = [];
    let where = "WHERE i.is_active = TRUE";
    if (q) {
      params.push(`%${q}%`);
      where += ` AND (i.name ILIKE $${params.length} OR i.reference ILIKE $${params.length})`;
    }
    if (category_id) {
      params.push(category_id);
      where += ` AND i.category_id = $${params.length}`;
    }

    const { rows } = await pool.query(`
      SELECT i.*, c.name AS category_name
      FROM items i
      LEFT JOIN categories c ON c.id = i.category_id
      ${where}
      ORDER BY c.name NULLS LAST, i.name ASC
    `, params);

    res.json(rows);
  } catch (e) {
    next(e);
  }
});

router.get("/categories", async (req, res, next) => {
  try {
    const { rows } = await pool.query("SELECT id, name, slug FROM categories ORDER BY name ASC");
    res.json(rows);
  } catch (e) { next(e); }
});

const itemSchema = z.object({
  category_id: z.number().nullable().optional(),
  name: z.string().min(1),
  reference: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  unit: z.string().min(1).optional(),
  reorder_level: z.number().optional(),
  is_active: z.boolean().optional(),
});

router.post("/", requireRole(["LOGISTIQUE"]), async (req, res, next) => {
  try {
    const body = itemSchema.parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO items(category_id,name,reference,description,unit,reorder_level,is_active)
       VALUES($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [
        body.category_id ?? null,
        body.name,
        body.reference ?? null,
        body.description ?? null,
        body.unit || "Unité",
        body.reorder_level ?? 0,
        body.is_active ?? true
      ]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ message: "Item duplicate (name or reference already exists in category)" });
    next(e);
  }
});

router.put("/:id", requireRole(["LOGISTIQUE"]), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const body = itemSchema.partial().parse(req.body);

    const fields = [];
    const values = [];
    let i=1;
    for (const [k,v] of Object.entries(body)) {
      fields.push(`${k}=$${i++}`);
      values.push(v);
    }
    if (!fields.length) return res.status(400).json({ message:"No fields" });

    values.push(id);
    const { rows } = await pool.query(
      `UPDATE items SET ${fields.join(", ")} WHERE id=$${i} RETURNING *`,
      values
    );
    if (!rows.length) return res.status(404).json({ message:"Not found" });
    res.json(rows[0]);
  } catch (e) { next(e); }
});

module.exports = router;
