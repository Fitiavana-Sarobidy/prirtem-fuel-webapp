const XLSX = require("xlsx");

// Normalize excel cell date (number or Date or string) into YYYY-MM-DD
function toISODate(value) {
  if (!value) return null;

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number") {
    const d = XLSX.SSF.parse_date_code(value);
    if (!d) return null;
    const js = new Date(Date.UTC(d.y, d.m - 1, d.d));
    return js.toISOString().slice(0, 10);
  }
  if (typeof value === "string") {
    // try parse
    const cleaned = value.trim();
    const dt = new Date(cleaned);
    if (!isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);

    // dd/mm/yyyy
    const m = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) {
      const dd = String(m[1]).padStart(2, "0");
      const mm = String(m[2]).padStart(2, "0");
      const yy = m[3].length === 2 ? "20" + m[3] : m[3];
      return `${yy}-${mm}-${dd}`;
    }
  }
  return null;
}

module.exports = { toISODate };
