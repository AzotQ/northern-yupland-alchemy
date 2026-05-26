import fetch from "node-fetch";

export const SENDLER_BASE_URL = "https://api.sendler.xyz";
export const DEFAULT_KIND_CODE = "northern";
export const DEFAULT_KIND_TITLE = "YupLand - Northern";

const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

export function getApiKey() {
  return process.env.SENDLER_API_KEY || "";
}

export function buildHeaders() {
  const apiKey = getApiKey();
  return {
    accept: "application/json",
    ...(apiKey ? { "X-API-Key": apiKey } : {}),
  };
}

export async function sendlerGet(path, query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  const url = `${SENDLER_BASE_URL}${path}${qs ? `?${qs}` : ""}`;
  const res = await fetch(url, { method: "GET", headers: buildHeaders() });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Sendler ${path} error: ${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 200)}` : ""}`);
  }
  return res.json();
}

export function parseI18n(raw, lang = "ru") {
  if (!raw) return "";
  if (typeof raw === "string") {
    try {
      const obj = JSON.parse(raw);
      return obj[lang] || obj.en || obj.ru || raw;
    } catch {
      return raw;
    }
  }
  if (typeof raw === "object") {
    return raw[lang] || raw.en || raw.ru || "";
  }
  return String(raw);
}

function getCached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.timestamp > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.data;
}

function setCached(key, data) {
  cache.set(key, { timestamp: Date.now(), data });
}

export async function fetchSections() {
  const key = "sections";
  const cached = getCached(key);
  if (cached) return cached;
  const data = await sendlerGet("/alchemy/sections", { active: "true" });
  const items = data?.items || [];
  setCached(key, items);
  return items;
}

export async function fetchRecipesPage({ sectionId, offset = 0, limit = 200 }) {
  return sendlerGet("/alchemy/recipes", {
    sectionId,
    limit,
    offset,
  });
}

export async function fetchAllRecipesForSection(sectionId) {
  const limit = 200;
  let offset = 0;
  const all = [];
  while (true) {
    const data = await fetchRecipesPage({ sectionId, offset, limit });
    const items = data?.items || [];
    all.push(...items);
    if (items.length < limit) break;
    offset += limit;
  }
  return all;
}

export async function buildNorthernCatalog(kindCode = DEFAULT_KIND_CODE) {
  const cacheKey = `catalog:${kindCode}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const sections = await fetchSections();
  const northernSections = sections.filter((s) => s.kindCode === kindCode);

  const sectionById = new Map();
  for (const section of northernSections) {
    sectionById.set(section.id, {
      id: section.id,
      slug: section.slug,
      title: parseI18n(section.titleI18n),
      kind_code: section.kindCode,
      kind_title: parseI18n(section.kindTitleI18n),
    });
  }

  const recipes = [];
  for (const section of northernSections) {
    const sectionRecipes = await fetchAllRecipesForSection(section.id);
    for (const recipe of sectionRecipes) {
      const meta = sectionById.get(recipe.sectionId) || sectionById.get(section.id);
      recipes.push({
        id: recipe.id,
        slug: recipe.slug,
        title: recipe.title || `Recipe #${recipe.id}`,
        section_id: recipe.sectionId,
        section_title: meta?.title || "",
        section_slug: meta?.slug || "",
        is_active: recipe.isActive !== false,
      });
    }
  }

  const recipeIds = new Set(recipes.map((r) => r.id));
  const recipeById = new Map(recipes.map((r) => [r.id, r]));

  const catalog = {
    kind_code: kindCode,
    kind_title: northernSections[0] ? parseI18n(northernSections[0].kindTitleI18n) : DEFAULT_KIND_TITLE,
    sections: northernSections.map((s) => sectionById.get(s.id)),
    recipes,
    recipe_ids: recipeIds,
    recipe_by_id: recipeById,
  };

  setCached(cacheKey, catalog);
  return catalog;
}

