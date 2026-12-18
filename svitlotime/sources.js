// Джерела даних: регіони → оператори (обленерго / ДТЕК) → черги.
//
// Щоб додати нове обленерго зі своїм API:
//   1. додайте запис у STATIC_REGIONS (provider: "<id>");
//   2. додайте гілку в fetchFromSource();
//   3. додайте домен у host_permissions у manifest.json.
// Парсер має повернути { days, queues, notice } — див. parseYasno().

import { QUEUES, QUEUE_RE, parseSchedule, pad2 } from "./shared.js";

const OEIF_API = "https://be-svitlo.oe.if.ua/schedule-by-queue?queue=";
const YASNO_BASE = "https://app.yasno.ua/api/blackout-service/public/shutdowns";
const REGIONS_TTL_MS = 7 * 24 * 3600 * 1000;

// Регіони зі статичними джерелами. provider "oeif" — власний API Прикарпаттяобленерго;
// "gpv" — відкриті JSON-репозиторії (формат outage-data-ua), що парсять сайти обленерго/ДТЕК.
const GPV_REPOS = {
  oe: "https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/data/",
  ua: "https://raw.githubusercontent.com/Baskerville42/outage-data-ua/main/data/",
  vn: "https://raw.githubusercontent.com/vn-progr/gpv-voe-vinnytsia/main/data/",
};

function gpvRegion(name, repo, file, operator) {
  const key = `gpv:${repo}:${file}`;
  return { key: `static:${key}`, name, operators: [{ key, name: operator, provider: "gpv" }] };
}

export const STATIC_REGIONS = [
  {
    key: "oeif",
    name: "Івано-Франківська область",
    operators: [{ key: "oeif", name: "Прикарпаттяобленерго", provider: "oeif" }],
  },
  gpvRegion("Вінницька область", "vn", "Vinnytsiaoblenerho", "Вінницяобленерго"),
  gpvRegion("Закарпатська область", "oe", "Zakarpattiaoblenerho", "Закарпаттяобленерго"),
  gpvRegion("Запорізька область", "oe", "Zaporizhzhiaoblenergo", "Запоріжжяобленерго"),
  gpvRegion("Житомирська область", "oe", "Zhytomyroblenergo", "Житомиробленерго"),
  gpvRegion("Київська область", "ua", "kyiv-region", "ДТЕК Київські регіональні електромережі"),
  gpvRegion("Львівська область", "oe", "Lvivoblenerho", "Львівобленерго"),
  gpvRegion("Одеська область", "ua", "odesa", "ДТЕК Одеські електромережі"),
  gpvRegion("Полтавська область", "oe", "Poltavaoblenergo", "Полтаваобленерго"),
  gpvRegion("Рівненська область", "oe", "Rivneoblenergo", "Рівнеобленерго"),
  gpvRegion("Тернопільська область", "oe", "Ternopiloblenerho", "Тернопільобленерго"),
  gpvRegion("Харківська область", "oe", "Kharkivoblenerho", "Харківобленерго"),
  gpvRegion("Хмельницька область", "oe", "Khmelnytskoblenerho", "Хмельницькобленерго"),
  gpvRegion("Черкаська область", "oe", "Cherkasyoblenergo", "Черкасиобленерго"),
  gpvRegion("Чернігівська область", "oe", "Chernihivoblenergo", "Чернігівобленерго"),
  gpvRegion("Дніпропетровська область", "ua", "dnipro", "ДТЕК Дніпровські електромережі (outage-data-ua)"),
];

// Запасний список на випадок, якщо Yasno недоступний під час першого запуску.
const YASNO_FALLBACK = [
  { id: 25, name: "Київ", dsos: [{ id: 902, name: "ДТЕК Київські електромережі" }] },
  { id: 3, name: "Дніпро та Дніпропетровська область", dsos: [{ id: 303, name: "Дніпровські ЦЕК" }] },
];

export function yasnoKey(regionId, dsoId) {
  return `yasno:${regionId}:${dsoId}`;
}

export function parseSourceKey(key) {
  if (key === "oeif") return { provider: "oeif" };
  const g = /^gpv:(oe|ua|vn):([\w-]+)$/.exec(String(key));
  if (g) return { provider: "gpv", repo: g[1], file: g[2] };
  const m = /^yasno:(\d+):(\d+)$/.exec(String(key));
  if (m) return { provider: "yasno", regionId: Number(m[1]), dsoId: Number(m[2]) };
  return { provider: "oeif" };
}

