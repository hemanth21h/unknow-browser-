/* Soul Browser — app controller: tabs, navigation, chrome, panels. */

import {
  load, save, el, icon, esc, toast, hostOf, prettyTime, fmtBytes,
  parseAddress, sha256, debounce,
} from "./core.js";
import * as tools from "./tools.js";

const HOME = "./soul/sites/start.html";
const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  dark: false,
  adblock: true,
  clean: false,
  fontScale: 1,
  brightness: 1,
  warmth: 0,
  barPosition: "bottom",
  tabLayout: "grid",
  edgeGestures: true,
  threads: 4,
  userScript: "",
  doh: "cloudflare",
  rules: [],
  readerSize: 19,
  blockImages: false,
  desktop: false,
  oneHanded: false,
  goBackNoRefresh: true,
  memoryLimit: 5,
  tabLimit: 0,
  retentionDays: 2,
  pinnedTabs: [],
  memo: "",
};

let settings = { ...DEFAULTS, ...load("settings", {}) };
let bookmarks = load("bookmarks", []);
let history = load("history", []);
let downloads = [];
let pinned = load("pin", "");

const tabs = new Map();
let tabSeq = 0;
let activeId = null;
let privateMode = false;
let normalSession = [];
let pickerTab = null;
let readerTab = null;
let galleryImages = [];

/* ------------------------------------------------------------------ */
/* elements                                                            */
/* ------------------------------------------------------------------ */

const ui = {
  app: $("app"),
  frames: $("frames"),
  stage: $("stage"),
  omni: $("omni"),
  omniForm: $("omniForm"),
  omniLock: $("omniLock"),
  back: $("backBtn"),
  fwd: $("fwdBtn"),
  reload: $("reloadBtn"),
  tabsBtn: $("tabsBtn"),
  tabCount: $("tabCount"),
  modeChip: $("modeChip"),
  blockChip: $("blockChip"),
  blockCount: $("blockCount"),
  limited: $("limited"),
  progress: $("progress"),
  filterDim: $("filterDim"),
  filterWarm: $("filterWarm"),
  sheet: $("sheet"),
  sheetTitle: $("sheetTitle"),
  sheetBody: $("sheetBody"),
  reader: $("reader"),
  readerBody: $("readerBody"),
  gallery: $("gallery"),
  galleryGrid: $("galleryGrid"),
  galleryTag: $("galleryTag"),
  lightbox: $("lightbox"),
  lightboxImg: $("lightboxImg"),
  findbar: $("findbar"),
  findInput: $("findInput"),
  findCount: $("findCount"),
  pickerBar: $("pickerBar"),
  lock: $("lockScreen"),
  lockDots: $("lockDots"),
  lockSub: $("lockSub"),
  keypad: $("keypad"),
};

/* ------------------------------------------------------------------ */
/* settings plumbing                                                   */
/* ------------------------------------------------------------------ */

function persist() {
  if (privateMode) return;
  save("settings", settings);
}

function syncSettings() {
  tools.configure({
    adblock: settings.adblock,
    clean: settings.clean,
    dark: settings.dark,
    blockImages: settings.blockImages,
    fontScale: settings.fontScale,
    userScript: settings.userScript,
    rules: settings.rules,
    onImage: (payload) => openImageMenu(payload),
  });
  document.body.classList.toggle("bar-top", settings.barPosition === "top");
  document.body.classList.toggle("one-handed", Boolean(settings.oneHanded));
  applyViewport();
  applyFilters();
  if (!privateMode) save("settings", settings);
}

function applyFilters() {
  const dim = Math.round((1 - Number(settings.brightness || 1)) * 100) / 100;
  ui.filterDim.style.display = dim > 0.01 ? "block" : "none";
  ui.filterDim.style.opacity = String(dim);
  const warm = Math.max(0, Number(settings.warmth || 0));
  ui.filterWarm.style.display = warm > 0.01 ? "block" : "none";
  ui.filterWarm.style.opacity = String(Math.min(0.6, warm * 0.5));
}

/* ------------------------------------------------------------------ */
/* tabs                                                                */
/* ------------------------------------------------------------------ */

function current() {
  return tabs.get(activeId) || null;
}

function makeTab(url, { activate = true, privateTab = privateMode } = {}) {
  if (settings.tabLimit > 0 && tabs.size >= settings.tabLimit) {
    toast(`Tab limit reached (${settings.tabLimit}) — close one or raise the limit`);
    return null;
  }
  const id = ++tabSeq;
  const frame = document.createElement("iframe");
  frame.className = "tabframe";
  frame.setAttribute("title", "Page");
  frame.setAttribute("allow", "fullscreen; autoplay; clipboard-read; clipboard-write");

  const tab = {
    id,
    frame,
    url: "",
    title: "New tab",
    stack: [{ url, scroll: 0 }],
    index: 0,
    blocked: 0,
    media: { images: [], video: [], audio: [], files: [] },
    limited: false,
    private: privateTab,
    userScriptRan: false,
    findMarks: [],
    findIndex: 0,
    createdAt: Date.now(),
    suspended: false,
    pinned: false,
  };

  frame.addEventListener("load", () => onFrameLoad(tab));
  ui.frames.append(frame);
  tabs.set(id, tab);

  navigate(tab, url, { push: false });
  if (activate) activateTab(id);
  else frame.classList.remove("is-active");
  return tab;
}

function activateTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  activeId = id;
  resumeTab(tab);
  for (const other of tabs.values()) other.frame.classList.toggle("is-active", other.id === id);
  closeSheet();
  hideFind();
  syncChrome();
}

function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  if (id === pickerTab?.id) stopPicking();
  tab.frame.remove();
  tabs.delete(id);

  if (tabs.size === 0) {
    makeTab(HOME, { activate: true });
    return;
  }
  if (activeId === id) {
    const next = [...tabs.keys()].pop();
    activateTab(next);
  } else {
    syncChrome();
  }
}

function syncChrome() {
  const tab = current();
  ui.tabCount.textContent = String(tabs.size);
  ui.modeChip.textContent = privateMode ? "Private" : "Normal";
  ui.modeChip.classList.toggle("private", privateMode);
  document.documentElement.classList.toggle("is-private", privateMode);

  if (!tab) {
    ui.omni.value = "";
    return;
  }
  if (document.activeElement !== ui.omni) ui.omni.value = tab.url;
  ui.back.disabled = tab.index <= 0;
  ui.fwd.disabled = tab.index >= tab.stack.length - 1;
  ui.limited.hidden = !tab.limited;
  ui.blockChip.hidden = !settings.adblock || !tab.blocked;
  ui.blockCount.textContent = String(tab.blocked || 0);
  ui.omniLock.style.opacity = tab.url.startsWith("https://") || tab.url.includes("/sites/") ? "1" : ".4";
  ui.omniLock.style.color = tab.url.startsWith("https://") ? "var(--accent)" : "var(--muted)";
}

function navigate(tab, url, { push = true, scroll = 0 } = {}) {
  if (!tab || !url) return;
  // Sign-in pages (accounts.google.com, /login paths on big sites) refuse to be
  // framed, so open them in a real window where the login flow actually works.
  if (push && needsWindow(url)) {
    const opened = openInWindow(url);
    let auth = false;
    try {
      const parsed = new URL(url, location.href);
      auth = WINDOW_HOSTS.includes(parsed.host.replace(/^www\./, "")) || AUTH_PATH.test(parsed.pathname + parsed.search);
    } catch {
      /* keep the generic message */
    }
    toast(
      opened
        ? auth
          ? "Opened in a window — finish signing in there"
          : "Opened in a window — this site won't load in a frame"
        : "Allow windows for this app to open external sites"
    );
    return;
  }
  if (push) {
    const entry = tab.stack[tab.index];
    if (entry) entry.scroll = scrollOf(tab);
    tab.stack = tab.stack.slice(0, tab.index + 1);
    tab.stack.push({ url, scroll: 0 });
    tab.index = tab.stack.length - 1;
  }
  tab.url = url;
  tab.userScriptRan = false;
  tab.blocked = 0;
  startProgress();
  try {
    tab.frame.src = url;
  } catch {
    /* ignore */
  }
  syncChrome();
}

function scrollOf(tab) {
  try {
    return tab.frame.contentWindow.scrollY || tab.frame.contentDocument?.documentElement.scrollTop || 0;
  } catch {
    return 0;
  }
}

function onFrameLoad(tab) {
  let href = tab.url;
  try {
    const win = tab.frame.contentWindow;
    if (win && win.location.href !== "about:blank") href = win.location.href;
  } catch {
    /* cross-origin: keep the requested url */
  }
  tab.url = href;

  const entry = tab.stack[tab.index];
  const info = tools.onPageReady(tab, { restoreScroll: entry?.scroll || 0 });
  if (info.limited) {
    tab.title = hostOf(tab.url) || "Page";
  } else {
    tab.title = info.title || hostOf(tab.url);
  }

  if (!privateMode && !tab.private) addHistory(tab);
  stopProgress();
  enforceMemory();
  syncChrome();
  if (!ui.sheet.hidden && ui.sheetTitle.dataset.view === "tabs") renderTabsSheet();
}