/** Global completed merge feed. Do not pass dateFrom/dateTo — Sendler returns 500 for them. */
export async function fetchMergeHistoryPage({ offset = 0, limit = 500, mergeId }) {
  const query = {
    status: "completed",
    limit,
    offset,
  };
  if (mergeId != null) query.mergeId = mergeId;
  return sendlerGet("/alchemy/merge-history/", query);
}

function pickRecipeId(row) {
  return (
    row?.mergeId ??
    row?.merge_id ??
    row?.recipeId ??
    row?.recipe_id ??
    row?.recipe?.id ??
    null
  );
}

function pickTimestamp(row) {
  const raw =
    row?.completedAt ??
    row?.completed_at ??
    row?.updatedAt ??
    row?.updated_at ??
    row?.createdAt ??
    row?.created_at ??
    null;
  if (!raw) return null;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : null;
}

export async function aggregateNorthernStats({
  dateFrom,
  dateTo,
  kindCode = DEFAULT_KIND_CODE,
  maxPages = 80,
}) {
  const catalog = await buildNorthernCatalog(kindCode);

  if (!catalog.recipe_ids.size) {
    return {
      kind_code: catalog.kind_code,
      kind_title: catalog.kind_title,
      sections: catalog.sections,
      recipes_total: 0,
      date_from: dateFrom,
      date_to: dateTo,
      scanned_completed_rows: 0,
      counted_completed_rows: 0,
      pages_scanned: 0,
      stopped_early: false,
      total_completed_merges: 0,
      items: [],
    };
  }

  const counts = new Map();
  for (const id of catalog.recipe_ids) {
    counts.set(id, 0);
  }

  const fromMs = dateFrom ? new Date(dateFrom).getTime() : null;
  const toMs = dateTo ? new Date(dateTo).getTime() : null;

  const limit = 500;
  let offset = 0;
  let scannedRows = 0;
  let countedRows = 0;
  let pagesScanned = 0;
  let stoppedEarly = false;

  for (let page = 0; page < maxPages; page++) {
    const data = await fetchMergeHistoryPage({ offset, limit });
    const items = data?.items || data?.results || [];
    pagesScanned += 1;
    scannedRows += items.length;

    if (!items.length) break;

    let oldestInPage = Infinity;

    for (const row of items) {
      const ts = pickTimestamp(row);
      if (ts != null && ts < oldestInPage) oldestInPage = ts;

      const recipeId = pickRecipeId(row);
      if (recipeId == null || !catalog.recipe_ids.has(recipeId)) continue;

      if (fromMs != null && ts != null && ts < fromMs) continue;
      if (toMs != null && ts != null && ts > toMs) continue;

      counts.set(recipeId, (counts.get(recipeId) || 0) + 1);
      countedRows += 1;
    }

    // History is newest-first; stop when the whole page is before the window.
    if (fromMs != null && oldestInPage !== Infinity && oldestInPage < fromMs) {
      break;
    }

    if (items.length < limit) break;
    offset += limit;
  }

  if (pagesScanned >= maxPages) {
    stoppedEarly = true;
  }

  const items = [];
  for (const [recipeId, completed_merges] of counts.entries()) {
    if (!completed_merges) continue;
    const recipe = catalog.recipe_by_id.get(recipeId);
    items.push({
      recipe_id: recipeId,
      title: recipe?.title || `Recipe #${recipeId}`,
      slug: recipe?.slug || "",
      section_id: recipe?.section_id ?? null,
      section_title: recipe?.section_title || "",
      completed_merges,
      is_active: recipe?.is_active ?? true,
    });
  }

  items.sort((a, b) => b.completed_merges - a.completed_merges || a.title.localeCompare(b.title));

  return {
    kind_code: catalog.kind_code,
    kind_title: catalog.kind_title,
    sections: catalog.sections,
    recipes_total: catalog.recipes.length,
    date_from: dateFrom,
    date_to: dateTo,
    scanned_completed_rows: scannedRows,
    counted_completed_rows: countedRows,
    pages_scanned: pagesScanned,
    stopped_early: stoppedEarly,
    total_completed_merges: items.reduce((sum, x) => sum + x.completed_merges, 0),
    items,
  };
}
