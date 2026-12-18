import {
  cacheKey,
  computeStatus,
  formatBadgeText,
  formatCountdown,
  formatHHMM,
  loadCache,
  loadConfig,
  saveCache,
  warningLevel,
} from "./shared.js";
import { fetchFromSource } from "./sources.js";

const ALARM_FETCH = "svitlo-fetch";
const ALARM_TICK = "svitlo-tick";
const ALARM_NEXT = "svitlo-next";

const BADGE_COLORS = {
  on: "#16a34a",
  off: "#dc2626",
  unknown: "#d97706",
};

let offscreenCreating = null;

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  } else {
    const matchedClients = await self.clients.matchAll();
    if (matchedClients.some((c) => c.url === offscreenUrl)) return;
  }

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["AUDIO_PLAYBACK"],
    justification: "Play SvitloTime notification sound alerts",
  });
  try {
    await offscreenCreating;
  } finally {
    offscreenCreating = null;
  }
}

// Чи дозволив браузер/ОС показувати сповіщення цього розширення.
// Повертає "granted" | "denied" | "unknown".
async function getNotificationPermission() {
  try {
    if (!chrome.notifications?.getPermissionLevel) return "unknown";
    return await new Promise((resolve) =>
      chrome.notifications.getPermissionLevel((level) => resolve(level || "unknown"))
    );
  } catch (_err) {
    return "unknown";
  }
}

async function playSound(preset, volume, opts) {
  if (volume <= 0) return;
  try {
    await ensureOffscreenDocument();
    await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "playSound",
      preset,
      volume,
      opts,
    });
  } catch (err) {
    console.warn("Failed to play sound:", err);
  }
}

async function emitNotification(title, message, state, cfg, forceSound = false, extra = {}) {
  const permission = await getNotificationPermission();
  let shown = false;
  if (permission !== "denied") {
    const iconUrl = chrome.runtime.getURL(`icons/${state || "unknown"}-128.png`);
    try {
      await chrome.notifications.create(extra.id || `svitlo-${Date.now()}`, {
        type: "basic",
        iconUrl,
        title: `SvitloTime · ${title}`,
        message,
        priority: extra.priority ?? 2,
        requireInteraction: Boolean(extra.sticky),
        silent: true,
      });
      shown = true;
    } catch (err) {
      console.warn("Notification error:", err);
    }
  }

  if (forceSound || cfg.sound_on) {
    await playSound(cfg.sound_preset, cfg.volume, extra.sound);
  }
  return { shown, permission };
}

// Сповіщення-попередження: у кожного порогу (30/15/10/5/1 хв) свій вигляд і звук.
async function emitWarning(mins, cfg, startLabel, endLabel, { forceSound = false, test = false } = {}) {
  const lvl = warningLevel(mins);
  const message =
    `${lvl.emoji} Черга ${cfg.queue}: світло вимкнуть о ${startLabel} (до ${endLabel}).\n${lvl.hint}`;
  return emitNotification(lvl.title, message, lvl.icon, cfg, forceSound, {
    id: `svitlo-warn-${mins}${test ? "-test" : ""}-${Date.now()}`,
    priority: lvl.priority,
    sticky: lvl.sticky,
    sound: { repeats: lvl.repeats, pitch: lvl.pitch, gap: lvl.gap },
  });
}

async function updateBadge(cfg, status, nowMs = Date.now()) {
  const iconState = status.state || "unknown";
  await chrome.action.setIcon({
    path: {
      16: `icons/${iconState}-16.png`,
      32: `icons/${iconState}-32.png`,
      48: `icons/${iconState}-48.png`,
      128: `icons/${iconState}-128.png`,
    },
  });

  const remainingMs =
    status.nextEventMs != null ? Math.max(0, status.nextEventMs - nowMs) : null;
  const badgeText = formatBadgeText(remainingMs, iconState);

  await chrome.action.setBadgeBackgroundColor({
    color: BADGE_COLORS[iconState] || BADGE_COLORS.unknown,
  });
  if (chrome.action.setBadgeTextColor) {
    await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  }
  await chrome.action.setBadgeText({ text: badgeText });

  const countdownPart =
    remainingMs != null ? ` · ${formatCountdown(remainingMs)}` : "";
  await chrome.action.setTitle({
    title: `SvitloTime (${cfg.queue}) — ${status.headline}${countdownPart}`,
  });
}

async function scheduleAlarms(cfg, status, nowMs = Date.now()) {
  await chrome.alarms.create(ALARM_FETCH, {
    periodInMinutes: Math.max(5, Number(cfg.interval) || 10),
  });
  await chrome.alarms.create(ALARM_TICK, {
    periodInMinutes: 1,
  });

  // Schedule a targeted alarm right at the next warning or state transition
  let earliestTrigger = null;
  for (const [startMs, endMs] of status.mergedIntervals || []) {
    for (const mins of cfg.mins || []) {
      const warnMs = startMs - mins * 60_000;
      if (warnMs > nowMs && (earliestTrigger === null || warnMs < earliestTrigger)) {
        earliestTrigger = warnMs;
      }
    }
    if (startMs > nowMs && (earliestTrigger === null || startMs < earliestTrigger)) {
      earliestTrigger = startMs;
    }
    if (endMs > nowMs && (earliestTrigger === null || endMs < earliestTrigger)) {
      earliestTrigger = endMs;
    }
  }

  if (earliestTrigger !== null) {
    // Chrome requires at least ~30s in future for alarms or fires immediately on next boundary
    const when = Math.max(nowMs + 5_000, earliestTrigger + 1_000);
    await chrome.alarms.create(ALARM_NEXT, { when });
  } else {
    await chrome.alarms.clear(ALARM_NEXT);
  }
}