function addHistory(tab) {
  const last = history[history.length - 1];
  if (last && last.url === tab.url) return;
  history.push({ url: tab.url, title: tab.title, at: Date.now() });
  if (history.length > 10) history = history.slice(-10);
  save("history", history);
}

let progressTimer = 0;
function startProgress() {
  ui.progress.classList.add("is-on");
  clearTimeout(progressTimer);
  progressTimer = setTimeout(stopProgress, 9000);
}
function stopProgress() {
  ui.progress.classList.remove("is-on");
  clearTimeout(progressTimer);
}

function goBack(tab = current()) {
  if (!tab || tab.index <= 0) return;
  const entry = tab.stack[tab.index];
  const target = tab.stack[tab.index - 1];
  // "Go back without refresh": let the frame's own history restore the page
  // from memory when it still points at the same URL (same-origin pages only).
  if (settings.goBackNoRefresh && target) {
    try {
      const win = tab.frame.contentWindow;
      if (win && win.location.href === target.url && win.history.length > 1) {
        if (entry) entry.scroll = scrollOf(tab);
        tab.index--;
        win.history.back();
        return;
      }
    } catch {
      /* cross-origin: fall through to a normal restore */
    }
  }
  if (entry) entry.scroll = scrollOf(tab);
  tab.index--;
  const dest = tab.stack[tab.index];
  navigate(tab, dest.url, { push: false, scroll: dest.scroll });
}

function goForward(tab = current()) {
  if (!tab || tab.index >= tab.stack.length - 1) return;
  tab.index++;
  const target = tab.stack[tab.index];
  navigate(tab, target.url, { push: false, scroll: target.scroll });
}

function reload(tab = current()) {
  if (!tab) return;
  startProgress();
  try {
    tab.frame.contentWindow.location.reload();
  } catch {
    tab.frame.src = tab.url;
  }
}

/* ------------------------------------------------------------------ */
/* address bar                                                         */
/* ------------------------------------------------------------------ */

function goFromOmni(raw) {
  const parsed = parseAddress(raw);
  if (!parsed) return;
  const tab = current();
  if (!tab) return;
  if (parsed.url) {
    navigate(tab, parsed.url);
    ui.omni.blur();
    return;
  }
  const url = "./soul/sites/search.html?q=" + encodeURIComponent(parsed.query);
  navigate(tab, url);
  ui.omni.blur();
}

/* ------------------------------------------------------------------ */
/* sign-in: sites that refuse to be embedded get a real window         */
/* ------------------------------------------------------------------ */

const WINDOW_HOSTS = [
  "accounts.google.com",
  "accounts.youtube.com",
  "login.microsoftonline.com",
  "login.live.com",
  "appleid.apple.com",
  "signin.aws.amazon.com",
  "accounts.spotify.com",
];

// These sites send X-Frame-Options/CSP frame-ancestors, so a frame can never show
// them: sign-in, video and search all break. A real window is the working path.
const NO_EMBED = /(^|\.)(youtube\.com|youtu\.be|google\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|linkedin\.com|netflix\.com|amazon\.[a-z.]+|reddit\.com|tiktok\.com|discord\.com|whatsapp\.com|spotify\.com|gmail\.com)$/i;

