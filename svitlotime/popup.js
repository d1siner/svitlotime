import {
  INTERVALS,
  cacheKey,
  QUEUES,
  SOUND_PRESETS,
  WARNING_MINUTES,
  warningLevel,
  computeStatus,
  formatCountdown,
  formatHHMMSS,
  loadCache,
  loadConfig,
  saveConfig,
} from "./shared.js";
import {
  buildCatalog,
  describeSource,
  findInCatalog,
  loadYasnoRegions,
} from "./sources.js";

const el = {
  headerDot: document.getElementById("headerDot"),
  queueBadge: document.getElementById("queueBadge"),
  tabBtnStatus: document.getElementById("tabBtnStatus"),
  tabBtnSettings: document.getElementById("tabBtnSettings"),
  tabStatus: document.getElementById("tabStatus"),
  tabSettings: document.getElementById("tabSettings"),
  heroCard: document.getElementById("heroCard"),
  heroDot: document.getElementById("heroDot"),
  heroHeadline: document.getElementById("heroHeadline"),
  heroSubline: document.getElementById("heroSubline"),
  heroCountdown: document.getElementById("heroCountdown"),
  scheduleList: document.getElementById("scheduleList"),
  updatedLabel: document.getElementById("updatedLabel"),
  refreshBtn: document.getElementById("refreshBtn"),
  sourceLine: document.getElementById("sourceLine"),
  noticeBox: document.getElementById("noticeBox"),
  selRegion: document.getElementById("selRegion"),
  selOperator: document.getElementById("selOperator"),
  rowOperator: document.getElementById("rowOperator"),
  regionHint: document.getElementById("regionHint"),
  selQueue: document.getElementById("selQueue"),
  selInterval: document.getElementById("selInterval"),
  chkNotifyOff: document.getElementById("chkNotifyOff"),
  chkNotifyOn: document.getElementById("chkNotifyOn"),
  warnCheckboxes: document.getElementById("warnCheckboxes"),
  warnTestButtons: document.getElementById("warnTestButtons"),
  permHint: document.getElementById("permHint"),
  chkSoundOn: document.getElementById("chkSoundOn"),
  selSound: document.getElementById("selSound"),
  rngVolume: document.getElementById("rngVolume"),
  volValue: document.getElementById("volValue"),
  previewSoundBtn: document.getElementById("previewSoundBtn"),
  testNotifyBtn: document.getElementById("testNotifyBtn"),
};

let cfg = null;
let cache = { days: {}, fetchedAt: null, lastError: null };
let currentStatus = null;
let isFetching = false;
let catalog = buildCatalog([]);

function switchTab(name) {
  const isStatus = name === "status";
  el.tabBtnStatus.classList.toggle("active", isStatus);
  el.tabBtnSettings.classList.toggle("active", !isStatus);
  el.tabStatus.classList.toggle("active", isStatus);
  el.tabSettings.classList.toggle("active", !isStatus);
}

function updateCountdown() {
  if (!currentStatus || currentStatus.nextEventMs == null) {
    el.heroCountdown.textContent = "";
    return;
  }
  const diff = currentStatus.nextEventMs - Date.now();
  if (diff <= 0) {
    el.heroCountdown.textContent = "Оновлення стану...";
    recomputeAndRender();
    return;
  }
  let prefix = "Через:";
  if (currentStatus.state === "off") prefix = "Залишилось до увімкнення:";
  else if (currentStatus.state === "on") prefix = "До вимкнення:";
  el.heroCountdown.textContent = `${prefix} ${formatCountdown(diff)}`;
}

function renderScheduleList(status) {
  el.scheduleList.replaceChildren();

  if (!status.dayViews || status.dayViews.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      "Немає доступних даних графіка.\nНатисніть «Оновити» для запиту до API.";
    el.scheduleList.appendChild(empty);
    return;
  }

  const badgeLabels = {
    active: "ЗАРАЗ",
    next: "ДАЛІ",
    past: "минуло",
    future: "за графіком",
  };

  for (const day of status.dayViews) {
    const hdr = document.createElement("div");
    hdr.className = "day-title";
    hdr.textContent = day.title;
    el.scheduleList.appendChild(hdr);

    if (!day.slots || day.slots.length === 0) {
      const clean = document.createElement("div");
      clean.className = "no-outages";
      clean.textContent = "✓ Відключень не заплановано";
      el.scheduleList.appendChild(clean);
      continue;
    }

    for (const slot of day.slots) {
      const row = document.createElement("div");
      row.className = `slot-row slot-${slot.tag}`;

      const timeSpan = document.createElement("span");
      timeSpan.className = "slot-time";
      timeSpan.textContent = `${slot.from} — ${slot.to}`;

      const badgeSpan = document.createElement("span");
      badgeSpan.className = "slot-badge";
      badgeSpan.textContent = badgeLabels[slot.tag] || "за графіком";

      row.appendChild(timeSpan);
      row.appendChild(badgeSpan);
      el.scheduleList.appendChild(row);
    }
  }
}

