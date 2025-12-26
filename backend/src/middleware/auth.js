const jwt = require("jsonwebtoken");
const { pool } = require("../../db/pool");

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
  if (!token) return res.status(401).json({ message: "Missing token" });

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = payload;
    return next();
  } catch (e) {
    return res.status(401).json({ message: "Invalid token" });
  }
}

function requireRole(roles) {
  const allowed = Array.isArray(roles) ? roles : [roles];
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: "Unauthorized" });
    if (req.user.role === "ADMIN") return next();
    if (!allowed.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden" });
    }
    return next();
  };
}

async function loadMe(req, res) {
  const userId = req.user?.id;
  if (!userId) return res.status(401).json({ message: "Unauthorized" });
  const { rows } = await pool.query(
    "SELECT id, first_name, last_name, username, email, role, created_at FROM users WHERE id=$1",
    [userId]
  );
  if (!rows.length) return res.status(404).json({ message: "User not found" });
  res.json(rows[0]);
}

module.exports = { authMiddleware, requireRole, loadMe };
