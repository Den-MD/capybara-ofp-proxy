import express from "express";

const app = express();

// ✅ CORS для запросов с Tilda
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const AIRTABLE_TOKEN = process.env.AIRTABLE_TOKEN;

// ✅ поддерживаем оба названия переменной
const AIRTABLE_BASE_ID =
  process.env.AIRTABLE_BASE_ID || process.env.AIRTABLE_BASE;

const AIRTABLE_TABLE = process.env.AIRTABLE_TABLE || "OFP Results";

app.get("/health", (req, res) => res.json({ ok: true }));

function escapeForFormula(v) {
  return String(v || "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'");
}

app.get("/ofp", async (req, res) => {
  try {
    if (!AIRTABLE_TOKEN || !AIRTABLE_BASE_ID) {
      return res.status(500).json({
        error: "Missing env vars AIRTABLE_TOKEN / AIRTABLE_BASE_ID (or AIRTABLE_BASE)"
      });
    }

    const child = String(req.query.child || "").trim();
    if (!child) return res.status(400).json({ error: "Missing child parameter" });

    // Берём все записи по ребёнку (План+Факт), сортировка по Date desc
    const formula = `({Имя Фамилия}='${escapeForFormula(child)}')`;

    const url =
      `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${encodeURIComponent(AIRTABLE_TABLE)}?` +
      `filterByFormula=${encodeURIComponent(formula)}` +
      `&sort[0][field]=Date&sort[0][direction]=desc` +
      `&pageSize=100`;

    const r = await fetch(url, {
      headers: { Authorization: `Bearer ${AIRTABLE_TOKEN}` }
    });

    const text = await r.text();
    if (!r.ok) return res.status(r.status).json({ error: text });

    const data = JSON.parse(text);
    res.json({ records: data.records || [] });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Server running on port", port));
