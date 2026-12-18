export const QUEUES = [
  "1.1", "1.2",
  "2.1", "2.2",
  "3.1", "3.2",
  "4.1", "4.2",
  "5.1", "5.2",
  "6.1", "6.2",
];

export const INTERVALS = [5, 10, 15, 30];
export const WARNING_MINUTES = [30, 15, 10, 5, 1];

// Окремий вигляд, текст і звук для кожного порогу попередження.
// icon — колір іконки сповіщення; repeats/pitch — характер звуку (чим ближче, тим тривожніше).
export const WARNING_LEVELS = {
  30: {
    emoji: "🟢", icon: "on", priority: 0, sticky: false, repeats: 1, pitch: 1.0, gap: 0.8,
    title: "Через 30 хв — підготуйтесь",
    hint: "Є час: зарядіть пристрої, закінчіть важливу роботу.",
  },
  15: {
    emoji: "🟡", icon: "unknown", priority: 1, sticky: false, repeats: 2, pitch: 1.1, gap: 0.7,
    title: "Через 15 хв — світло вимкнуть",
    hint: "Збережіть документи, поставте пристрої на зарядку.",
  },
  10: {
    emoji: "🟠", icon: "unknown", priority: 1, sticky: false, repeats: 3, pitch: 1.2, gap: 0.6,
    title: "Через 10 хв — скоро вимкнення",
    hint: "Час завершувати справи, що потребують електрики.",
  },
  5: {
    emoji: "🔴", icon: "off", priority: 2, sticky: true, repeats: 4, pitch: 1.35, gap: 0.45,
    title: "Через 5 хв — ВИМКНЕННЯ!",
    hint: "Збережіть роботу і вимкніть чутливу техніку.",
  },
  1: {
    emoji: "🚨", icon: "off", priority: 2, sticky: true, repeats: 6, pitch: 1.6, gap: 0.32,
    title: "ЛИШИЛАСЬ 1 ХВИЛИНА!",
    hint: "Світло зникне просто зараз!",
  },
};

export function warningLevel(mins) {
  return WARNING_LEVELS[mins] || WARNING_LEVELS[15];
}

export const SOUND_PRESETS = {
  chime: "М'який дзвіночок",
  crystal: "Кристал",
  double: "Подвійний сигнал",
  beep: "Короткий тон",
  bell: "Дзвін",
  marimba: "Маримба",
  harp: "Арфа (висхідне арпеджіо)",
  descend: "Спадна мелодія",
  sonar: "Сонар",
  pulse: "Пульс",
  retro: "Ретро 8-біт",
  fanfare: "Фанфари",
  alarm: "Будильник",
  siren: "Сирена",
};

export const DEFAULT_SOURCE = "oeif";
export const QUEUE_RE = /^\d+(\.\d+)?$/;

export const DEFAULTS = {
  sourceKey: DEFAULT_SOURCE,
  queue: "3.1",
  interval: 10,
  mins: [30, 15, 10, 5, 1],
  warn_v: 2,
  notify_off: true,
  notify_on: true,
  sound_on: true,
  sound_preset: "chime",
  volume: 70,
};

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function formatDateDDMMYYYY(d) {
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function formatHHMM(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatHHMMSS(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function parseDateDDMMYYYY(str) {
  const parts = String(str).split(".");
  if (parts.length !== 3) return null;
  const day = Number(parts[0]);
  const month = Number(parts[1]);
  const year = Number(parts[2]);
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) {
    return null;
  }
  const dt = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null;
  }
  return dt;
}

export function parseSchedule(raw, queueId) {
  if (!Array.isArray(raw)) {
    throw new Error("Неочікуваний формат відповіді API");
  }
  const parsed = {};
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const eventDate = entry.eventDate;
    const queuesMap = entry.queues;
    if (typeof eventDate !== "string" || !queuesMap || typeof queuesMap !== "object") {
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(queuesMap, queueId)) {
      const periods = Array.isArray(queuesMap[queueId]) ? queuesMap[queueId] : [];
      parsed[eventDate] = periods
        .filter((p) => p && typeof p.from === "string" && typeof p.to === "string")
        .map((p) => [p.from, p.to])
        .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    }
  }
  return parsed;
}

