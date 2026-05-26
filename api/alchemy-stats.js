import { aggregateNorthernStats, DEFAULT_KIND_CODE, getApiKey } from "../lib/sendler.js";

function parseIsoOrNull(value) {
  if (!value || typeof value !== "string") return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function resolveDateRange(query) {
  const explicitFrom = parseIsoOrNull(query.date_from);
  const explicitTo = parseIsoOrNull(query.date_to);

  if (explicitFrom && explicitTo) {
    return { dateFrom: explicitFrom, dateTo: explicitTo };
  }

  const days = Math.min(365, Math.max(1, Number(query.days) || 7));
  const to = explicitTo ? new Date(explicitTo) : new Date();
  const from = explicitFrom ? new Date(explicitFrom) : new Date(to.getTime() - days * 24 * 60 * 60 * 1000);

  return {
    dateFrom: from.toISOString(),
    dateTo: to.toISOString(),
  };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    if (!getApiKey()) {
      return res.status(500).json({
        error: "SENDLER_API_KEY is not configured. Add it in Vercel project environment variables.",
      });
    }

    const kindCode = (req.query.kind_code || DEFAULT_KIND_CODE).trim();
    const maxPages = Math.min(200, Math.max(1, Number(req.query.max_pages) || 80));
    const { dateFrom, dateTo } = resolveDateRange(req.query);

    const stats = await aggregateNorthernStats({
      dateFrom,
      dateTo,
      kindCode,
      maxPages,
    });

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.status(200).json(stats);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
