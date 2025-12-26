require("dotenv").config();
const bcrypt = require("bcryptjs");
const { pool } = require("./pool");

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Categories (idempotent)
    const categories = [
      "Autres consommable cuisine",
      "Autres consommables",
      "Autre consommable fourniture de bureau",
      "Fourniture et consommable informatique",
      "Fourniture et produit hygiène",
      "Materiels et outils techniques",
      "Materiel et outil et Fourniture de transport",
      "Outil de communication",
      "Ustensil de cuisine",
    ];
    for (const name of categories) {
      const slug = name.toLowerCase()
        .normalize("NFD").replace(/\p{Diacritic}/gu,"")
        .replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g,"");
      await client.query(
        `INSERT INTO categories(name, slug) VALUES($1,$2)
         ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name`,
        [name, slug]
      );
    }

    // Admin user (idempotent)
    const username = "admin";
    const email = "admin@local.test";
    const pass = "admin1234";
    const hash = await bcrypt.hash(pass, 10);

    await client.query(
      `INSERT INTO users(first_name,last_name,username,email,password_hash,role)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT (username) DO NOTHING`,
      ["Admin","System",username,email,hash,"ADMIN"]
    );

    await client.query("COMMIT");
    console.log("Seed OK (admin/admin1234)");
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("Seed failed:", e);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