const AUTH_PATH = /\/(login|signin|sign-in|session|oauth|oauth2|authorize|ServiceLogin|AccountChooser|checkpoint|signup)(\/|[?#]|$)/i;
const AUTH_SITE = /(^|\.)(google|youtube|facebook|instagram|x|twitter|linkedin|microsoft|live|apple|amazon|github|discord|spotify|reddit|netflix|tiktok|paypal|dropbox)\./i;

function needsWindow(url) {
  try {
    const parsed = new URL(url, location.href);
    if (parsed.origin === location.origin) return false;
    const host = parsed.host.replace(/^www\./, "");
    if (WINDOW_HOSTS.includes(host)) return true;
    if (NO_EMBED.test(host)) return true;
    return AUTH_SITE.test(host) && AUTH_PATH.test(parsed.pathname + parsed.search);
  } catch {
    return false;
  }
}

function openInWindow(url) {
  if (!url) return null;
  let abs = url;
  try {
    abs = new URL(url, location.href).href;
  } catch {
    return null;
  }
  try {
    // no "noopener" here: it makes window.open return null, and we need to know
    // whether the window was actually allowed.
    const win = window.open(abs, "_blank", "popup=yes,width=1100,height=800");
    if (win) {
      try {
        win.opener = null;
      } catch {
        /* cross-origin windows can refuse, which is fine */
      }
    }
    return win;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* sheet / panels                                                      */
/* ------------------------------------------------------------------ */

function openSheet(title, view, render) {
  ui.sheetTitle.textContent = title;
  ui.sheetTitle.dataset.view = view;
  ui.sheetBody.replaceChildren(render());
  ui.sheet.hidden = false;
  document.body.classList.add("sheet-open");
}

function closeSheet() {
  ui.sheet.hidden = true;
  ui.sheetBody.replaceChildren();
  document.body.classList.remove("sheet-open");
}

function row(label, hint, control) {
  return el(
    "div",
    { class: "row" },
    el("div", { class: "row-main" }, el("b", { text: label }), hint ? el("small", { text: hint }) : null),
    control
  );
}

function switchControl(value, onChange) {
  const btn = el("button", {
    class: "switch",
    role: "switch",
    "aria-checked": String(Boolean(value)),
    "aria-label": "Toggle",
  });
  btn.addEventListener("click", () => {
    const next = btn.getAttribute("aria-checked") !== "true";
    btn.setAttribute("aria-checked", String(next));
    onChange(next);
  });
  return btn;
}

function slider(min, max, step, value, onInput, format = (v) => String(v)) {
  const out = el("span", { class: "row-val", text: format(value) });
  const input = el("input", {
    type: "range",
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
  });
  input.addEventListener("input", () => {
    const v = Number(input.value);
    out.textContent = format(v);
    onInput(v);
  });
  return el(
    "div",
    { style: "display:flex;align-items:center;gap:10px;padding:6px 2px" },
    el("div", { style: "flex:1" }, input),
    out
  );
}

function applyToAllTabs() {
  for (const tab of tabs.values()) {
    if (!tab.limited) {
      const info = tools.onPageReady(tab);
      if (!info.limited) {
        tab.blocked = info.blocked;
        tab.title = info.title || tab.title;
      }
    }
  }
  syncChrome();
}

function menuView() {
  const makes = (id, label, sub, action, on = false) => {
    const btn = el(
      "button",
      { class: "menu-item" + (on ? " is-on" : "") },
      icon(id),
      el("span", {}, label, sub ? el("small", { text: sub }) : null)
    );
    btn.addEventListener("click", () => {
      action();
    });
    return btn;
  };

  const grid = el(
    "div",
    { class: "menu-grid" },
    makes("i-plus", "New tab", null, () => {
      makeTab(HOME);
      closeSheet();
    }),
    makes("i-tabs", "Tabs", `${tabs.size} open`, () => renderTabsSheet()),
    makes("i-shield", "Ad block", settings.adblock ? "On" : "Off", () => {
      settings.adblock = !settings.adblock;
      syncSettings();
      applyToAllTabs();
      toast(settings.adblock ? "Ad blocker on" : "Ad blocker off");
      renderMenuSheet();
    }, settings.adblock),
    makes("i-block", "Block Area", "Pick element", () => startPicking(), false),
    makes("i-read", "Reader", "Clean article", () => openReader(), false),
    makes("i-image", "Images", "View only", () => openGallery(), false),
    makes("i-moon", "Dark", settings.dark ? "On" : "Off", () => {
      settings.dark = !settings.dark;
      syncSettings();
      applyToAllTabs();
      renderMenuSheet();
    }, settings.dark),
    makes("i-speak", "Read aloud", "TTS", () => speakPage(), false),
    makes("i-search", "Find", "In page", () => showFind(), false),
    makes("i-book", "Bookmarks", String(bookmarks.length), () => renderBookmarksSheet(), false),
    makes("i-clock", "History", String(history.length), () => renderHistorySheet(), false),
    makes("i-down", "Downloads", String(downloads.length), () => renderDownloadsSheet(), false),
    makes("i-sliders", "Tools", "Two pages", () => renderToolsSheet(0), false),
    makes("i-memory", "Memory saving", "Tabs & limits", () => renderMemorySheet(), false),
    makes("i-sliders", "Settings", "Layout & tools", () => renderSettingsSheet(), false),
    makes("i-dns", "DNS", "DoH lookup", () => renderDnsSheet(), false),
    makes("i-mask", privateMode ? "Leave private" : "Private mode", privateMode ? "On" : "Off", () => {
      togglePrivate();
    }, privateMode),
    makes("i-eye", "Clean mode", settings.clean ? "On" : "Off", () => {
      settings.clean = !settings.clean;
      syncSettings();
      applyToAllTabs();
      renderMenuSheet();
    }, settings.clean)
  );

  const tab = current();
  const quick = el(
    "div",
    { class: "sect" },
    el("h3", { text: "This page" }),
    tab
      ? el(
          "div",
          { class: "row" },
          el("div", { class: "row-main" },
            el("b", { text: tab.title || "Untitled" }),
            el("small", { text: tab.url })
          ),
          el("button", {
            class: "btn",
            text: bookmarks.some((b) => b.url === tab.url) ? "Saved" : "Save",
            onclick: () => {
              if (!bookmarks.some((b) => b.url === tab.url)) {
                bookmarks.unshift({ url: tab.url, title: tab.title, at: Date.now() });
                save("bookmarks", bookmarks);
                toast("Bookmark saved");
                renderMenuSheet();
              }
            },
          })
        )
      : el("p", { class: "hint", text: "No page open." }),
    el(
      "div",
      { class: "btnrow" },
      el("button", { class: "btn", onclick: () => copyLink() }, "Copy link"),
      el("button", { class: "btn", onclick: () => openInWindow(current()?.url || HOME) }, "Open in a window"),
      el("button", { class: "btn", onclick: () => window.open(current()?.url || HOME, "_blank", "noopener") }, "Open externally")
    )
  );

  return el("div", {}, grid, quick);
}

function renderMenuSheet() {
  openSheet("Menu", "menu", menuView);
}

function renderTabsSheet() {
  openSheet("Tabs", "tabs", renderTabs);
}

function renderTabs() {
  const wrap = el("div", {});
  const layoutBar = el(
    "div",
    { class: "layoutbar" },
    ...[
      ["grid", "Grid"],
      ["list", "List"],
      ["simple", "Simple"],
    ].map(([key, label]) => {
      const btn = el("button", { text: label, class: settings.tabLayout === key ? "is-on" : "" });
      btn.addEventListener("click", () => {
        settings.tabLayout = key;
        persist();
        openSheet("Tabs", "tabs", renderTabs);
      });
      return btn;
    })
  );

  const grid = el("div", { class: "tabgrid " + settings.tabLayout });
  for (const tab of [...tabs.values()].reverse()) {
    const card = el(
      "div",
      { class: "tabcard" + (tab.id === activeId ? " is-active" : "") },
      el("div", { class: "tab-card-top" },
        el("span", { class: "favicon", text: (hostOf(tab.url) || "s").charAt(0) }),
        el("span", { class: "row-val", text: tab.private ? "private" : hostOf(tab.url) || "local" })
      ),
      el("h3", { text: tab.title || "New tab" }),
      el("p", { text: tab.url }),
      el("button", {
        class: "tabclose",
        "aria-label": "Close tab",
        onclick: (event) => {
          event.stopPropagation();
          closeTab(tab.id);
          openSheet("Tabs", "tabs", renderTabs);
        },
      }, icon("i-close"))
    );
    card.addEventListener("click", () => {
      activateTab(tab.id);
      closeSheet();
    });
    grid.append(card);
  }

  wrap.append(layoutBar, grid);
  wrap.append(
    el("div", { class: "btnrow" },
      el("button", {
        class: "btn primary",
        onclick: () => {
          makeTab(HOME);
          closeSheet();
        },
      }, icon("i-plus"), "New tab")
    )
  );
  return wrap;
}

/* bookmarks / history / downloads ---------------------------------- */

function renderBookmarksSheet() {
  openSheet("Bookmarks", "bookmarks", () => {
    const wrap = el("div", {});
    if (!bookmarks.length) {
      return el("div", { class: "emptystate" },
        icon("i-book"),
        el("b", { text: "No bookmarks yet" }),
        el("p", { text: "Use Menu → Save on any page to keep it here." })
      );
    }
    const list = el("div", { class: "list" });
    for (const item of bookmarks) {
      list.append(
        el("div", { class: "listitem" },
          el("button", {
            class: "entry",
            onclick: () => {
              const tab = current();
              navigate(tab, item.url);
              closeSheet();
            },
          },
            el("b", { text: item.title || item.url }),
            el("small", { text: item.url })
          ),
          el("button", {
            class: "del",
            "aria-label": "Remove bookmark",
            onclick: () => {
              bookmarks = bookmarks.filter((b) => b.url !== item.url);
              save("bookmarks", bookmarks);
              renderBookmarksSheet();
            },
          }, icon("i-trash"))
        )
      );
    }
    wrap.append(list);
    return wrap;
  });
}

function renderHistorySheet() {
  openSheet("History", "history", () => {
    if (!history.length) {
      return el("div", { class: "emptystate" },
        icon("i-clock"),
        el("b", { text: "Nothing here yet" }),
        el("p", { text: "Pages you open are listed here. Private tabs are never recorded." })
      );
    }
    const list = el("div", { class: "list" });
    for (const item of [...history].reverse().slice(0, 120)) {
      list.append(
        el("div", { class: "listitem" },
          el("button", {
            class: "entry",
            onclick: () => {
              navigate(current(), item.url);
              closeSheet();
            },
          },
            el("b", { text: item.title || item.url }),
            el("small", { text: `${hostOf(item.url)} · ${prettyTime(item.at)}` })
          )
        )
      );
    }
    const body = el("div", {},
      list,
      el("div", { class: "btnrow" },
        el("button", {
          class: "btn danger",
          onclick: () => {
            history = [];
            save("history", history);
            renderHistorySheet();
            toast("History cleared");
          },
        }, icon("i-trash"), "Clear history")
      )
    );
    return body;
  });
}

function renderDownloadsSheet() {
  openSheet("Downloads", "downloads", () => {
    const tab = current();
    const media = tab?.media || { images: [], video: [], audio: [], files: [] };
    const wrap = el("div", {});

    const detected = [
      ...media.video.map((m) => ({ ...m, kind: "video" })),
      ...media.audio.map((m) => ({ ...m, kind: "audio" })),
      ...media.files.map((m) => ({ ...m, kind: "file" })),
    ];

    wrap.append(
      el("div", { class: "sect" },
        el("h3", { text: "Detected media" }),
        detected.length
          ? el("div", { class: "list" }, ...detected.slice(0, 40).map((item) =>
              el("div", { class: "listitem" },
                el("div", { class: "entry" },
                  el("b", { text: item.label || tools.filename(item.src) }),
                  el("small", { text: `${item.kind} · ${item.src}` })
                ),
                el("button", {
                  class: "btn",
                  text: "Get",
                  onclick: () => startDownload(item.src),
                })
              )
            ))
          : el("p", { class: "hint", text: "No video, audio or file links sniffed on this page yet. Images are in the Images tool." }),
        el("div", { class: "btnrow" },
          el("button", {
            class: "btn",
            onclick: () => {
              media.images.slice(0, 50).forEach((img) => startDownload(img.src));
            },
          }, "Download all images")
        )
      ),
      row("Threads per file", "Split the file across parallel Range requests", slider(1, 8, 1, settings.threads, (v) => {
        settings.threads = v;
        persist();
      })),
      el("div", { class: "sect" },
        el("h3", { text: "Downloads" }),
        downloads.length ? el("div", { id: "dlList" }) : el("p", { class: "hint", id: "dlEmpty", text: "Nothing downloaded in this session." })
      )
    );

    if (downloads.length) setTimeout(renderDownloadItems, 0);
    return wrap;
  });
}

function renderDownloadItems() {
  const host = document.getElementById("dlList");
  if (!host) return;
  host.replaceChildren();
  for (const item of downloads) {
    const bar = el("i");
    bar.style.width = `${Math.round((item.done / Math.max(1, item.total)) * 100)}%`;
    const threads = el("div", { class: "dl threads" });
    if (item.parts > 1) {
      const parts = item.doneParts || [];
      for (let i = 0; i < item.parts; i++) {
        const cell = el("i");
        const fill = el("b");
        const per = item.chunk || Math.ceil(item.total / item.parts);
        fill.style.right = `${100 - Math.min(100, ((parts[i] || 0) / Math.max(1, per)) * 100)}%`;
        cell.append(fill);
        threads.append(cell);
      }
    }
    const rowEl = el("div", { class: "dl" },
      el("div", { class: "dl-top" },
        el("span", { text: item.name }),
        el("span", { class: "row-val", text: item.state === "done" ? fmtBytes(item.total) : `${Math.round((item.done / Math.max(1, item.total)) * 100)}%` })
      ),
      el("div", { class: "dl-meta", text: `${item.parts} connection${item.parts === 1 ? "" : "s"} · ${item.state}` }),
      el("div", { class: "dl-bar" }, bar),
      threads
    );
    rowEl.dataset.id = item.id;
    host.append(rowEl);
  }
}

function startDownload(url) {
  if (!url) return;
  const name = tools.filename(url);
  const entry = {
    id: `d${Date.now()}${Math.random().toString(16).slice(2, 6)}`,
    name,
    url,
    state: "queued",
    done: 0,
    total: 0,
    parts: 1,
    doneParts: [],
    chunk: 0,
  };
  downloads.unshift(entry);
  if (!$("sheet").hidden && ui.sheetTitle.dataset.view === "downloads") renderDownloadsSheet();

  tools
    .downloadParallel(url, settings.threads, (tick) => {
      entry.state = "downloading";
      entry.done = tick.done;
      entry.total = tick.total;
      entry.parts = tick.parts;
      entry.doneParts = tick.doneParts;
      entry.chunk = tick.chunk;
      if (!$("sheet").hidden && ui.sheetTitle.dataset.view === "downloads") renderDownloadItems();
    })
    .then(({ blob, total, parts }) => {
      entry.state = "done";
      entry.done = total;
      entry.total = total;
      entry.parts = parts;
      const href = URL.createObjectURL(blob);
      const a = el("a", { href, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 20000);
      if (!$("sheet").hidden && ui.sheetTitle.dataset.view === "downloads") renderDownloadsSheet();
      toast(`Saved ${name} · ${fmtBytes(total)} · ${parts} connection${parts === 1 ? "" : "s"}`);
    })
    .catch((err) => {
      entry.state = "failed";
      if (!$("sheet").hidden && ui.sheetTitle.dataset.view === "downloads") renderDownloadsSheet();
      toast(`Download failed: ${err.message}`);
    });
}

/* ------------------------------------------------------------------ */
/* memory saving                                                       */
/* ------------------------------------------------------------------ */

function isPinned(tab) {
  return Boolean(tab && (tab.pinned || (settings.pinnedTabs || []).includes(tab.url)));
}

function suspendTab(tab) {
  if (!tab || tab.id === activeId || tab.suspended) return;
  try {
    tab.frame.src = "about:blank";
    tab.suspended = true;
  } catch {
    /* ignore */
  }
}

function resumeTab(tab) {
  if (!tab || !tab.suspended) return;
  tab.suspended = false;
  try {
    tab.frame.src = tab.url;
  } catch {
    /* ignore */
  }
}

function enforceMemory() {
  const limit = Math.max(1, Number(settings.memoryLimit) || 5);
  const idle = [...tabs.values()]
    .filter((tab) => tab.id !== activeId && !tab.suspended && !isPinned(tab) && !tab.private)
    .sort((a, b) => a.createdAt - b.createdAt);
  while (idle.length > limit) suspendTab(idle.shift());
}

function releaseInactive() {
  let n = 0;
  for (const tab of tabs.values()) {
    if (tab.id !== activeId && !isPinned(tab)) {
      suspendTab(tab);
      n++;
    }
  }
  toast(n ? `Released ${n} inactive page${n === 1 ? "" : "s"}` : "Nothing to release");
}

function pruneHistory() {
  const days = Math.max(1, Number(settings.retentionDays) || 2);
  const cut = Date.now() - days * 86400000;
  const kept = history.filter((item) => !item.at || item.at >= cut);
  if (kept.length !== history.length) {
    history = kept;
    save("history", history);
  }
}

/* ------------------------------------------------------------------ */
/* viewport + helpers                                                  */
/* ------------------------------------------------------------------ */

function applyViewport() {
  const stage = ui.stage;
  stage.classList.toggle("desktop", Boolean(settings.desktop));
  const frames = [...tabs.values()].map((tab) => tab.frame);
  if (!settings.desktop) {
    frames.forEach((frame) => { frame.style.width = ""; frame.style.height = ""; frame.style.transform = ""; });
    return;
  }
  const scale = Math.min(1, Math.max(0.35, stage.clientWidth / 1280));
  frames.forEach((frame) => {
    frame.style.width = "1280px";
    frame.style.height = Math.round(stage.clientHeight / scale) + "px";
    frame.style.transformOrigin = "top left";
    frame.style.transform = `scale(${scale})`;
  });
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("Clipboard is blocked here");
  }
}

async function fetchAsDataUrl(src) {
  const res = await fetch(src, { mode: "cors" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const blob = await res.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the image"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

/* ------------------------------------------------------------------ */
/* actions behind the tools sheet                                      */
/* ------------------------------------------------------------------ */

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast("Full screen is not allowed in this window");
  }
}

function translatePage() {
  const tab = current();
  if (!tab) return;
  window.open("https://translate.google.com/translate?sl=auto&tl=en&u=" + encodeURIComponent(tab.url), "_blank", "noopener");
  toast("Translation opened in a window");
}

function bookmarkCurrentPage() {
  const tab = current();
  if (!tab) return toast("No page open");
  if (bookmarks.some((b) => b.url === tab.url)) return toast("Already saved");
  bookmarks.unshift({ url: tab.url, title: tab.title, at: Date.now() });
  save("bookmarks", bookmarks);
  toast("Added to bookmarks and start page shortcuts");
}

function shareUrl() {
  const tab = current();
  const url = tab?.url || HOME;
  if (navigator.share) {
    navigator.share({ title: tab?.title || "Soul Browser", url }).catch(() => copyText(url));
    return;
  }
  copyText(url);
}

function savePage() {
  const tab = current();
  if (!tab) return;
  const doc = tools.access(tab);
  if (!doc) {
    toast("This page blocks embedding — open it in a window to save it");
    return;
  }
  const html = "<!doctype html>\n" + doc.documentElement.outerHTML;
  downloadBlob(new Blob([html], { type: "text/html" }), (tab.title || "page").replace(/[^\w.-]+/g, "-") + ".html");
  toast("Page saved");
}

function printPage() {
  const tab = current();
  if (!tab) return;
  try {
    tab.frame.contentWindow.focus();
    tab.frame.contentWindow.print();
  } catch {
    toast("Printing needs an embeddable page — open it in a window");
  }
}

function saveAllImages() {
  const tab = current();
  if (!tab) return;
  const images = tools.collectImages(tab);
  if (!images.length) return toast("No images on this page");
  images.slice(0, 40).forEach((img) => startDownload(img.src));
  toast(`Saving ${Math.min(40, images.length)} images`);
}

function cycleBrightness() {
  const steps = [1, 0.8, 0.6, 0.4];
  const i = steps.findIndex((v) => Math.abs(v - settings.brightness) < 0.02);
  settings.brightness = steps[(i + 1) % steps.length];
  applyFilters();
  persist();
  toast(`Brightness ${Math.round(settings.brightness * 100)}%`);
}

function zoomText() {
  settings.fontScale = Math.min(1.8, Number(settings.fontScale || 1) + 0.1);
  syncSettings();
  applyToAllTabs();
  toast(`Text ${Math.round(settings.fontScale * 100)}%`);
}

async function screenshotPage() {
  if (!navigator.mediaDevices?.getDisplayMedia) return toast("Screen capture is not available here");
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((r) => setTimeout(r, 300));
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 800;
    canvas.getContext("2d").drawImage(video, 0, 0);
    canvas.toBlob((blob) => blob && downloadBlob(blob, `soul-shot-${Date.now()}.png`));
    toast("Screenshot saved");
  } catch {
    toast("Screenshot cancelled");
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}

function openSourceSheet() {
  const tab = current();
  const html = tab ? tools.pageSource(tab) : "";
  openSheet("Page source", "source", () => {
    if (!html) return el("div", { class: "emptystate" }, icon("i-code"), el("b", { text: "Source not available" }), el("p", { text: "This page can't be inspected because the site blocks embedding." }));
    const pre = el("pre", { class: "sourceview", text: html.slice(0, 200000) });
    return el("div", {}, pre, el("div", { class: "btnrow" }, el("button", { class: "btn", onclick: () => copyText(html) }, "Copy source")));
  });
}

function openMemoSheet() {
  openSheet("Memo", "memo", () => {
    const area = el("textarea", { class: "field", placeholder: "Notes kept on this device…" });
    area.value = settings.memo || "";
    area.style.minHeight = "180px";
    area.addEventListener("input", debounce(() => {
      settings.memo = area.value;
      persist();
    }, 300));
    return el("div", {}, area, el("p", { class: "hint", text: "Saved in this browser only. Clear it with Clear data." }));
  });
}

function openTtsSheet() {
  openSheet("Text to speech", "tts", () => {
    const area = el("textarea", { class: "field", placeholder: "Paste text to read aloud…" });
    area.style.minHeight = "120px";
    return el("div", {}, area,
      el("div", { class: "btnrow" },
        el("button", { class: "btn primary", onclick: () => speak(area.value) }, "Read aloud"),
        el("button", { class: "btn", onclick: () => speakPage() }, "Read this page")
      )
    );
  });
}

/* ------------------------------------------------------------------ */
/* tools sheet (two pages)                                             */
/* ------------------------------------------------------------------ */

function toolPages() {
  return [
    [
      ["i-clock", "History", () => renderHistorySheet()],
      ["i-down", "Downloads", () => renderDownloadsSheet()],
      ["i-plus", "New tab", () => makeTab(HOME)],
      ["i-image", "Image viewer", () => openGallery()],
      ["i-pen", "Image generator", () => openImageGenerator()],
      ["i-saveall", "Save all images", () => saveAllImages()],
      ["i-full", "Full screen", () => toggleFullscreen()],
      ["i-moon", "Dark mode", () => { settings.dark = !settings.dark; syncSettings(); applyToAllTabs(); toast(settings.dark ? "Forced dark on" : "Forced dark off"); }],
      ["i-translate", "Translate", () => translatePage()],
      ["i-speak", "Read aloud", () => speakPage()],
      ["i-tts", "Text to Speech", () => openTtsSheet()],
      ["i-book", "Add current page", () => bookmarkCurrentPage()],
      ["i-share", "Share URL", () => shareUrl()],
      ["i-search", "Find in page", () => showFind()],
      ["i-savepage", "Save page", () => savePage()],
      ["i-print", "Print / PDF", () => printPage()],
    ],
    [
      ["i-dns", "DNS", () => renderDnsSheet()],
      ["i-shield", "Ad blocker", () => { settings.adblock = !settings.adblock; syncSettings(); applyToAllTabs(); toast(settings.adblock ? "Ad blocker on" : "Ad blocker off"); }],
      ["i-block", "Block area", () => startPicking()],
      ["i-noimg", "Block images", () => { settings.blockImages = !settings.blockImages; syncSettings(); applyToAllTabs(); toast(settings.blockImages ? "Images blocked" : "Images shown"); }],
      ["i-desktop", "Desktop", () => { settings.desktop = !settings.desktop; syncSettings(); toast(settings.desktop ? "Desktop viewport" : "Fit to screen"); }],
      ["i-cam", "Screenshot", () => screenshotPage()],
      ["i-filter", "Screen filter", () => openSettingsTools()],
      ["i-sun", "Brightness", () => cycleBrightness()],
      ["i-textsize", "Text size", () => openSettingsTools()],
      ["i-zoomtext", "Text zoom in", () => zoomText()],
      ["i-pen", "Image editor", () => openImageEditor()],
      ["i-hand", "One-handed mode", () => { settings.oneHanded = !settings.oneHanded; syncSettings(); toast(settings.oneHanded ? "One-handed layout" : "Full layout"); }],
      ["i-code", "Page source", () => openSourceSheet()],
      ["i-note", "Memo", () => openMemoSheet()],
      ["i-trash", "Clear data", () => clearBrowsingData()],
    ],
  ];
}

function renderToolsSheet(page = 0) {
  openSheet("Tools", "tools", () => {
    const pages = toolPages();
    const wrap = el("div", {});
    const bar = el("div", { class: "layoutbar" },
      ...["Page 1", "Page 2"].map((label, i) => {
        const b = el("button", { text: label, class: i === page ? "is-on" : "" });
        b.addEventListener("click", () => renderToolsSheet(i));
        return b;
      })
    );
    const grid = el("div", { class: "menu-grid" });
    pages[page].forEach(([iconId, label, action]) => {
      const btn = el("button", { class: "menu-item" }, icon(iconId), el("span", {}, label));
      btn.addEventListener("click", () => {
        closeSheet();
        action();
      });
      grid.append(btn);
    });
    wrap.append(bar, grid,
      el("div", { class: "btnrow" },
        el("button", { class: "btn", onclick: () => renderToolsSheet(page === 0 ? 1 : 0) }, page === 0 ? "More tools" : "Back to page 1")
      )
    );
    return wrap;
  });
}

function openSettingsTools() {
  renderSettingsSheet();
}

function clearBrowsingData() {
  bookmarks = [];
  history = [];
  downloads = [];
  settings.memo = "";
  save("bookmarks", bookmarks);
  save("history", history);
  persist();
  toast("Browsing data cleared");
  closeSheet();
}

/* ------------------------------------------------------------------ */
/* image menu                                                          */
/* ------------------------------------------------------------------ */

function openImageMenu({ tab, src, alt }) {
  if (!src) return;
  openSheet("Image", "image", () => {
    const wrap = el("div", {});
    const thumb = el("img", { src, alt: alt || "", class: "imagemenu-thumb", loading: "lazy" });
    const item = (label, action, danger = false) => {
      const b = el("button", { class: "listitem entry" }, icon(danger ? "i-trash" : "i-go"), el("span", {}, label));
      b.addEventListener("click", () => { closeSheet(); action(); });
      return b;
    };
    wrap.append(
      thumb,
      el("p", { class: "hint", text: alt || tools.filename(src) }),
      el("div", { class: "list" },
        item("Preview image", () => { ui.lightboxImg.src = src; ui.lightbox.hidden = false; }),
        item("View image", () => window.open(src, "_blank", "noopener")),
        item("Open image in new tab", () => window.open(src, "_blank", "noopener")),
        item("Save image", () => startDownload(src)),
        item("Save all images", () => saveAllImages()),
        item("Search by image", () => window.open("https://lens.google.com/uploadbyurl?url=" + encodeURIComponent(src), "_blank", "noopener")),
        item("Copy image URL", () => copyText(src)),
        item("Share image URL", () => shareImageUrl(src)),
        item("Share image", () => shareImage(src)),
        item("Set as wallpaper", () => setAsWallpaper(src)),
        item("Block image", () => blockImage(tab, src)),
        item("Block area", () => startPicking()),
        item("Close", () => {})
      )
    );
    return wrap;
  });
}

async function shareImageUrl(src) {
  if (navigator.share) {
    try { await navigator.share({ url: src }); return; } catch { /* fall through */ }
  }
  copyText(src);
}

async function shareImage(src) {
  try {
    const res = await fetch(src, { mode: "cors" });
    const blob = await res.blob();
    const file = new File([blob], tools.filename(src), { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
    startDownload(src);
  } catch {
    toast("This image can't be shared from here — saving instead");
    startDownload(src);
  }
}

async function setAsWallpaper(src) {
  try {
    const data = await fetchAsDataUrl(src);
    let state = {};
    try { state = JSON.parse(localStorage.getItem("soul.start") || "{}"); } catch { state = {}; }
    state.bg = data;
    localStorage.setItem("soul.start", JSON.stringify(state));
    toast("Wallpaper set — open the start page to see it");
  } catch {
    toast("That image can't be downloaded, so it can't be a wallpaper");
  }
}

function blockImage(tab, src) {
  if (!tab) return;
  const selector = `img[src=${JSON.stringify(src)}]`;
  settings.rules.unshift({ selector, host: hostOf(tab.url), at: Date.now() });
  syncSettings();
  applyToAllTabs();
  toast("Image blocked on " + hostOf(tab.url));
}

/* ------------------------------------------------------------------ */
/* image editor                                                        */
/* ------------------------------------------------------------------ */

function openImageEditor() {
  const tab = current();
  const images = tab ? tools.collectImages(tab) : [];
  if (!images.length) return toast("Open a page with images first");
  const src = images[0].src;
  openSheet("Image editor", "editor", () => {
    const canvas = el("canvas", { class: "editor-canvas" });
    const state = { rotate: 0, flip: false, gray: false, img: null };
    const draw = () => {
      if (!state.img) return;
      const iw = state.img.naturalWidth;
      const ih = state.img.naturalHeight;
      const swap = state.rotate % 180 !== 0;
      canvas.width = swap ? ih : iw;
      canvas.height = swap ? iw : ih;
      const ctx = canvas.getContext("2d");
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((state.rotate * Math.PI) / 180);
      ctx.scale(state.flip ? -1 : 1, 1);
      if (state.gray) ctx.filter = "grayscale(1)";
      ctx.drawImage(state.img, -iw / 2, -ih / 2);
      ctx.restore();
    };
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => { state.img = img; draw(); };
    img.onerror = () => toast("That image can't be edited (cross-origin)");
    img.src = src;

    return el("div", {},
      canvas,
      el("div", { class: "btnrow" },
        el("button", { class: "btn", onclick: () => { state.rotate = (state.rotate + 90) % 360; draw(); } }, "Rotate"),
        el("button", { class: "btn", onclick: () => { state.flip = !state.flip; draw(); } }, "Flip"),
        el("button", { class: "btn", onclick: () => { state.gray = !state.gray; draw(); } }, "Grayscale"),
        el("button", { class: "btn primary", onclick: () => canvas.toBlob((b) => b && downloadBlob(b, "soul-edit.png")) }, "Download")
      )
    );
  });
}

function openImageGenerator() {
  openSheet("Image generator", "imagegen", () => {
    const wrap = el("div", {});
    const prompt = el("input", { class: "field", type: "text", placeholder: "A neon city at night, watercolor style…" });
    const canvas = el("canvas", { class: "editor-canvas" });
    canvas.width = 512; canvas.height = 512;
    const statusEl = el("p", { class: "hint", text: "Generate an image online (no key needed) or create one on the canvas." });

    function drawCanvas() {
      const ctx = canvas.getContext("2d");
      const w = canvas.width, h = canvas.height;
      const g = ctx.createLinearGradient(0, 0, w, h);
      const hues = [Math.random() * 360, Math.random() * 360, Math.random() * 360];
      g.addColorStop(0, `hsl(${hues[0]},70%,55%)`);
      g.addColorStop(0.5, `hsl(${hues[1]},60%,40%)`);
      g.addColorStop(1, `hsl(${hues[2]},70%,25%)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 18; i++) {
        ctx.beginPath();
        ctx.arc(Math.random() * w, Math.random() * h, 20 + Math.random() * 60, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${Math.random() * 360},80%,70%,${0.15 + Math.random() * 0.35})`;
        ctx.fill();
      }
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ctx.font = "bold 18px system-ui";
      ctx.textAlign = "center";
      ctx.fillText(prompt.value.trim() || "Soul image", w / 2, h - 24);
    }

    wrap.append(
      el("label", { class: "field", style: "display:block;margin:0 0 10px" }, prompt),
      el("div", { class: "btnrow" },
        el("button", {
          class: "btn primary",
          onclick: () => {
            const q = prompt.value.trim();
            if (!q) return toast("Type a prompt first");
            const url = "https://image.pollinations.ai/prompt/" + encodeURIComponent(q) + "?width=512&height=512&nologo=true";
            window.open(url, "_blank", "noopener");
            toast("Generating image in a new tab");
          },
        }, "Generate online"),
        el("button", { class: "btn", onclick: () => { drawCanvas(); toast("Canvas image created"); } }, "Generate on canvas"),
        el("button", { class: "btn", onclick: () => canvas.toBlob((b) => b && downloadBlob(b, "soul-generated.png")) }, "Download canvas")
      ),
      statusEl,
      canvas,
      el("p", { class: "hint", text: "The online generator is free and needs no account. The canvas version is random artwork with your text." })
    );
    return wrap;
  });
}

/* ------------------------------------------------------------------ */
/* memory saving sheet                                                 */
/* ------------------------------------------------------------------ */

function renderMemorySheet() {
  openSheet("Memory saving", "memory", () => {
    const wrap = el("div", {});
    const section = (title, ...kids) => el("div", { class: "sect" }, el("h3", { text: title }), ...kids);

    wrap.append(
      section("Page",
        row("Go back without refresh", "Uses the page's own history where the frame allows it", switchControl(settings.goBackNoRefresh, (v) => {
          settings.goBackNoRefresh = v;
          persist();
        })),
        row("Memory limit", "Inactive pages kept in memory: " + settings.memoryLimit,
          slider(1, 12, 1, settings.memoryLimit, (v) => {
            settings.memoryLimit = v;
            persist();
            enforceMemory();
          })),
        el("p", { class: "hint", text: "Beyond the limit, the oldest inactive pages are released and reloaded when you return to them." })
      ),
      section("Tabs",
        row("Open limit", settings.tabLimit ? String(settings.tabLimit) + " tabs" : "Unlimited",
          slider(0, 20, 1, settings.tabLimit, (v) => {
            settings.tabLimit = v;
            persist();
            renderMemorySheet();
          }, (v) => (v ? String(v) : "∞"))),
        row("Release inactive tabs now", "Keeps the pinned pages",
          el("button", { class: "btn", text: "Release", onclick: () => releaseInactive() }))
      ),
      section("Memory release prevention list",
        (() => {
          const tab = current();
          const pinned = settings.pinnedTabs || [];
          const list = el("div", { class: "list" });
          if (!pinned.length) list.append(el("p", { class: "hint", text: "No pages pinned. Pin the page you want kept in memory." }));
          pinned.forEach((url) => {
            list.append(el("div", { class: "listitem" },
              el("div", { class: "entry" }, el("b", { text: hostOf(url) }), el("small", { text: url })),
              el("button", {
                class: "del",
                "aria-label": "Unpin",
                onclick: () => {
                  settings.pinnedTabs = pinned.filter((u) => u !== url);
                  persist();
                  renderMemorySheet();
                },
              }, icon("i-trash"))
            ));
          });
          return el("div", {},
            list,
            el("div", { class: "btnrow" },
              el("button", {
                class: "btn",
                text: settings.pinnedTabs?.includes(tab?.url || "") ? "Unpin this page" : "Pin this page",
                onclick: () => {
                  if (!tab) return;
                  const has = settings.pinnedTabs.includes(tab.url);
                  settings.pinnedTabs = has ? settings.pinnedTabs.filter((u) => u !== tab.url) : [...settings.pinnedTabs, tab.url];
                  persist();
                  toast(has ? "Unpinned" : "Pinned — kept out of memory release");
                  renderMemorySheet();
                },
              })
            )
          );
        })()
      ),
      section("History retention",
        row("Keep history for", settings.retentionDays + " day" + (settings.retentionDays === 1 ? "" : "s"),
          slider(1, 30, 1, settings.retentionDays, (v) => {
            settings.retentionDays = v;
            persist();
            pruneHistory();
          }))
      )
    );
    return wrap;
  });
}

/* settings --------------------------------------------------------- */

function renderSettingsSheet() {
  openSheet("Settings", "settings", () => {
    const wrap = el("div", {});

    const section = (title, ...children) => el("div", { class: "sect" }, el("h3", { text: title }), ...children);

    wrap.append(
      section("Layout & one-handed use",
        row("Toolbar position", "Keep controls at the bottom for one-handed use",
          el("div", { class: "btnrow", style: "margin:0" },
            ...[["bottom", "Bottom"], ["top", "Top"]].map(([key, label]) => {
              const b = el("button", { class: "btn" + (settings.barPosition === key ? " primary" : ""), text: label });
              b.addEventListener("click", () => {
                settings.barPosition = key;
                syncSettings();
                renderSettingsSheet();
              });
              return b;
            })
          )
        ),
        row("Tab layout", "Grid, list or simple rows",
          el("div", { class: "btnrow", style: "margin:0" },
            ...[["grid", "Grid"], ["list", "List"], ["simple", "Simple"]].map(([key, label]) => {
              const b = el("button", { class: "btn" + (settings.tabLayout === key ? " primary" : ""), text: label });
              b.addEventListener("click", () => {
                settings.tabLayout = key;
                persist();
                renderSettingsSheet();
              });
              return b;
            })
          )
        ),
        row("Edge swipe gestures", "Swipe from the screen edge to go back or forward", switchControl(settings.edgeGestures, (v) => {
          settings.edgeGestures = v;
          persist();
        }))
      ),

      section("Page tools",
        row("Ad blocker", "Host list + cosmetic filtering on inspectable pages", switchControl(settings.adblock, (v) => {
          settings.adblock = v;
          syncSettings();
          applyToAllTabs();
        })),
        row("Clean mode", "Strip sidebars, promos and clutter", switchControl(settings.clean, (v) => {
          settings.clean = v;
          syncSettings();
          applyToAllTabs();
        })),
        row("Forced dark theme", "Invert every page you open", switchControl(settings.dark, (v) => {
          settings.dark = v;
          syncSettings();
          applyToAllTabs();
        })),
        row("Text size", "Overrides site typography",
          slider(0.8, 1.6, 0.05, settings.fontScale, (v) => {
            settings.fontScale = v;
            syncSettings();
            applyToAllTabs();
          }, (v) => `${Math.round(v * 100)}%`)
        )
      ),

      section("Screen filter",
        row("Brightness", "Dims the page without re-rendering it", null),
        slider(0.4, 1, 0.02, settings.brightness, (v) => {
          settings.brightness = v;
          applyFilters();
          persist();
        }, (v) => `${Math.round(v * 100)}%`),
        row("Blue light", "Warm overlay over the page", null),
        slider(0, 1, 0.05, settings.warmth, (v) => {
          settings.warmth = v;
          applyFilters();
          persist();
        }, (v) => `${Math.round(v * 100)}%`)
      ),

      section("Block Area rules",
        settings.rules.length
          ? el("div", { class: "list" }, ...settings.rules.map((rule) =>
              el("div", { class: "listitem" },
                el("div", { class: "entry" },
                  el("b", { text: rule.selector }),
                  el("small", { text: rule.host })
                ),
                el("button", {
                  class: "del",
                  "aria-label": "Remove rule",
                  onclick: () => {
                    settings.rules = settings.rules.filter((r) => !(r.host === rule.host && r.selector === rule.selector));
                    persist();
                    syncSettings();
                    applyToAllTabs();
                    renderSettingsSheet();
                  },
                }, icon("i-trash"))
              )
            ))
          : el("p", { class: "hint", text: "No elements hidden yet. Open Menu → Block Area and tap something on a page." })
      ),

      section("Privacy & security",
        row("App lock", pinned ? "PIN is set · ask on launch" : "Protect the browser with a 4-digit PIN",
          el("div", { class: "btnrow", style: "margin:0" },
            el("button", {
              class: "btn" + (pinned ? "" : " primary"),
              text: pinned ? "Change" : "Set PIN",
              onclick: () => askForNewPin(),
            }),
            pinned
              ? el("button", {
                  class: "btn danger",
                  text: "Remove",
                  onclick: () => {
                    pinned = "";
                    save("pin", "");
                    toast("App lock removed");
                    renderSettingsSheet();
                  },
                })
              : null
          )
        ),
        row("Private mode", privateMode ? "On — nothing is being saved" : "Off",
          switchControl(privateMode, () => togglePrivate())
        )
      ),

      section("Developer",
        el("p", { class: "hint", text: "Runs after every page load in frames the browser can inspect. Reload the page to apply changes." }),
        (() => {
          const area = el("textarea", { class: "field", spellcheck: "false", placeholder: "document.body.dataset.soul = 'hi';" });
          area.value = settings.userScript || "";
          area.addEventListener("input", debounce(() => {
            settings.userScript = area.value;
            persist();
            tools.configure({ userScript: settings.userScript });
          }, 350));
          return area;
        })(),
        el("div", { class: "btnrow" },
          el("button", {
            class: "btn",
            text: "Run on this page",
            onclick: () => {
              const tab = current();
              if (!tab) return;
              tab.userScriptRan = false;
              const info = tools.onPageReady(tab);
              toast(info.limited ? "This frame can't be inspected" : "Script injected");
            },
          }),
          el("button", {
            class: "btn danger",
            text: "Clear",
            onclick: () => {
              settings.userScript = "";
              syncSettings();
              renderSettingsSheet();
            },
          })
        )
      ),

      el("div", { class: "sect" },
        el("h3", { text: "Storage" }),
        el("div", { class: "btnrow" },
          el("button", {
            class: "btn danger",
            onclick: () => {
              bookmarks = [];
              history = [];
              settings = { ...DEFAULTS };
              pinned = "";
              save("bookmarks", bookmarks);
              save("history", history);
              save("pin", "");
              save("settings", settings);
              syncSettings();
              applyToAllTabs();
              renderSettingsSheet();
              toast("Local data cleared");
            },
          }, icon("i-trash"), "Clear browsing data")
        ),
        el("p", { class: "hint", text: "Bookmarks, history, block rules, PIN and preferences live in this browser's local storage only." })
      )
    );

    return wrap;
  });
}

/* DNS -------------------------------------------------------------- */

function renderDnsSheet() {
  openSheet("DNS", "dns", () => {
    const wrap = el("div", {});
    const input = el("input", { class: "field", placeholder: "example.com", spellcheck: "false" });
    const typeSel = el("select", { class: "field", style: "max-width:110px" },
      ...["A", "AAAA", "MX", "TXT"].map((t) => el("option", { value: t, text: t }))
    );
    const provSel = el("select", { class: "field" },
      ...Object.entries(tools.DOH_PROVIDERS).map(([key, conf]) =>
        el("option", { value: key, text: conf.label, selected: settings.doh === key })
      )
    );
    const out = el("div", { class: "list" });

    const run = async () => {
      const host = input.value.trim();
      if (!host) return;
      out.replaceChildren(el("p", { class: "hint", text: "Resolving…" }));
      try {
        const answers = await tools.dnsLookup(host, typeSel.value, provSel.value);
        if (!answers.length) {
          out.replaceChildren(el("p", { class: "hint", text: "No records returned." }));
          return;
        }
        out.replaceChildren(...answers.map((a) =>
          el("div", { class: "listitem" },
            el("div", { class: "entry" },
              el("b", { text: a.data, style: "font-family:var(--mono);font-size:12px" }),
              el("small", { text: `${a.name} · type ${a.type} · ttl ${a.ttl}s` })
            )
          )
        ));
      } catch (err) {
        out.replaceChildren(el("p", { class: "hint", text: `Lookup failed: ${err.message}` }));
      }
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") run();
    });

    wrap.append(
      el("div", { class: "sect" },
        el("h3", { text: "DNS-over-HTTPS lookup" }),
        el("div", { style: "display:flex;gap:8px;margin-bottom:8px" }, input, typeSel),
        provSel,
        el("div", { class: "btnrow" },
          el("button", { class: "btn primary", text: "Resolve", onclick: run })
        ),
        el("p", { class: "hint", text: "Queries go straight to the resolver over HTTPS. On Android, Soul Browser routes the whole device through a local VpnService TUN interface; a web page can't take over system DNS, so this build resolves on demand instead." }),
        out
      )
    );
    return wrap;
  });
}

/* ------------------------------------------------------------------ */
/* tools: block area, reader, gallery, TTS, find                       */
/* ------------------------------------------------------------------ */

function startPicking() {
  const tab = current();
  if (!tab) return;
  const ok = tools.startPicker(tab, {
    onPick: ({ selector, host }) => {
      settings.rules.unshift({ selector, host, at: Date.now() });
      persist();
      toast(`Hidden on ${host}`);
      syncSettings();
      applyToAllTabs();
      stopPicking();
    },
    onExit: () => stopPicking(),
  });
  if (!ok) {
    toast("This page can't be inspected — Block Area needs an embeddable page");
    return;
  }
  pickerTab = tab;
  closeSheet();
  ui.pickerBar.hidden = false;
}

function stopPicking() {
  tools.stopPicker();
  pickerTab = null;
  ui.pickerBar.hidden = true;
}

/* reader ----------------------------------------------------------- */

function openReader() {
  const tab = current();
  if (!tab) return;
  const article = tools.extractArticle(tab);
  if (!article) {
    toast("Reader Mode needs an inspectable page");
    return;
  }
  readerTab = tab;
  ui.readerBody.style.fontSize = `${settings.readerSize || 19}px`;
  ui.readerBody.innerHTML =
    `<h1>${esc(article.title)}</h1>` +
    `<p class="byline">${esc(article.byline || hostOf(tab.url))} · ${article.minutes} min read · ${article.words} words</p>` +
    article.html;
  ui.reader.hidden = false;
  ui.readerBody.scrollTop = 0;
}

function closeReader() {
  ui.reader.hidden = true;
  stopSpeech();
}

/* gallery ---------------------------------------------------------- */

function openGallery() {
  const tab = current();
  if (!tab) return;
  galleryImages = tools.collectImages(tab);
  if (!galleryImages.length) {
    toast("No images found on this page");
    return;
  }
  ui.galleryTag.textContent = `Images · ${galleryImages.length}`;
  ui.galleryGrid.replaceChildren(
    ...galleryImages.map((img) =>
      el("figure", {},
        el("img", { src: img.src, alt: img.alt || "", loading: "lazy" }),
        el("figcaption", { text: img.alt || tools.filename(img.src) })
      )
    )
  );
  ui.galleryGrid.querySelectorAll("figure img").forEach((node, i) => {
    node.addEventListener("click", () => {
      ui.lightboxImg.src = galleryImages[i].src;
      ui.lightbox.hidden = false;
    });
  });
  ui.gallery.hidden = false;
}

function closeGallery() {
  ui.gallery.hidden = true;
  ui.galleryGrid.replaceChildren();
}

/* TTS -------------------------------------------------------------- */

let speech = { utterance: null, active: false };

function speak(text) {
  if (!("speechSynthesis" in window)) {
    toast("Speech synthesis is not available here");
    return;
  }
  stopSpeech();
  const chunk = String(text || "").slice(0, 30000).trim();
  if (!chunk) {
    toast("Nothing to read");
    return;
  }
  const utterance = new SpeechSynthesisUtterance(chunk);
  utterance.rate = 1;
  utterance.pitch = 1;
  utterance.onend = () => {
    speech.active = false;
    toast("Finished reading");
  };
  speech.utterance = utterance;
  speech.active = true;
  window.speechSynthesis.speak(utterance);
  toast("Reading aloud — tap again to stop");
}

function stopSpeech() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  speech.active = false;
  speech.utterance = null;
}

function speakPage() {
  if (speech.active) {
    stopSpeech();
    toast("Stopped");
    return;
  }
  if (!ui.reader.hidden) {
    speak(ui.readerBody.textContent || "");
    return;
  }
  const tab = current();
  if (!tab) return;
  const doc = tools.access(tab);
  if (!doc) {
    toast("This page can't be read aloud — try Reader Mode on an embeddable page");
    return;
  }
  const main = doc.querySelector("article, main") || doc.body;
  speak(main.innerText || main.textContent || "");
}

/* find ------------------------------------------------------------- */

function showFind() {
  ui.findbar.hidden = false;
  ui.findInput.focus();
  ui.findInput.select();
}

function hideFind() {
  ui.findbar.hidden = true;
  ui.findInput.value = "";
  const tab = current();
  if (tab) tools.clearFind(tab);
}

function runFind(reset = true) {
  const tab = current();
  if (!tab) return;
  if (reset) {
    const result = tools.findInPage(tab, ui.findInput.value);
    ui.findCount.textContent = `${result.index}/${result.count}`;
  } else {
    const result = tools.stepFind(tab, 1);
    ui.findCount.textContent = `${result.index}/${result.count}`;
  }
}

/* ------------------------------------------------------------------ */
/* private mode                                                        */
/* ------------------------------------------------------------------ */

function togglePrivate() {
  const urls = [...tabs.values()].map((t) => t.url);
  if (!privateMode) {
    normalSession = urls;
    privateMode = true;
    for (const id of [...tabs.keys()]) {
      tabs.get(id).frame.remove();
      tabs.delete(id);
    }
    makeTab(HOME, { privateTab: true });
    toast("Private mode on — history and settings stay untouched");
  } else {
    privateMode = false;
    for (const id of [...tabs.keys()]) {
      tabs.get(id).frame.remove();
      tabs.delete(id);
    }
    const back = normalSession.length ? normalSession : [HOME];
    back.forEach((url, i) => makeTab(url, { activate: i === back.length - 1, privateTab: false }));
    toast("Private mode off");
  }
  syncSettings();
  applyFilters();
  closeSheet();
  syncChrome();
}

/* ------------------------------------------------------------------ */
/* app lock                                                            */
/* ------------------------------------------------------------------ */

let pinEntry = "";

function buildKeypad() {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"];
  ui.keypad.replaceChildren(
    ...keys.map((key) => {
      const label = key === "back" ? "⌫" : key === "clear" ? "C" : key;
      const btn = el("button", { text: label, type: "button" });
      btn.addEventListener("click", () => pressPinKey(key));
      return btn;
    })
  );
}

function renderDots(error = false) {
  ui.lockDots.replaceChildren(
    ...Array.from({ length: 4 }, (_, i) => el("i", { class: i < pinEntry.length ? "on" : "" }))
  );
  ui.lockDots.classList.toggle("err", error);
}

function pressPinKey(key) {
  if (key === "back") pinEntry = pinEntry.slice(0, -1);
  else if (key === "clear") pinEntry = "";
  else if (pinEntry.length < 4) pinEntry += key;
  renderDots();
  if (pinEntry.length === 4) setTimeout(checkPin, 120);
}

async function checkPin() {
  const hash = await sha256(pinEntry);
  if (hash === pinned) {
    pinEntry = "";
    renderDots();
    ui.lock.hidden = true;
    boot();
    if (tabs.size === 0) makeTab(HOME);
    syncChrome();
  } else {
    pinEntry = "";
    renderDots(true);
    ui.lockSub.textContent = "Wrong PIN — try again";
    setTimeout(() => {
      ui.lockSub.textContent = "Enter your PIN";
      renderDots();
    }, 900);
  }
}

function askForNewPin() {
  openSheet("App lock", "pin", () => {
    const input = el("input", { class: "field", inputmode: "numeric", maxlength: "4", placeholder: "4 digits" });
    const note = el("p", { class: "hint", text: "You'll be asked for this PIN when Soul Browser opens." });
    const saveBtn = el("button", {
      class: "btn primary",
      text: "Save PIN",
      onclick: async () => {
        const value = input.value.replace(/\D/g, "");
        if (value.length !== 4) {
          note.textContent = "Pick exactly 4 digits.";
          return;
        }
        pinned = await sha256(value);
        save("pin", pinned);
        toast("App lock set");
        closeSheet();
      },
    });
    return el("div", {}, input, note, el("div", { class: "btnrow" }, saveBtn));
  });
}

/* ------------------------------------------------------------------ */
/* gestures                                                            */
/* ------------------------------------------------------------------ */

function wireEdge(side) {
  const node = side === "left" ? $("edgeLeft") : $("edgeRight");
  let start = null;
  node.addEventListener("pointerdown", (event) => {
    start = { x: event.clientX, y: event.clientY };
    node.setPointerCapture?.(event.pointerId);
  });
  node.addEventListener("pointerup", (event) => {
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    start = null;
    if (!settings.edgeGestures) return;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (side === "left" && dx > 0) goBack();
      if (side === "right" && dx < 0) goForward();
    } else if (dy < -60 && Math.abs(dy) > Math.abs(dx)) {
      renderTabsSheet();
    }
  });
  node.addEventListener("pointercancel", () => {
    start = null;
  });
}

/* ------------------------------------------------------------------ */
/* copy / external                                                     */
/* ------------------------------------------------------------------ */

async function copyLink() {
  const tab = current();
  if (!tab) return;
  try {
    await navigator.clipboard.writeText(tab.url);
    toast("Link copied");
  } catch {
    toast("Clipboard is blocked here");
  }
}

/* ------------------------------------------------------------------ */
/* wiring + boot                                                       */
/* ------------------------------------------------------------------ */

const debouncedFind = debounce(() => runFind(true), 220);

/* The bundled start page asks the shell to open its own tools. */
function handleShellTool(tool) {
  closeSheet();
  switch (tool) {
    case "downloads":
    case "media":
      renderDownloadsSheet();
      break;
    case "images":
      openGallery();
      break;
    case "imagegen":
      openImageGenerator();
      break;
    case "reader":
      openReader();
      break;
    case "find":
      showFind();
      break;
    case "block":
      startPicking();
      break;
    case "bookmarks":
      renderBookmarksSheet();
      break;
    case "history":
      renderHistorySheet();
      break;
    case "dark":
      settings.dark = !settings.dark;
      syncSettings();
      applyToAllTabs();
      toast(settings.dark ? "Forced dark on" : "Forced dark off");
      break;
    case "clear":
      history = [];
      downloads = [];
      save("history", history);
      toast("History and downloads cleared");
      break;
    default:
      break;
  }
}

function wire() {
  ui.omniForm.addEventListener("submit", (event) => {
    event.preventDefault();
    goFromOmni(ui.omni.value);
  });
  ui.omni.addEventListener("focus", () => ui.omni.select());
  ui.back.addEventListener("click", () => goBack());
  ui.fwd.addEventListener("click", () => goForward());
  ui.reload.addEventListener("click", () => reload());
  ui.tabsBtn.addEventListener("click", () => renderTabsSheet());
  $("menuTop").addEventListener("click", () => renderMenuSheet());
  $("privateBtn").addEventListener("click", () => togglePrivate());
  $("sheetClose").addEventListener("click", closeSheet);
  $("sheetScrim").addEventListener("click", closeSheet);
  $("openExternal").addEventListener("click", () => {
    const tab = current();
    if (tab) window.open(tab.url, "_blank", "noopener");
  });
  $("openWindow").addEventListener("click", () => {
    const tab = current();
    if (tab) openInWindow(tab.url);
  });
  $("pickerDone").addEventListener("click", () => stopPicking());

  document.querySelectorAll("[data-btool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.btool;
      if (t === "history") renderHistorySheet();
      else if (t === "downloads") renderDownloadsSheet();
      else if (t === "bookmarks") renderBookmarksSheet();
      else if (t === "video") {
        renderDownloadsSheet();
        toast("Detected media and downloads");
      } else if (t === "power") {
        releaseInactive();
      }
    });
  });

  $("readerClose").addEventListener("click", closeReader);
  $("readerBigger").addEventListener("click", () => {
    settings.readerSize = Math.min(30, (settings.readerSize || 19) + 2);
    persist();
    ui.readerBody.style.fontSize = settings.readerSize + "px";
  });
  $("readerSmaller").addEventListener("click", () => {
    settings.readerSize = Math.max(14, (settings.readerSize || 19) - 2);
    persist();
    ui.readerBody.style.fontSize = settings.readerSize + "px";
  });
  $("readerSpeak").addEventListener("click", () => {
    if (speech.active) {
      stopSpeech();
      toast("Stopped");
    } else {
      speak(ui.readerBody.textContent || "");
    }
  });

  $("galleryClose").addEventListener("click", closeGallery);
  $("gallerySaveAll").addEventListener("click", () => {
    galleryImages.slice(0, 30).forEach((img) => startDownload(img.src));
    toast(`Downloading ${Math.min(30, galleryImages.length)} images`);
  });
  $("lightboxClose").addEventListener("click", () => {
    ui.lightbox.hidden = true;
    ui.lightboxImg.src = "";
  });
  ui.lightbox.addEventListener("click", (event) => {
    if (event.target === ui.lightbox) $("lightboxClose").click();
  });

  ui.findInput.addEventListener("input", debouncedFind);
  ui.findInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      runFind(false);
    }
    if (event.key === "Escape") hideFind();
  });
  $("findNext").addEventListener("click", () => runFind(false));
  $("findPrev").addEventListener("click", () => {
    const tab = current();
    if (!tab) return;
    const result = tools.stepFind(tab, -1);
    ui.findCount.textContent = `${result.index}/${result.count}`;
  });
  $("findClose").addEventListener("click", hideFind);

  wireEdge("left");
  wireEdge("right");

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!ui.sheet.hidden) closeSheet();
      if (!ui.gallery.hidden) closeGallery();
      if (!ui.reader.hidden) closeReader();
      if (isPickingNow()) stopPicking();
    }
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === "f") {
      event.preventDefault();
      showFind();
    }
    if (meta && event.key.toLowerCase() === "t") {
      event.preventDefault();
      makeTab(HOME);
    }
    if (meta && event.key.toLowerCase() === "r") {
      event.preventDefault();
      reload();
    }
    if (event.altKey && event.key === "ArrowLeft") goBack();
    if (event.altKey && event.key === "ArrowRight") goForward();
  });

  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.soul !== "tool") return;
    handleShellTool(String(data.tool || ""));
  });

  window.addEventListener("beforeunload", () => {
    if (!privateMode) save("session", [...tabs.values()].map((t) => t.url));
  });
}

function isPickingNow() {
  return !ui.pickerBar.hidden;
}

function boot() {
  pruneHistory();
  syncSettings();
  syncChrome();
  document.body.classList.add("ready");
}

function start() {
  wire();
  buildKeypad();
  syncSettings();

  if (pinned) {
    ui.lock.hidden = false;
    renderDots();
    ui.lockSub.textContent = "Enter your PIN";
    return;
  }
  boot();
  makeTab(HOME);
  syncChrome();
}

start();
