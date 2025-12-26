const express = require("express");
const { z } = require("zod");
const { pool } = require("../../db/pool");
const { requireRole } = require("../middleware/auth");
const { applyMovement } = require("../services/stock");

const router = express.Router();

async function getRequestById(client, id) {
  const r = await client.query(
    `SELECT r.*, u.first_name, u.last_name, u.username
     FROM requests r
     JOIN users u ON u.id = r.requester_id
     WHERE r.id=$1`, [id]
  );
  if (!r.rowCount) return null;

  const lines = await client.query(
    `SELECT rl.*, i.reference
     FROM request_lines rl
     LEFT JOIN items i ON i.id = rl.item_id
     WHERE rl.request_id=$1
     ORDER BY rl.id ASC`,
    [id]
  );

  const approvals = await client.query(
    `SELECT a.*, u.first_name, u.last_name, u.username
     FROM approvals a
     JOIN users u ON u.id = a.approver_id
     WHERE a.request_id=$1
     ORDER BY a.level ASC`,
    [id]
  );

  return { ...r.rows[0], lines: lines.rows, approvals: approvals.rows };
}

router.get("/mine", requireRole(["DEMANDEUR"]), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.*, COUNT(rl.id) AS lines_count
       FROM requests r
       LEFT JOIN request_lines rl ON rl.request_id = r.id
       WHERE r.requester_id=$1
       GROUP BY r.id
       ORDER BY r.created_at DESC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.get("/pending/logistique", requireRole(["LOGISTIQUE"]), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.*, u.first_name, u.last_name, u.username
       FROM requests r
       JOIN users u ON u.id = r.requester_id
       WHERE r.status IN ('SUBMITTED')
       ORDER BY r.created_at ASC`
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.get("/pending/raf", requireRole(["RAF"]), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.*, u.first_name, u.last_name, u.username
       FROM requests r
       JOIN users u ON u.id = r.requester_id
       WHERE r.status IN ('LOG_APPROVED')
       ORDER BY r.created_at ASC`
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.get("/:id", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);

    // Access control:
    // - Demandeur: only own request
    // - Logistique/RAF/Admin: any
    if (req.user.role === "DEMANDEUR") {
      const own = await client.query("SELECT 1 FROM requests WHERE id=$1 AND requester_id=$2", [id, req.user.id]);
      if (!own.rowCount) return res.status(403).json({ message:"Forbidden" });
    }

    const full = await getRequestById(client, id);
    if (!full) return res.status(404).json({ message:"Not found" });
    res.json(full);
  } catch (e) { next(e); }
  finally { client.release(); }
});

const lineSchema = z.object({
  item_id: z.number().nullable().optional(),
  designation: z.string().min(1),
  specification: z.string().optional().nullable(),
  unit: z.string().min(1).optional(),
  qty_requested: z.number().positive(),
  observation: z.string().optional().nullable(),
});

const createSchema = z.object({
  title: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
  lines: z.array(lineSchema).min(1),
});

router.post("/", requireRole(["DEMANDEUR"]), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const body = createSchema.parse(req.body);
    await client.query("BEGIN");

    const { rows: reqRows } = await client.query(
      `INSERT INTO requests(requester_id, status, title, note)
       VALUES($1,'DRAFT',$2,$3)
       RETURNING *`,
      [req.user.id, body.title ?? null, body.note ?? null]
    );
    const request = reqRows[0];

    for (const ln of body.lines) {
      await client.query(
        `INSERT INTO request_lines(request_id, item_id, designation, specification, unit, qty_requested, qty_delivered, observation)
         VALUES($1,$2,$3,$4,$5,$6,0,$7)`,
        [
          request.id,
          ln.item_id ?? null,
          ln.designation,
          ln.specification ?? null,
          ln.unit || "Unité",
          ln.qty_requested,
          ln.observation ?? null
        ]
      );
    }

    await client.query("COMMIT");
    res.status(201).json(request);
  } catch (e) {
    await client.query("ROLLBACK");
    next(e);
  } finally { client.release(); }
});

router.post("/:id/submit", requireRole(["DEMANDEUR"]), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rowCount } = await pool.query(
      `UPDATE requests SET status='SUBMITTED', updated_at=NOW()
       WHERE id=$1 AND requester_id=$2 AND status='DRAFT'`,
      [id, req.user.id]
    );
    if (!rowCount) return res.status(400).json({ message:"Cannot submit (not found or status not DRAFT)" });
    res.json({ ok:true });
  } catch (e) { next(e); }
});