async function checkNotifications(cfg, status, nowMs) {
  const meta = await chrome.storage.local.get(["lastEvalMs", "notifiedKeys"]);
  const prevMs = typeof meta.lastEvalMs === "number" ? meta.lastEvalMs : nowMs;
  const notifiedList = Array.isArray(meta.notifiedKeys) ? meta.notifiedKeys : [];
  const notified = new Set(notifiedList);

  // Skip notifications across long sleep gaps (> 3 minutes)
  if (nowMs - prevMs <= 180_000 && nowMs >= prevMs) {
    for (const [startMs, endMs] of status.mergedIntervals || []) {
      const startLabel = formatHHMM(new Date(startMs));
      const endLabel = formatHHMM(new Date(endMs));

      // Якщо через пропуск спрацювало кілька порогів одразу — показуємо лише найближчий,
      // і не попереджаємо, якщо відключення вже почалось.
      const due = [];
      for (const mins of cfg.mins || []) {
        const warnMs = startMs - mins * 60_000;
        const key = `warn:${startMs}:${mins}`;
        if (!notified.has(key) && prevMs < warnMs && warnMs <= nowMs) {
          notified.add(key);
          if (nowMs < startMs) due.push(mins);
        }
      }
      if (due.length > 0) {
        await emitWarning(Math.min(...due), cfg, startLabel, endLabel);
      }

      if (cfg.notify_off) {
        const keyOff = `off:${startMs}`;
        if (!notified.has(keyOff) && prevMs < startMs && startMs <= nowMs) {
          notified.add(keyOff);
          await emitNotification(
            "Планове відключення",
            `Черга ${cfg.queue}: відключення з ${startLabel} до ${endLabel}.`,
            "off",
            cfg
          );
        }
      }

      if (cfg.notify_on) {
        const keyOn = `on:${endMs}`;
        if (!notified.has(keyOn) && prevMs < endMs && endMs <= nowMs) {
          notified.add(keyOn);
          await emitNotification(
            "Світло має з'явитися",
            `Черга ${cfg.queue}: планове відключення завершилось о ${endLabel}.`,
            "on",
            cfg
          );
        }
      }
    }
  }

  const trimmed = [...notified].slice(-200);
  await chrome.storage.local.set({
    lastEvalMs: nowMs,
    notifiedKeys: trimmed,
  });
}

async function evaluateAndSync({ checkAlerts = true } = {}) {
  const nowMs = Date.now();
  const cfg = await loadConfig();
  const cache = await loadCache(cacheKey(cfg));
  const status = computeStatus(cache.days, new Date(nowMs));

  await updateBadge(cfg, status, nowMs);
  await scheduleAlarms(cfg, status, nowMs);
  if (checkAlerts) {
    await checkNotifications(cfg, status, nowMs);
  }
  return { cfg, cache, status };
}

async function refreshSchedule() {
  const cfg = await loadConfig();
  const key = cacheKey(cfg);
  const prevCache = await loadCache(key);
  try {
    const { days, queues, notice } = await fetchFromSource(cfg.sourceKey, cfg.queue);
    await saveCache(key, days, Date.now(), null, { notice, queues });
  } catch (err) {
    await saveCache(
      key,
      prevCache.days,
      prevCache.fetchedAt,
      err instanceof Error ? err.message : String(err),
      { notice: prevCache.notice, queues: prevCache.queues }
    );
  }
  return evaluateAndSync({ checkAlerts: true });
}

chrome.notifications.onClicked.addListener((id) => {
  chrome.notifications.clear(id);
});

chrome.runtime.onInstalled.addListener(() => {
  refreshSchedule();
});

chrome.runtime.onStartup.addListener(() => {
  refreshSchedule();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_FETCH) {
    refreshSchedule();
  } else if (alarm.name === ALARM_TICK || alarm.name === ALARM_NEXT) {
    evaluateAndSync({ checkAlerts: true });
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target === "offscreen") return false;

  (async () => {
    if (message.type === "refresh") {
      const res = await refreshSchedule();
      sendResponse({ ok: true, ...res });
    } else if (message.type === "configChanged") {
      if (message.sourceChanged || message.queueChanged) {
        await chrome.storage.local.set({ notifiedKeys: [] });
        const res = await refreshSchedule();
        sendResponse({ ok: true, ...res });
      } else {
        const res = await evaluateAndSync({ checkAlerts: false });
        sendResponse({ ok: true, ...res });
      }
    } else if (message.type === "testNotification") {
      const { cfg, status } = await evaluateAndSync({ checkAlerts: false });
      let result;
      if (message.mins) {
        // Тест конкретного порогу: показує саме те, що побачить користувач за N хвилин.
        const startLabel = formatHHMM(new Date(Date.now() + message.mins * 60_000));
        const endLabel = formatHHMM(new Date(Date.now() + (message.mins + 120) * 60_000));
        result = await emitWarning(Number(message.mins), cfg, startLabel, endLabel, {
          forceSound: true,
          test: true,
        });
      } else {
        result = await emitNotification(
          `Черга ${cfg.queue}`,
          `Тестове сповіщення. Поточний статус: ${status.headline}.`,
          status.state,
          cfg,
          true
        );
      }
      sendResponse({ ok: true, ...result });
    } else if (message.type === "notificationPermission") {
      sendResponse({ ok: true, permission: await getNotificationPermission() });
    } else if (message.type === "previewSound") {
      const cfg = await loadConfig();
      await playSound(cfg.sound_preset, cfg.volume);
      sendResponse({ ok: true });
    } else if (message.type === "syncBadge") {
      const res = await evaluateAndSync({ checkAlerts: false });
      sendResponse({ ok: true, ...res });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
  });

  return true;
});
