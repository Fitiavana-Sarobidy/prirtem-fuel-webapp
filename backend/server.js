require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const { authMiddleware } = require("./src/middleware/auth");

const authRoutes = require("./src/routes/auth");
const itemsRoutes = require("./src/routes/items");
const inventoryRoutes = require("./src/routes/inventory");
const movementsRoutes = require("./src/routes/movements");
const requestsRoutes = require("./src/routes/requests");
const importRoutes = require("./src/routes/importXlsx");
const exportRoutes = require("./src/routes/export");

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || true, credentials: true }));
app.use(express.json({ limit: "10mb" }));
app.use(morgan("dev"));

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.use("/api/auth", authRoutes);

// Protected
app.use("/api/items", authMiddleware, itemsRoutes);
app.use("/api/inventory", authMiddleware, inventoryRoutes);
app.use("/api/movements", authMiddleware, movementsRoutes);
app.use("/api/requestss", (req,res)=>res.status(410).json({message:"typo route, use /api/requests"}));
app.use("/api/requests", authMiddleware, requestsRoutes);
app.use("/api/import", authMiddleware, importRoutes);
app.use("/api/export", authMiddleware, exportRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || 500;
  res.status(status).json({ message: err.message || "Server error" });
});

const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`API running on http://localhost:${port}`));