function renderFooter() {
  if (isFetching) {
    el.updatedLabel.textContent = "Оновлення даних...";
    el.refreshBtn.disabled = true;
    el.refreshBtn.textContent = "Оновлення...";
    return;
  }

  el.refreshBtn.disabled = false;
  el.refreshBtn.textContent = "Оновити";

  if (cache.lastError && cache.fetchedAt) {
    el.updatedLabel.textContent = `Помилка мережі · кеш від ${formatHHMMSS(new Date(cache.fetchedAt))}`;
  } else if (cache.lastError) {
    el.updatedLabel.textContent = "Помилка оновлення (немає кешу)";
  } else if (cache.fetchedAt) {
    el.updatedLabel.textContent = `Оновлено: ${formatHHMMSS(new Date(cache.fetchedAt))}`;
  } else {
    el.updatedLabel.textContent = "Оновлено: —";
  }
}

function recomputeAndRender() {
  currentStatus = computeStatus(cache.days, new Date());
  const state = currentStatus.state;

  el.queueBadge.textContent = `Черга ${cfg.queue}`;
  el.sourceLine.textContent = describeSource(catalog, cfg.sourceKey);
  el.sourceLine.title = el.sourceLine.textContent;
  el.noticeBox.hidden = !cache.notice;
  el.noticeBox.textContent = cache.notice || "";
  el.headerDot.className = `dot dot-${state}`;
  el.heroDot.className = `dot dot-lg dot-${state}`;
  el.heroCard.className = `hero hero-${state}`;
  el.heroHeadline.textContent = currentStatus.headline;
  el.heroSubline.textContent = currentStatus.subline;

  updateCountdown();
  renderScheduleList(currentStatus);
  renderFooter();
}

function addOption(select, value, text) {
  const opt = document.createElement("option");
  opt.value = value;
  opt.textContent = text;
  select.appendChild(opt);
}

function populateSourceSelectors() {
  let hit = findInCatalog(catalog, cfg.sourceKey);
  let regions = catalog;
  if (!hit) {
    // Поточне джерело відсутнє в каталозі (напр. оновлення списку не вдалось) — показуємо як є.
    const stub = {
      key: `stub:${cfg.sourceKey}`,
      name: "Поточний регіон",
      operators: [{ key: cfg.sourceKey, name: cfg.sourceKey, provider: "?" }],
    };
    regions = [stub, ...catalog];
    hit = { region: stub, operator: stub.operators[0] };
  }

  el.selRegion.replaceChildren();
  for (const r of regions) addOption(el.selRegion, r.key, r.name);
  el.selRegion.value = hit.region.key;

  el.selOperator.replaceChildren();
  for (const o of hit.region.operators) addOption(el.selOperator, o.key, o.name);
  el.selOperator.value = cfg.sourceKey;
  el.rowOperator.hidden = hit.region.operators.length < 2;
}

function populateQueueSelect() {
  const list = cache.queues && cache.queues.length ? [...cache.queues] : [...QUEUES];
  if (!list.includes(cfg.queue)) list.push(cfg.queue);
  list.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  el.selQueue.replaceChildren();
  for (const q of list) addOption(el.selQueue, q, q);
  el.selQueue.value = cfg.queue;
}

function populateSettings() {
  populateSourceSelectors();
  populateQueueSelect();

  el.selInterval.replaceChildren();
  for (const iv of INTERVALS) {
    const opt = document.createElement("option");
    opt.value = String(iv);
    opt.textContent = `${iv} хв`;
    el.selInterval.appendChild(opt);
  }
  el.selInterval.value = String(cfg.interval);

  el.chkNotifyOff.checked = cfg.notify_off;
  el.chkNotifyOn.checked = cfg.notify_on;

  el.warnCheckboxes.replaceChildren();
  for (const mins of WARNING_MINUTES) {
    const label = document.createElement("label");
    label.className = "check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = cfg.mins.includes(mins);
    input.addEventListener("change", () => {
      const selected = [];
      for (const cb of el.warnCheckboxes.querySelectorAll("input")) {
        if (cb.checked) selected.push(Number(cb.dataset.mins));
      }
      cfg.mins = selected;
      persistConfig(false);
    });
    input.dataset.mins = String(mins);
    label.appendChild(input);
    label.append(` ${mins} хв`);
    el.warnCheckboxes.appendChild(label);
  }

  el.warnTestButtons.replaceChildren();
  for (const mins of WARNING_MINUTES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-subtle btn-sm";
    btn.textContent = `${warningLevel(mins).emoji} ${mins}`;
    btn.title = `Показати сповіщення «за ${mins} хв»`;
    btn.addEventListener("click", async () => {
      await saveConfig(cfg);
      const res = await chrome.runtime.sendMessage({ type: "testNotification", mins });
      showPermission(res?.permission);
    });
    el.warnTestButtons.appendChild(btn);
  }

  el.chkSoundOn.checked = cfg.sound_on;

  el.selSound.replaceChildren();
  for (const [key, title] of Object.entries(SOUND_PRESETS)) {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = title;
    el.selSound.appendChild(opt);
  }
  el.selSound.value = cfg.sound_preset;

  el.rngVolume.value = String(cfg.volume);
  el.volValue.textContent = `${cfg.volume}%`;
}

