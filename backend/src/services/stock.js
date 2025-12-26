const { pool } = require("../../db/pool");

/**
 * Apply stock movement with concurrency safety.
 * - Locks item_stock row FOR UPDATE
 * - Prevents negative stock for OUT
 * - Inserts movement + updates qty_on_hand in same transaction
 */
async function applyMovement(client, movement) {
  const {
    item_id,
    movement_type,
    movement_date,
    quantity,
    unit,
    unit_price,
    amount,
    supplier_id,
    beneficiary,
    ref_be,
    ref_bs,
    request_id,
    created_by,
    source_hash,
  } = movement;

  await client.query(
    `INSERT INTO item_stock(item_id, qty_on_hand)
     VALUES($1, 0) ON CONFLICT (item_id) DO NOTHING`,
    [item_id]
  );

  const { rows: stockRows } = await client.query(
    "SELECT qty_on_hand FROM item_stock WHERE item_id=$1 FOR UPDATE",
    [item_id]
  );
  const current = Number(stockRows[0]?.qty_on_hand ?? 0);
  const qty = Number(quantity);

  const nextQty = movement_type === "IN" ? (current + qty) : (current - qty);
  if (movement_type === "OUT" && nextQty < 0) {
    const err = new Error("Stock insuffisant (interdit stock négatif)");
    err.status = 400;
    throw err;
  }

  const { rows: movRows } = await client.query(
    `INSERT INTO stock_movements(
      item_id, movement_type, movement_date, quantity, unit, unit_price, amount,
      supplier_id, beneficiary, ref_be, ref_bs, request_id, created_by, source_hash
    ) VALUES(
      $1,$2,$3,$4,$5,$6,$7,
      $8,$9,$10,$11,$12,$13,$14
    )
    RETURNING *`,
    [
      item_id, movement_type, movement_date, quantity, unit || "Unité",
      unit_price ?? null, amount ?? null,
      supplier_id ?? null, beneficiary ?? null, ref_be ?? null, ref_bs ?? null,
      request_id ?? null, created_by ?? null, source_hash ?? null
    ]
  );

  await client.query(
    "UPDATE item_stock SET qty_on_hand=$2, updated_at=NOW() WHERE item_id=$1",
    [item_id, nextQty]
  );

  return movRows[0];
}

async function getInventory({ q, category_id, low_stock }) {
  const params = [];
  let where = "WHERE i.is_active = TRUE";
  if (q) {
    params.push(`%${q}%`);
    where += ` AND (i.name ILIKE $${params.length} OR i.reference ILIKE $${params.length})`;
  }
  if (category_id) {
    params.push(Number(category_id));
    where += ` AND i.category_id = $${params.length}`;
  }

  const baseSql = `
    SELECT
      i.id, i.name, i.reference, i.description, i.unit, i.reorder_level,
      c.name AS category_name,
      COALESCE(s.qty_on_hand, 0) AS qty_on_hand
    FROM items i
    LEFT JOIN categories c ON c.id = i.category_id
    LEFT JOIN item_stock s ON s.item_id = i.id
    ${where}
    ORDER BY c.name NULLS LAST, i.name ASC
  `;

  const { rows } = await pool.query(baseSql, params);

  if (low_stock === "1") {
    return rows.filter(r => Number(r.qty_on_hand) <= Number(r.reorder_level));
  }
  return rows;
}

module.exports = { applyMovement, getInventory };
