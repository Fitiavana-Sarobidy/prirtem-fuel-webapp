const XLSX = require("xlsx");
const crypto = require("crypto");
const { toISODate } = require("../utils/dates");
const { slugify } = require("../utils/slug");

/**
 * Category detection based on filename.
 */
function detectCategoryName(filename) {
  const f = String(filename || "").toLowerCase();
  if (f.includes("autres consommables cuisine")) return "Autres consommable cuisine";
  if (f.includes("ustensil")) return "Ustensil de cuisine";
  if (f.includes("outils de communication")) return "Outil de communication";
  if (f.includes("transport")) return "Materiel et outil et Fourniture de transport";
  if (f.includes("hygiène") || f.includes("hygiene")) return "Fourniture et produit hygiène";
  if (f.includes("informatique")) return "Fourniture et consommable informatique";
  if (f.includes("fourniture de bureau")) return "Autre consommable fourniture de bureau";
  if (f.includes("techniques")) return "Materiels et outils techniques";
  if (f.includes("autres consommables")) return "Autres consommables";
  return null;
}

/**
 * Parse one stock-card sheet array-of-arrays.
 * Expected template: "FICHE DE STOCKS" with ENTREE/SORTIE sections.
 */
function parseStockCardSheet(aoa, sheetName) {
  let article = sheetName;
  let reference = null;
  let description = null;

  for (let i = 0; i < Math.min(10, aoa.length); i++) {
    const v = aoa[i]?.[2];
    if (typeof v === "string") {
      if (v.includes("Article")) {
        const parts = v.split(":");
        article = (parts[1] || "").trim() || article;
      }
      if (v.includes("Référence") || v.includes("Reference")) {
        const parts = v.split(":");
        reference = (parts[1] || "").trim() || reference;
      }
      if (v.includes("Description")) {
        const parts = v.split(":");
        description = (parts[1] || "").trim() || description;
      }
    }
  }

  let headerRow = -1;
  for (let i = 0; i < aoa.length; i++) {
    if (String(aoa[i]?.[0] || "").trim().toLowerCase() === "date") {
      headerRow = i;
      break;
    }
  }
  if (headerRow === -1) {
    return { article, reference, description, entries: [], exits: [], errors: ["No header row (Date)"] };
  }

  const entries = [];
  const exits = [];
  for (let i = headerRow + 1; i < aoa.length; i++) {
    const row = aoa[i] || [];
    const dateISO = toISODate(row[0]);
    const allEmpty = row.every(v => v === null || v === undefined || v === "");
    if (allEmpty) continue;

    // ignore TOTAL row markers
    const c2 = row[2];
    const c7 = row[7];
    if (typeof c2 === "string" && c2.trim().toUpperCase() === "TOTAL") continue;
    if (typeof c7 === "string" && c7.trim().toUpperCase() === "TOTAL") continue;

    // Entry detection
    const qtyIn = row[3];
    if (qtyIn !== null && qtyIn !== undefined && qtyIn !== "") {
      entries.push({
        date: dateISO,
        unit: row[1] || "Unité",
        supplier: row[2] || null,
        qty: Number(qtyIn),
        pu: row[4] !== null && row[4] !== undefined && row[4] !== "" ? Number(row[4]) : null,
        amount: row[5] !== null && row[5] !== undefined && row[5] !== "" ? Number(row[5]) : null,
        ref_be: row[6] || null,
        rowIndex: i,
      });
    }

    // Exit detection (qty in col 8)
    const qtyOut = row[8];
    if (qtyOut !== null && qtyOut !== undefined && qtyOut !== "") {
      exits.push({
        date: dateISO,
        beneficiary: row[7] || null,
        qty: Number(qtyOut),
        pu: row[9] !== null && row[9] !== undefined && row[9] !== "" ? Number(row[9]) : null,
        amount: row[10] !== null && row[10] !== undefined && row[10] !== "" ? Number(row[10]) : null,
        ref_bs: row[11] || null,
        rowIndex: i,
      });
    }
  }

  return { article, reference, description, entries, exits, errors: [] };
}

function sha1(s) {
  return crypto.createHash("sha1").update(String(s)).digest("hex");
}

module.exports = {
  detectCategoryName,
  parseStockCardSheet,
  sha1,
};