// ---------- Регіони Yasno ----------

export function normalizeYasnoRegions(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.regions) ? raw.regions : [];
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const id = Number(r.id);
    const name = r.value ?? r.name ?? r.title;
    if (!Number.isFinite(id) || typeof name !== "string") continue;
    const dsos = [];
    for (const d of Array.isArray(r.dsos) ? r.dsos : []) {
      const dId = Number(d?.id);
      const dName = d?.name ?? d?.value ?? d?.title;
      if (Number.isFinite(dId) && typeof dName === "string") dsos.push({ id: dId, name: dName });
    }
    if (dsos.length) out.push({ id, name, dsos });
  }
  return out;
}

export async function loadYasnoRegions({ force = false } = {}) {
  const stored = await chrome.storage.local.get("regionsCache");
  const cached = stored?.regionsCache;
  const fresh =
    cached && Array.isArray(cached.list) && cached.list.length &&
    Date.now() - (cached.at || 0) < REGIONS_TTL_MS;
  if (fresh && !force) return { list: cached.list, ok: true };

  try {
    const resp = await fetch(`${YASNO_BASE}/addresses/v2/regions`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const list = normalizeYasnoRegions(await resp.json());
    if (!list.length) throw new Error("Порожній список регіонів");
    await chrome.storage.local.set({ regionsCache: { at: Date.now(), list } });
    return { list, ok: true };
  } catch (err) {
    if (cached?.list?.length) return { list: cached.list, ok: false };
    return { list: YASNO_FALLBACK, ok: false };
  }
}

// Каталог для селектів: [{ key, name, operators:[{ key, name, provider }] }]
export function buildCatalog(yasnoRegions) {
  const catalog = STATIC_REGIONS.map((r) => ({ ...r, operators: [...r.operators] }));
  const byName = new Map(catalog.map((r) => [r.name.toLowerCase(), r]));
  for (const r of yasnoRegions || []) {
    const operators = r.dsos.map((d) => ({
      key: yasnoKey(r.id, d.id),
      name: d.name,
      provider: "yasno",
    }));
    const existing = byName.get(r.name.toLowerCase());
    if (existing) {
      // Той самий регіон є і в Yasno, і в статичному списку — об'єднуємо оператори.
      existing.operators.unshift(...operators);
      continue;
    }
    const region = { key: `yasno-region:${r.id}`, name: r.name, operators };
    catalog.push(region);
    byName.set(r.name.toLowerCase(), region);
  }
  catalog.sort((a, b) => a.name.localeCompare(b.name, "uk"));
  return catalog;
}

export function findInCatalog(catalog, sourceKey) {
  for (const region of catalog) {
    const operator = region.operators.find((o) => o.key === sourceKey);
    if (operator) return { region, operator };
  }
  return null;
}

export function describeSource(catalog, sourceKey) {
  const hit = findInCatalog(catalog, sourceKey);
  if (!hit) return sourceKey;
  return `${hit.region.name} · ${hit.operator.name}`;
}

// ---------- Парсер Yasno ----------

function sortQueues(a, b) {
  return a.localeCompare(b, "en", { numeric: true });
}

function isoToDDMMYYYY(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : null;
}

function minutesToHHMM(min) {
  const m = Math.max(0, Math.min(1440, Math.round(Number(min))));
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

export function parseYasno(raw, queueId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Неочікуваний формат відповіді API");
  }
  const queues = Object.keys(raw).filter((k) => QUEUE_RE.test(k)).sort(sortQueues);
  const group = raw[queueId];
  if (!group || typeof group !== "object") {
    throw new Error(
      queues.length
        ? `У цього оператора немає черги ${queueId} (є: ${queues.join(", ")})`
        : `Немає даних для черги ${queueId}`
    );
  }

  const days = {};
  const notices = [];
  for (const dayKey of ["today", "tomorrow"]) {
    const day = group[dayKey];
    if (!day || typeof day !== "object") continue;
    const dateStr = isoToDDMMYYYY(day.date);
    if (!dateStr) continue;
    const label = dayKey === "today" ? "сьогодні" : "завтра";

    if (day.status === "WaitingForSchedule") continue; // графік ще не опублікований
    if (day.status === "EmergencyShutdowns") {
      notices.push(`Екстрені відключення (${label}) — графіки не діють`);
      continue;
    }

    const slots = (Array.isArray(day.slots) ? day.slots : [])
      .filter((s) => s && s.type === "Definite" && Number.isFinite(Number(s.start)) && Number.isFinite(Number(s.end)))
      .map((s) => [Number(s.start), Number(s.end)])
      .sort((a, b) => a[0] - b[0]);

    const merged = [];
    for (const [s, e] of slots) {
      const last = merged[merged.length - 1];
      if (last && s <= last[1]) last[1] = Math.max(last[1], e);
      else merged.push([s, e]);
    }
    days[dateStr] = merged.map(([s, e]) => [minutesToHHMM(s), minutesToHHMM(e)]);
  }
  return { days, queues, notice: notices.length ? notices.join("; ") : null };
}

// ---------- Парсер формату outage-data-ua (GPV) ----------
// fact.data: { "<unix-секунди півночі за Києвом>": { "GPV1.1": { "1": "yes"|"no"|"first"|"second"|"maybe"|..., ... "24": ... } } }
// Година "h" означає інтервал (h-1):00–h:00. first = вимкнено перші 30 хв, second = другі 30 хв.
// "maybe/mfirst/msecond" — лише можливе відключення, їх не рахуємо за відключення.

const KYIV_DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Kyiv",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function unixToKyivDate(sec) {
  const parts = Object.fromEntries(
    KYIV_DATE_FMT.formatToParts(new Date(Number(sec) * 1000)).map((p) => [p.type, p.value])
  );
  return `${parts.day}.${parts.month}.${parts.year}`;
}

