const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const { pool } = require("../../db/pool");
const { authMiddleware, loadMe } = require("../middleware/auth");

const router = express.Router();

const registerSchema = z.object({
  first_name: z.string().min(1),
  last_name: z.string().min(1),
  username: z.string().min(3),
  email: z.string().email(),
  role: z.enum(["ADMIN","DEMANDEUR","LOGISTIQUE","RAF"]),
  password: z.string().min(6),
});

router.post("/register", async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const hash = await bcrypt.hash(body.password, 10);

    const { rows } = await pool.query(
      `INSERT INTO users(first_name,last_name,username,email,password_hash,role)
       VALUES($1,$2,$3,$4,$5,$6)
       RETURNING id, first_name, last_name, username, email, role, created_at`,
      [body.first_name, body.last_name, body.username, body.email, hash, body.role]
    );

    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ message: "Username or email already exists" });
    }
    return next(e);
  }
});

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

router.post("/login", async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const { rows } = await pool.query(
      "SELECT id, username, password_hash, role, first_name, last_name, email FROM users WHERE username=$1",
      [body.username]
    );
    if (!rows.length) return res.status(401).json({ message: "Invalid credentials" });

    const user = rows[0];
    const ok = await bcrypt.compare(body.password, user.password_hash);
    if (!ok) return res.status(401).json({ message: "Invalid credentials" });

    // Backend "choisit" le rôle = rôle stocké en DB.
    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "12h" }
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        first_name: user.first_name,
        last_name: user.last_name,
        email: user.email,
      },
    });
  } catch (e) {
    return next(e);
  }
});

router.get("/me", authMiddleware, loadMe);

module.exports = router;