function showPermission(level) {
  el.permHint.hidden = level !== "denied";
}

async function persistConfig(queueChanged) {
  await saveConfig(cfg);
  const res = await chrome.runtime.sendMessage({
    type: "configChanged",
    sourceChanged: queueChanged,
  });
  if (res?.ok && res.cache) {
    cache = res.cache;
    recomputeAndRender();
  }
}

async function changeSource(sourceKey, queue) {
  if (sourceKey === cfg.sourceKey && queue === cfg.queue) return;
  cfg.sourceKey = sourceKey;
  cfg.queue = queue;
  cache = await loadCache(cacheKey(cfg));
  populateSourceSelectors();
  populateQueueSelect();
  recomputeAndRender();
  isFetching = true;
  renderFooter();
  try {
    await persistConfig(true);
  } finally {
    isFetching = false;
    populateQueueSelect();
    recomputeAndRender();
  }
}

async function refreshCatalog() {
  const { list, ok } = await loadYasnoRegions();
  catalog = buildCatalog(list);
  populateSourceSelectors();
  recomputeAndRender();
  el.regionHint.textContent = ok
    ? "Свою чергу дізнайтесь на сайті оператора за адресою."
    : "Не вдалось оновити список регіонів — показано збережений. Свою чергу дізнайтесь на сайті оператора.";
  el.regionHint.classList.toggle("warn", !ok);
}

async function triggerRefresh() {
  if (isFetching) return;
  isFetching = true;
  renderFooter();
  try {
    const res = await chrome.runtime.sendMessage({ type: "refresh" });
    if (res?.ok && res.cache) {
      cache = res.cache;
    }
  } finally {
    isFetching = false;
    populateQueueSelect();
    recomputeAndRender();
  }
}

async function init() {
  cfg = await loadConfig();
  cache = await loadCache(cacheKey(cfg));

  populateSettings();
  recomputeAndRender();

  refreshCatalog();
  chrome.runtime
    .sendMessage({ type: "notificationPermission" })
    .then((res) => showPermission(res?.permission))
    .catch(() => {});

  // Sync badge and fetch if cache is missing or older than refresh interval
  chrome.runtime.sendMessage({ type: "syncBadge" }).catch(() => {});
  const ageMs = cache.fetchedAt ? Date.now() - cache.fetchedAt : Infinity;
  if (!cache.fetchedAt || ageMs > cfg.interval * 60_000) {
    triggerRefresh();
  }

  el.tabBtnStatus.addEventListener("click", () => switchTab("status"));
  el.tabBtnSettings.addEventListener("click", () => switchTab("settings"));
  el.refreshBtn.addEventListener("click", triggerRefresh);

  el.selRegion.addEventListener("change", () => {
    const region = catalog.find((r) => r.key === el.selRegion.value);
    if (region) changeSource(region.operators[0].key, cfg.queue);
  });

  el.selOperator.addEventListener("change", () => {
    changeSource(el.selOperator.value, cfg.queue);
  });

  el.selQueue.addEventListener("change", () => {
    changeSource(cfg.sourceKey, el.selQueue.value);
  });

  el.selInterval.addEventListener("change", () => {
    cfg.interval = Number(el.selInterval.value);
    persistConfig(false);
  });

  el.chkNotifyOff.addEventListener("change", () => {
    cfg.notify_off = el.chkNotifyOff.checked;
    persistConfig(false);
  });

  el.chkNotifyOn.addEventListener("change", () => {
    cfg.notify_on = el.chkNotifyOn.checked;
    persistConfig(false);
  });

  el.chkSoundOn.addEventListener("change", () => {
    cfg.sound_on = el.chkSoundOn.checked;
    persistConfig(false);
  });

  el.selSound.addEventListener("change", () => {
    cfg.sound_preset = el.selSound.value;
    persistConfig(false);
  });

  el.rngVolume.addEventListener("input", () => {
    cfg.volume = Number(el.rngVolume.value);
    el.volValue.textContent = `${cfg.volume}%`;
  });

  el.rngVolume.addEventListener("change", () => {
    cfg.volume = Number(el.rngVolume.value);
    persistConfig(false);
  });

  el.previewSoundBtn.addEventListener("click", async () => {
    await saveConfig(cfg);
    await chrome.runtime.sendMessage({ type: "previewSound" });
  });

  el.testNotifyBtn.addEventListener("click", async () => {
    await saveConfig(cfg);
    const res = await chrome.runtime.sendMessage({ type: "testNotification" });
    showPermission(res?.permission);
  });

  setInterval(updateCountdown, 1000);
}

init();
