import express from "express";

const app = express();

/**
 * Лучше ограничить origin, но пока оставим "*"
 * (Если захочешь — сделаем whitelist tilda доменов)
 */
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type"); // Authorization не нужен клиенту
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const AIRTABLE_TOKEN = process.env.AIRTABLE_TOKEN;
const AIRTABLE_BASE_ID = process.env.AIRTABLE_BASE_ID || process.env.AIRTABLE_BASE;
const AIRTABLE_TABLE = process.env.AIRTABLE_TABLE || "OFP Results";

app.get("/health", (req, res) => res.json({ ok: true }));

function escapeForFormula(v) {
  return String(v || "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'");
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function airtableFetchJsonWithRetry(url, retries = 6) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const r = await fetch(url, {
      headers: { Authorization: `Bearer ${AIRTABLE_TOKEN}` }
    });

    // Airtable rate limit
    if (r.status === 429) {
      const wait = Math.min(15000, 800 * Math.pow(2, attempt));
      console.warn("Airtable 429, retry in", wait, "ms");
      await sleep(wait);
      continue;
    }

    const text = await r.text();

    if (!r.ok) {
      // не JSON? — отдаём текст
      return { ok: false, status: r.status, body: text };
    }

    try {
      return { ok: true, status: 200, body: JSON.parse(text) };
    } catch (e) {
      return { ok: false, status: 502, body: "Invalid JSON from Airtable: " + String(e) };
    }
  }

  return { ok: false, status: 429, body: "Airtable 429: too many retries" };
}

// -----------------
// Простой in-memory cache
// ключ: child
// TTL: 60 секунд (можешь менять)
// -----------------
const CACHE_TTL_MS = 60_000;
const cache = new Map(); // child -> { ts, records }

function cacheGet(child) {
  const hit = cache.get(child);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL_MS) {
    cache.delete(child);
    return null;
  }
  return hit.records;
}

function cacheSet(child, records) {
  cache.set(child, { ts: Date.now(), records });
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

    // 1) отдадим из кэша, если есть
    const cached = cacheGet(child);
    if (cached) {
      return res.json({ records: cached, cached: true });
    }

    const formula = `({Имя Фамилия}='${escapeForFormula(child)}')`;

    // 2) ПАГИНАЦИЯ: собираем все страницы
    let all = [];
    let offset = null;

    for (let i = 0; i < 20; i++) { // защита от бесконечного цикла
      const url =
        `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${encodeURIComponent(AIRTABLE_TABLE)}?` +
        `filterByFormula=${encodeURIComponent(formula)}` +
        `&sort[0][field]=Date&sort[0][direction]=desc` +
        `&pageSize=100` +
        (offset ? `&offset=${encodeURIComponent(offset)}` : "");

      const result = await airtableFetchJsonWithRetry(url);

      if (!result.ok) {
        return res.status(result.status).json({ error: result.body });
      }

      const data = result.body;
      const records = Array.isArray(data.records) ? data.records : [];
      all = all.concat(records);

      offset = data.offset || null;
      if (!offset) break;
    }

    // 3) сохраняем в кэш
    cacheSet(child, all);

    res.json({ records: all, cached: false });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Server running on port", port));