const logisticDecisionSchema = z.object({
  decision: z.enum(["APPROVED","REJECTED"]),
  comment: z.string().optional().nullable(),
  delivered_lines: z.array(z.object({
    id: z.number(),
    qty_delivered: z.number().nonnegative(),
  })).optional()
});

router.post("/:id/decision/logistique", requireRole(["LOGISTIQUE"]), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    const body = logisticDecisionSchema.parse(req.body);

    await client.query("BEGIN");
    const { rows: reqRows } = await client.query("SELECT * FROM requests WHERE id=$1 FOR UPDATE", [id]);
    if (!reqRows.length) return res.status(404).json({ message:"Not found" });
    const r = reqRows[0];
    if (r.status !== "SUBMITTED") return res.status(400).json({ message:"Request not SUBMITTED" });

    if (body.delivered_lines?.length) {
      for (const dl of body.delivered_lines) {
        await client.query(
          `UPDATE request_lines
           SET qty_delivered=$1
           WHERE id=$2 AND request_id=$3`,
          [dl.qty_delivered, dl.id, id]
        );
      }
    }

    if (body.decision === "APPROVED") {
      await client.query("UPDATE requests SET status='LOG_APPROVED', updated_at=NOW() WHERE id=$1", [id]);
    } else {
      await client.query("UPDATE requests SET status='REJECTED', updated_at=NOW() WHERE id=$1", [id]);
    }

    await client.query(
      `INSERT INTO approvals(request_id, level, approver_id, decision, comment)
       VALUES($1,1,$2,$3,$4)
       ON CONFLICT (request_id, level) DO UPDATE SET decision=EXCLUDED.decision, comment=EXCLUDED.comment, decided_at=NOW(), approver_id=EXCLUDED.approver_id`,
      [id, req.user.id, body.decision, body.comment ?? null]
    );

    await client.query("COMMIT");
    res.json({ ok:true });
  } catch (e) {
    await client.query("ROLLBACK");
    next(e);
  } finally { client.release(); }
});

const rafDecisionSchema = z.object({
  decision: z.enum(["APPROVED","REJECTED"]),
  comment: z.string().optional().nullable(),
  ref_bs: z.string().optional().nullable(),
});

router.post("/:id/decision/raf", requireRole(["RAF"]), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    const body = rafDecisionSchema.parse(req.body);

    await client.query("BEGIN");
    const { rows: reqRows } = await client.query("SELECT * FROM requests WHERE id=$1 FOR UPDATE", [id]);
    if (!reqRows.length) return res.status(404).json({ message:"Not found" });
    const r = reqRows[0];
    if (r.status !== "LOG_APPROVED") return res.status(400).json({ message:"Request not LOG_APPROVED" });

    if (body.decision === "APPROVED") {
      // Create OUT movements for each line (use qty_delivered)
      const { rows: lines } = await client.query(
        "SELECT * FROM request_lines WHERE request_id=$1 ORDER BY id ASC",
        [id]
      );

      for (const ln of lines) {
        if (!ln.item_id) continue; // free-text line: no stock impact
        const qty = Number(ln.qty_delivered);
        if (!qty || qty <= 0) continue;

        await applyMovement(client, {
          item_id: ln.item_id,
          movement_type: "OUT",
          movement_date: new Date().toISOString().slice(0,10),
          quantity: qty,
          unit: ln.unit,
          beneficiary: `${reqRows[0].requester_id}`, // keep it simple (id); UI shows requester
          ref_bs: body.ref_bs || null,
          request_id: id,
          created_by: req.user.id
        });
      }

      await client.query("UPDATE requests SET status='RAF_APPROVED', updated_at=NOW() WHERE id=$1", [id]);
    } else {
      await client.query("UPDATE requests SET status='REJECTED', updated_at=NOW() WHERE id=$1", [id]);
    }

    await client.query(
      `INSERT INTO approvals(request_id, level, approver_id, decision, comment)
       VALUES($1,2,$2,$3,$4)
       ON CONFLICT (request_id, level) DO UPDATE SET decision=EXCLUDED.decision, comment=EXCLUDED.comment, decided_at=NOW(), approver_id=EXCLUDED.approver_id`,
      [id, req.user.id, body.decision, body.comment ?? null]
    );

    await client.query("COMMIT");
    res.json({ ok:true });
  } catch (e) {
    await client.query("ROLLBACK");
    next(e);
  } finally { client.release(); }
});

module.exports = router;