export function parseGpv(raw, queueId) {
  const data = raw?.fact?.data;
  if (!raw || typeof raw !== "object" || !data || typeof data !== "object") {
    throw new Error("Неочікуваний формат відповіді API");
  }
  const group = `GPV${queueId}`;
  const queueSet = new Set();
  for (const day of Object.values(data)) {
    for (const k of Object.keys(day || {})) {
      if (k.startsWith("GPV") && QUEUE_RE.test(k.slice(3))) queueSet.add(k.slice(3));
    }
  }
  const queues = [...queueSet].sort(sortQueues);

  const days = {};
  for (const [ts, groups] of Object.entries(data)) {
    const hours = groups?.[group];
    if (!hours || typeof hours !== "object" || !Number.isFinite(Number(ts))) continue;
    const spans = [];
    for (let h = 1; h <= 24; h++) {
      const v = hours[String(h)];
      const start = (h - 1) * 60;
      if (v === "no") spans.push([start, start + 60]);
      else if (v === "first") spans.push([start, start + 30]);
      else if (v === "second") spans.push([start + 30, start + 60]);
    }
    const merged = [];
    for (const [a, b] of spans) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    days[unixToKyivDate(ts)] = merged.map(([a, b]) => [minutesToHHMM(a), minutesToHHMM(b)]);
  }

  if (!Object.keys(days).length) {
    throw new Error(
      queues.length
        ? `У цього оператора немає черги ${queueId} (є: ${queues.join(", ")})`
        : "У файлі немає даних графіка"
    );
  }

  let notice = null;
  const em = raw.emergency;
  if (em && typeof em === "object" && em.active) {
    notice = String(em.text || em.summary || "Діють екстрені відключення");
  }
  return { days, queues, notice };
}

// ---------- Завантаження ----------

async function getJson(url) {
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

export async function fetchFromSource(sourceKey, queueId) {
  const src = parseSourceKey(sourceKey);
  if (src.provider === "yasno") {
    const raw = await getJson(
      `${YASNO_BASE}/regions/${src.regionId}/dsos/${src.dsoId}/planned-outages`
    );
    return parseYasno(raw, queueId);
  }
  if (src.provider === "gpv") {
    return parseGpv(await getJson(`${GPV_REPOS[src.repo]}${src.file}.json`), queueId);
  }
  const raw = await getJson(`${OEIF_API}${encodeURIComponent(queueId)}`);
  return { days: parseSchedule(raw, queueId), queues: QUEUES, notice: null };
}