export function buildIntervals(days) {
  const spans = [];
  for (const [dateStr, periods] of Object.entries(days || {})) {
    const base = parseDateDDMMYYYY(dateStr);
    if (!base || !Array.isArray(periods)) continue;
    for (const pair of periods) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const [sh, sm] = pair[0].split(":").map(Number);
      const [eh, em] = pair[1].split(":").map(Number);
      if ([sh, sm, eh, em].some((v) => !Number.isFinite(v))) continue;

      const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), sh, sm, 0, 0);
      let end = new Date(base.getFullYear(), base.getMonth(), base.getDate(), eh, em, 0, 0);
      if (end.getTime() <= start.getTime()) {
        end = new Date(end.getTime() + 86_400_000);
      }
      spans.push([start.getTime(), end.getTime()]);
    }
  }

  spans.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const merged = [];
  for (const [s, e] of spans) {
    if (merged.length > 0 && s <= merged[merged.length - 1][1]) {
      merged[merged.length - 1][1] = Math.max(e, merged[merged.length - 1][1]);
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

export function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `${days} дн ${remHours} год`;
  }
  if (hours > 0) {
    return `${hours} год ${pad2(minutes)} хв`;
  }
  if (minutes > 0) {
    return `${minutes} хв ${pad2(seconds)} с`;
  }
  return `${seconds} с`;
}

export function formatBadgeText(ms, state) {
  if (ms == null) {
    return state === "on" ? "ON" : "";
  }
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const totalMin = Math.ceil(totalSec / 60);
  if (totalMin >= 60) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h >= 10) return `${h}h`;
    return `${h}:${pad2(m)}`;
  }
  if (totalMin >= 1) {
    return `${totalMin}m`;
  }
  return "<1m";
}

export function computeStatus(days, now = new Date()) {
  const nowMs = now.getTime();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const todayStr = formatDateDDMMYYYY(todayStart);
  const tomorrowStr = formatDateDDMMYYYY(new Date(todayStart.getTime() + 86_400_000));

  const mergedIntervals = buildIntervals(days);
  let activeInterval = null;
  let nextInterval = null;

  for (const [s, e] of mergedIntervals) {
    if (s <= nowMs && nowMs < e) {
      activeInterval = [s, e];
      break;
    }
    if (s > nowMs && nextInterval === null) {
      nextInterval = [s, e];
    }
  }

  const hasTodaySchedule = Boolean(days && Object.prototype.hasOwnProperty.call(days, todayStr));

  let state = "unknown";
  let headline = "Немає графіка на сьогодні";
  let subline = "Очікування оновлення від обленерго";
  let nextEventType = null;
  let nextEventMs = null;

  if (activeInterval !== null) {
    state = "off";
    headline = "Планове відключення";
    nextEventType = "on";
    nextEventMs = activeInterval[1];
    subline = `Увімкнення о ${formatHHMM(new Date(nextEventMs))}`;
  } else if (hasTodaySchedule) {
    state = "on";
    headline = "Світло має бути";
    if (nextInterval !== null) {
      nextEventType = "off";
      nextEventMs = nextInterval[0];
      const nextDt = new Date(nextEventMs);
      const dayHint =
        formatDateDDMMYYYY(nextDt) === todayStr
          ? ""
          : ` (${pad2(nextDt.getDate())}.${pad2(nextDt.getMonth() + 1)})`;
      subline = `Наступне вимкнення о ${formatHHMM(nextDt)}${dayHint}`;
    } else {
      subline = "Запланованих відключень більше немає";
    }
  } else if (nextInterval !== null) {
    nextEventType = "off";
    nextEventMs = nextInterval[0];
    const nextDt = new Date(nextEventMs);
    subline = `Наступне заплановане: ${pad2(nextDt.getDate())}.${pad2(nextDt.getMonth() + 1)} о ${formatHHMM(nextDt)}`;
  }

  const datedEntries = [];
  for (const [dStr, periods] of Object.entries(days || {})) {
    const dt = parseDateDDMMYYYY(dStr);
    if (!dt || dt.getTime() < todayStart.getTime()) continue;
    datedEntries.push([dt, dStr, Array.isArray(periods) ? periods : []]);
  }
  datedEntries.sort((a, b) => a[0].getTime() - b[0].getTime());

  const dayViews = [];
  let nextTagged = false;
  for (const [dt, dStr, periods] of datedEntries) {
    let title = dStr;
    if (dStr === todayStr) title = `Сьогодні · ${dStr}`;
    else if (dStr === tomorrowStr) title = `Завтра · ${dStr}`;

    const slots = [];
    for (const pair of periods) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const [fromStr, toStr] = pair;
      const [sh, sm] = fromStr.split(":").map(Number);
      const [eh, em] = toStr.split(":").map(Number);
      if ([sh, sm, eh, em].some((v) => !Number.isFinite(v))) continue;

      const sMs = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), sh, sm, 0, 0).getTime();
      let eMs = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), eh, em, 0, 0).getTime();
      if (eMs <= sMs) eMs += 86_400_000;

      let tag = "future";
      if (sMs <= nowMs && nowMs < eMs) {
        tag = "active";
      } else if (eMs <= nowMs) {
        tag = "past";
      } else if (!nextTagged) {
        tag = "next";
        nextTagged = true;
      }
      slots.push({ from: fromStr, to: toStr, tag });
    }
    dayViews.push({ dateStr: dStr, title, slots });
  }

  return {
    state,
    headline,
    subline,
    nextEventType,
    nextEventMs,
    dayViews,
    mergedIntervals,
  };
}

export async function loadConfig() {
  const stored = await chrome.storage.local.get("config");
  const raw = stored?.config && typeof stored.config === "object" ? stored.config : {};
  const cfg = { ...DEFAULTS, ...raw };
  if (typeof cfg.sourceKey !== "string" || !cfg.sourceKey) cfg.sourceKey = DEFAULT_SOURCE;
  cfg.queue = String(cfg.queue);
  if (!QUEUE_RE.test(cfg.queue)) cfg.queue = DEFAULTS.queue;
  if (!INTERVALS.includes(Number(cfg.interval))) cfg.interval = DEFAULTS.interval;
  else cfg.interval = Number(cfg.interval);
  if (!Array.isArray(cfg.mins)) cfg.mins = [...DEFAULTS.mins];
  else {
    // Міграція: у старих налаштуваннях не було порогу 30 хв — додаємо один раз.
    if (raw.warn_v !== 2 && !cfg.mins.map(Number).includes(30)) cfg.mins = [30, ...cfg.mins];
    cfg.warn_v = 2;
    cfg.mins = [...new Set(cfg.mins.map(Number).filter((m) => WARNING_MINUTES.includes(m)))].sort(
      (a, b) => b - a
    );
  }
  if (!Object.prototype.hasOwnProperty.call(SOUND_PRESETS, cfg.sound_preset)) {
    cfg.sound_preset = DEFAULTS.sound_preset;
  }
  cfg.volume = Math.max(0, Math.min(100, Number.isFinite(Number(cfg.volume)) ? Number(cfg.volume) : 70));
  cfg.notify_off = Boolean(cfg.notify_off);
  cfg.notify_on = Boolean(cfg.notify_on);
  cfg.sound_on = Boolean(cfg.sound_on);
  return cfg;
}

export async function saveConfig(cfg) {
  await chrome.storage.local.set({ config: cfg });
}

export function cacheKey(cfg) {
  return `${cfg.sourceKey}|${cfg.queue}`;
}

const EMPTY_CACHE = { days: {}, fetchedAt: null, lastError: null, notice: null, queues: [] };

export async function loadCache(expectedKey) {
  const stored = await chrome.storage.local.get("cache");
  const cache = stored?.cache;
  if (!cache || typeof cache !== "object") return { ...EMPTY_CACHE };
  if (cache.key !== expectedKey) return { ...EMPTY_CACHE };
  return {
    days: cache.days && typeof cache.days === "object" ? cache.days : {},
    fetchedAt: typeof cache.fetchedAt === "number" ? cache.fetchedAt : null,
    lastError: typeof cache.lastError === "string" ? cache.lastError : null,
    notice: typeof cache.notice === "string" ? cache.notice : null,
    queues: Array.isArray(cache.queues) ? cache.queues : [],
  };
}

export async function saveCache(key, days, fetchedAt, lastError = null, extra = {}) {
  await chrome.storage.local.set({
    cache: {
      key,
      days,
      fetchedAt,
      lastError,
      notice: extra.notice ?? null,
      queues: Array.isArray(extra.queues) ? extra.queues : [],
    },
  });
}
