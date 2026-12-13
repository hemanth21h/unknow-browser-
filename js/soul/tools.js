/* Soul Browser — page tooling engine.
   Everything here only touches frames the browser is allowed to inspect
   (same-origin pages); cross-origin frames fall back to "limited tools". */

import { cssPath, hostOf } from "./core.js";

export const AD_HOSTS = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "adservice.google.com",
  "adnxs.com",
  "taboola.com",
  "outbrain.com",
  "criteo.com",
  "pubmatic.com",
  "rubiconproject.com",
  "scorecardresearch.com",
  "adform.net",
  "ads.yahoo.com",
  "amazon-adsystem.com",
  "moatads.com",
  "zedo.com",
  "popads.net",
  "propellerads.com",
];

const AD_SELECTORS = [
  ".ad-slot",
  ".ad-banner",
  ".advert",
  ".ads",
  ".adsbygoogle",
  "[data-ad]",
  "[data-ad-slot]",
  "[id^='ad-']",
  "[id^='ads-']",
  "[class^='ad-']",
  "[class*=' ad-']",
  "[class*='-ad-']",
  "iframe[src*='doubleclick']",
  "iframe[src*='googlesyndication']",
  "img[src*='doubleclick']",
  "img[src*='adservice']",
  ".sponsored",
  ".promo-banner",
];

const CLEAN_CSS = `
  header:not(article header), footer:not(article footer), aside,
  nav:not(article nav), [role='banner'], [role='contentinfo'],
  [class*='cookie'], [class*='newsletter'], [class*='subscribe'],
  [class*='sidebar'], [class*='related-'], [class*='share-'], [class*='social'],
  [class*='popup'], [class*='modal'], [class*='sticky'] { display:none !important }
  main, article, .article, .post, .content {
    max-width: 760px !important; margin: 0 auto !important;
    padding: 18px 16px 60px !important;
  }
  body { background:#fff !important; }
`;

const DARK_CSS = `
  html { background:#101418 !important; filter: invert(1) hue-rotate(180deg) !important }
  img, video, picture, canvas, svg, iframe, embed, object,
  [style*='background-image'] { filter: invert(1) hue-rotate(180deg) !important }
`;

const PICK_CSS = `html.soul-picking, html.soul-picking * { cursor: crosshair !important }`;

const READER_STRIP = [
  "script", "style", "noscript", "nav", "header", "footer", "aside", "form",
  "iframe", "object", "embed", "button", "input", "select", "textarea", "svg",
  "template", "video", ".ad-slot", ".ad-banner", ".ads", "[data-ad]",
  "[class*='newsletter']", "[class*='promo']", "[class*='related']",
  "[class*='share']", "[class*='comment']", "[class*='cookie']",
];

let settings = {
  adblock: true,
  clean: false,
  dark: false,
  blockImages: false,
  fontScale: 1,
  userScript: "",
  rules: [],
  onImage: null,
};

export function configure(next) {
  settings = { ...settings, ...next };
}

/* ------------------------------------------------------------------ */
/* frame access + injection                                            */
/* ------------------------------------------------------------------ */

export function access(tab) {
  try {
    const doc = tab?.frame?.contentDocument;
    return doc && doc.body ? doc : null;
  } catch {
    return null;
  }
}

function ensureStyle(doc) {
  let node = doc.getElementById("soul-injected-style");
  if (!node) {
    node = doc.createElement("style");
    node.id = "soul-injected-style";
    doc.head ? doc.head.append(node) : doc.documentElement.append(node);
  }
  return node;
}

function baseCss(host) {
  const parts = [];
  if (settings.dark) parts.push(DARK_CSS);
  if (settings.clean) parts.push(CLEAN_CSS);
  if (settings.blockImages) parts.push("img, picture, video, figure img { display:none !important }");
  parts.push(PICK_CSS);
  parts.push(`html { font-size: ${Math.round(settings.fontScale * 100)}% }`);
  if (settings.adblock) parts.push(AD_SELECTORS.map((s) => `${s}{display:none !important}`).join("\n"));
  for (const rule of settings.rules) {
    if (rule.host === host && rule.selector) {
      parts.push(`:is(${rule.selector}){display:none !important}`);
    }
  }
  return parts.join("\n");
}

function isAdResource(url) {
  if (!url) return false;
  return AD_HOSTS.some((h) => url.includes(h));
}

/** Apply settings, count what was filtered, sniff media, run user script. */
export function onPageReady(tab, { restoreScroll = 0 } = {}) {
  const doc = access(tab);
  if (!doc) {
    tab.limited = true;
    return { limited: true, title: "", url: tab.url, blocked: 0 };
  }
  tab.limited = false;

  const host = hostOf(tab.url);
  let blocked = 0;

  const style = ensureStyle(doc);
  style.textContent = baseCss(host);

  // count hidden ad elements + ad-hosted resources
  if (settings.adblock) {
    for (const sel of AD_SELECTORS) {
      try {
        blocked += doc.querySelectorAll(sel).length;
      } catch {
        /* selector unsupported in this engine */
      }
    }
    doc.querySelectorAll("img, script, iframe, link").forEach((node) => {
      const ref = node.getAttribute("src") || node.getAttribute("href");
      if (isAdResource(ref)) blocked++;
    });
  }
  tab.blocked = blocked;

  harvest(tab, doc);
  installImageMenu(tab, doc);
  runUserScript(tab, doc);

  if (restoreScroll > 0) {
    setTimeout(() => {
      try {
        doc.documentElement.scrollTop = restoreScroll;
        doc.body.scrollTop = restoreScroll;
      } catch {
        /* ignore */
      }
    }, 60);
  }

  return {
    limited: false,
    title: doc.title || hostOf(tab.url) || "Untitled",
    url: tab.url,
    blocked,
    media: tab.media,
  };
}

/* Right-click (and long-press) on an image opens Soul's image menu. Only
   same-origin frames can report this, which is where the menu can act. */
function installImageMenu(tab, doc) {
  if (!doc?.documentElement || doc.documentElement.dataset.soulImgMenu === "1") return;
  doc.documentElement.dataset.soulImgMenu = "1";

  const open = (img) => {
    if (!img) return;
    const src = img.currentSrc || img.src;
    if (!src) return;
    settings.onImage?.({ tab, src, alt: img.alt || "", doc });
  };

  doc.addEventListener("contextmenu", (event) => {
    const img = event.target?.closest?.("img");
    if (!img) return;
    event.preventDefault();
    open(img);
  }, true);

  let timer = 0;
  let start = null;
  doc.addEventListener("pointerdown", (event) => {
    const img = event.target?.closest?.("img");
    if (!img || (event.pointerType === "mouse" && event.button !== 0)) return;
    start = { x: event.clientX, y: event.clientY };
    timer = setTimeout(() => { timer = 0; open(img); }, 550);
  }, true);
  const cancel = () => { if (timer) clearTimeout(timer); timer = 0; start = null; };
  doc.addEventListener("pointerup", cancel, true);
  doc.addEventListener("pointercancel", cancel, true);
  doc.addEventListener("pointermove", (event) => {
    if (!start || !timer) return;
    if (Math.abs(event.clientX - start.x) > 8 || Math.abs(event.clientY - start.y) > 8) cancel();
  }, true);
}

export function pageSource(tab) {
  const doc = access(tab);
  if (!doc) return "";
  return "<!doctype html>\n" + doc.documentElement.outerHTML;
}

function runUserScript(tab, doc) {
  const code = (settings.userScript || "").trim();
  if (!code || tab.userScriptRan) return;
  tab.userScriptRan = true;
  try {
    const script = doc.createElement("script");
    script.textContent = code;
    script.setAttribute("data-soul", "user-script");
    (doc.body || doc.documentElement).append(script);
    script.remove();
  } catch (err) {
    console.warn("user script failed", err);
  }
}

/* ------------------------------------------------------------------ */
/* media sniffer                                                       */
/* ------------------------------------------------------------------ */

const MEDIA_EXT = /\.(mp4|m4v|webm|mov|m3u8|mp3|m4a|aac|ogg|wav|pdf|zip|epub|jpg|jpeg|png|gif|webp|svg|avif)(\?|#|$)/i;

export function harvest(tab, doc) {
  const images = [];
  const seenImg = new Set();
  doc.querySelectorAll("img").forEach((img) => {
    const src = img.currentSrc || img.src;
    if (!src || src.startsWith("data:") || seenImg.has(src)) return;
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w && w < 32 && h && h < 32) return;
    seenImg.add(src);
    images.push({ src, alt: img.alt || "", w, h });
  });

  const video = [];
  const audio = [];
  const files = [];
  const seenFile = new Set();

  const add = (list, url, label) => {
    if (!url || url.startsWith("data:") || url.startsWith("blob:")) return;
    try {
      const abs = new URL(url, doc.baseURI).href;
      if (listed(abs, list)) return;
      list.push({ src: abs, label: label || filename(abs) });
    } catch {
      /* ignore bad urls */
    }
  };

  doc.querySelectorAll("video").forEach((v) => {
    if (v.src) add(video, v.src, "video");
    v.querySelectorAll("source").forEach((s) => add(video, s.src, "video"));
  });
  doc.querySelectorAll("audio").forEach((a) => {
    if (a.src) add(audio, a.src, "audio");
    a.querySelectorAll("source").forEach((s) => add(audio, s.src, "audio"));
  });
  doc.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href") || "";
    if (!MEDIA_EXT.test(href)) return;
    try {
      const abs = new URL(href, doc.baseURI).href;
      if (seenFile.has(abs)) return;
      seenFile.add(abs);
      files.push({ src: abs, label: a.textContent.trim().slice(0, 60) || filename(abs) });
    } catch {
      /* ignore */
    }
  });

  tab.media = { images, video, audio, files };
  return tab.media;
}

function listed(url, list) {
  return list.some((item) => item.src === url);
}

export function filename(url) {
  try {
    const name = new URL(url).pathname.split("/").filter(Boolean).pop() || "download";
    return decodeURIComponent(name);
  } catch {
    return "download";
  }
}

/* ------------------------------------------------------------------ */
/* Block Area (element picker)                                         */
/* ------------------------------------------------------------------ */

let picker = null;

export function startPicker(tab, handlers = {}) {
  const doc = access(tab);
  if (!doc) return false;
  stopPicker();

  doc.documentElement.classList.add("soul-picking");
  const state = {
    doc,
    hovered: null,
    handlers,
    onOver: (event) => {
      const target = event.target;
      if (!(target instanceof doc.defaultView.Element)) return;
      state.hovered = target;
      target.classList.add("soul-hover");
    },
    onOut: (event) => {
      if (event.target === state.hovered) {
        state.hovered?.classList.remove("soul-hover");
        state.hovered = null;
      }
    },
    onClick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      const target = event.target;
      if (!(target instanceof doc.defaultView.Element)) return;
      target.classList.remove("soul-hover");
      const selector = cssPath(target);
      try {
        target.style.setProperty("display", "none", "important");
      } catch {
        /* ignore */
      }
      state.hovered = null;
      handlers.onPick?.({ selector, host: hostOf(tab.url), url: tab.url });
    },
    onKey: (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        handlers.onExit?.("escape");
      }
    },
  };

  picker = state;
  doc.addEventListener("pointerover", state.onOver, true);
  doc.addEventListener("pointerout", state.onOut, true);
  doc.addEventListener("click", state.onClick, true);
  doc.addEventListener("keydown", state.onKey, true);
  return true;
}

export function stopPicker() {
  if (!picker) return;
  const { doc, onOver, onOut, onClick, onKey, hovered } = picker;
  try {
    doc.removeEventListener("pointerover", onOver, true);
    doc.removeEventListener("pointerout", onOut, true);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("keydown", onKey, true);
    doc.documentElement.classList.remove("soul-picking");
    hovered?.classList.remove("soul-hover");
  } catch {
    /* frame may be gone */
  }
  picker = null;
}

export function isPicking() {
  return Boolean(picker);
}

/* ------------------------------------------------------------------ */
/* Reader mode                                                         */
/* ------------------------------------------------------------------ */

export function extractArticle(tab) {
  const doc = access(tab);
  if (!doc) return null;

  const candidates = [
    ...doc.querySelectorAll("article, main, [role='main'], .article, .post, .entry-content, .content, section, div"),
  ];

  let best = null;
  let bestScore = 0;
  for (const node of candidates) {
    if (node.querySelectorAll("p").length === 0) continue;
    const text = (node.textContent || "").trim().length;
    if (text < 200) continue;
    const links = (node.textContent || "").length
      ? [...node.querySelectorAll("a")].reduce((sum, a) => sum + (a.textContent || "").length, 0) / text
      : 1;
    const paragraphs = node.querySelectorAll("p").length;
    const score = text * (1 - Math.min(0.85, links)) * Math.min(3, 1 + paragraphs / 12);
    if (score > bestScore) {
      bestScore = score;
      best = node;
    }
  }

  const source = best || doc.body;
  if (!source) return null;

  const clone = source.cloneNode(true);
  clone.querySelectorAll(READER_STRIP.join(",")).forEach((n) => n.remove());
  clone.querySelectorAll("*").forEach((node) => {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || (name === "href" && /^\s*javascript:/i.test(attr.value))) {
        node.removeAttribute(attr.name);
      }
    }
  });

  // the reader lives in the shell document, so relative URLs must be absolute
  clone.querySelectorAll("img[src], source[src], a[href]").forEach((node) => {
    const attr = node.hasAttribute("src") ? "src" : "href";
    const raw = node.getAttribute(attr) || "";
    if (!raw || raw.startsWith("data:") || raw.startsWith("#")) return;
    try {
      node.setAttribute(attr, new URL(raw, doc.baseURI).href);
    } catch {
      /* leave it alone */
    }
  });

  const heading = doc.querySelector("h1");
  const title = (heading?.textContent || doc.title || "").trim();
  // the reader renders its own headline, so drop the article's copies
  clone.querySelectorAll("h1").forEach((node) => node.remove());

  const bylineNode = doc.querySelector("time, [class*='byline'], [class*='author'], [rel='author']");
  const byline = bylineNode?.textContent?.trim().slice(0, 140) || "";

  const words = (clone.textContent || "").trim().split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 220));

  return {
    title,
    byline,
    minutes,
    words,
    html: clone.innerHTML,
    text: (clone.textContent || "").replace(/\s+/g, " ").trim(),
  };
}

/* ------------------------------------------------------------------ */
/* View-only images                                                    */
/* ------------------------------------------------------------------ */

export function collectImages(tab) {
  const doc = access(tab);
  if (!doc) return [];
  const media = harvest(tab, doc);
  return media.images.filter((img) => !img.w || img.w >= 120);
}

/* ------------------------------------------------------------------ */
/* Find in page                                                        */
/* ------------------------------------------------------------------ */

export function clearFind(tab) {
  const doc = access(tab);
  if (!doc) return 0;
  try {
    doc.querySelectorAll("mark.soul-hit").forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      parent.replaceChild(doc.createTextNode(mark.textContent || ""), mark);
      parent.normalize();
    });
  } catch {
    /* ignore */
  }
  tab.findMarks = [];
  tab.findIndex = 0;
  return 0;
}

export function findInPage(tab, query) {
  const doc = access(tab);
  if (!doc) return { count: 0, index: 0 };
  clearFind(tab);
  const needle = String(query || "").trim();
  if (!needle) return { count: 0, index: 0 };

  const win = doc.defaultView;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|TITLE|MARK)$/.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const targets = [];
  while (walker.nextNode()) targets.push(walker.currentNode);

  const lower = needle.toLowerCase();
  const marks = [];
  for (const node of targets) {
    const text = node.nodeValue;
    const hay = text.toLowerCase();
    let at = hay.indexOf(lower);
    if (at === -1) continue;
    const frag = doc.createDocumentFragment();
    let cursor = 0;
    while (at !== -1) {
      if (at > cursor) frag.append(doc.createTextNode(text.slice(cursor, at)));
      const mark = doc.createElement("mark");
      mark.className = "soul-hit";
      mark.textContent = text.slice(at, at + needle.length);
      frag.append(mark);
      marks.push(mark);
      cursor = at + needle.length;
      at = hay.indexOf(lower, cursor);
    }
    if (cursor < text.length) frag.append(doc.createTextNode(text.slice(cursor)));
    node.parentNode.replaceChild(frag, node);
  }

  tab.findMarks = marks;
  tab.findIndex = marks.length ? 0 : -1;
  focusMark(tab);
  return { count: marks.length, index: marks.length ? 1 : 0 };
}

export function stepFind(tab, delta) {
  const marks = tab.findMarks || [];
  if (!marks.length) return { count: 0, index: 0 };
  tab.findIndex = (tab.findIndex + delta + marks.length) % marks.length;
  focusMark(tab);
  return { count: marks.length, index: tab.findIndex + 1 };
}

function focusMark(tab) {
  const marks = tab.findMarks || [];
  marks.forEach((m) => m.classList.remove("is-current"));
  const mark = marks[tab.findIndex];
  if (!mark) return;
  mark.classList.add("is-current");
  try {
    mark.scrollIntoView({ block: "center", behavior: "smooth" });
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Multi-threaded downloader                                           */
/* ------------------------------------------------------------------ */

export async function downloadParallel(url, requestedThreads = 4, onTick = () => {}) {
  const probe = await fetch(url, { headers: { Range: "bytes=0-0" }, cache: "no-store" });
  if (!probe.ok) throw new Error(`HTTP ${probe.status}`);

  const ranged = probe.status === 206;
  let total = 0;

  if (!ranged) {
    const buf = await probe.arrayBuffer();
    total = buf.byteLength;
    onTick({ total, done: total, parts: 1, doneParts: [total], chunk: total });
    return { blob: new Blob([buf], { type: probe.headers.get("content-type") || "" }), total, parts: 1 };
  }

  const range = probe.headers.get("content-range") || "";
  total = Number(range.split("/").pop()) || 0;
  try {
    probe.body?.cancel();
  } catch {
    /* ignore */
  }

  const parts = Math.max(1, Math.min(16, Math.round(requestedThreads) || 4));
  if (!total) throw new Error("Server did not report a content length");

  const chunk = Math.ceil(total / parts);
  const buffers = new Array(parts).fill(null);
  const doneParts = new Array(parts).fill(0);
  const emit = () =>
    onTick({ total, done: doneParts.reduce((a, b) => a + b, 0), parts, doneParts: [...doneParts], chunk });
  emit();

  const type = probe.headers.get("content-type") || "application/octet-stream";

  await Promise.all(
    Array.from({ length: parts }, async (_, i) => {
      const start = i * chunk;
      const end = Math.min(total, start + chunk) - 1;
      if (start > end) return;
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        cache: "no-store",
      });
      if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);

      if (res.status !== 206) {
        const buf = await res.arrayBuffer();
        buffers[i] = buf.slice(start, end + 1);
        doneParts[i] = buffers[i].byteLength;
        emit();
        return;
      }

      const reader = res.body.getReader();
      const pieces = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pieces.push(value);
        received += value.length;
        doneParts[i] = received;
        emit();
      }
      const merged = new Uint8Array(received);
      let offset = 0;
      for (const piece of pieces) {
        merged.set(piece, offset);
        offset += piece.length;
      }
      buffers[i] = merged;
    })
  );

  return { blob: new Blob(buffers, { type }), total, parts };
}

/* ------------------------------------------------------------------ */
/* DNS-over-HTTPS lookup (the piece of Soul's DNS changer that a web   */
/* page can honestly do — the VpnService loop needs native Android)    */
/* ------------------------------------------------------------------ */

export const DOH_PROVIDERS = {
  cloudflare: { label: "Cloudflare 1.1.1.1", endpoint: "https://cloudflare-dns.com/dns-query" },
  quad9: { label: "Quad9 9.9.9.9", endpoint: "https://dns.quad9.net:5053/dns-query" },
  google: { label: "Google 8.8.8.8", endpoint: "https://dns.google/resolve" },
};

export async function dnsLookup(host, type = "A", provider = "cloudflare") {
  const conf = DOH_PROVIDERS[provider] || DOH_PROVIDERS.cloudflare;
  const url = `${conf.endpoint}?name=${encodeURIComponent(host)}&type=${encodeURIComponent(type)}`;
  const res = await fetch(url, { headers: { accept: "application/dns-json" }, cache: "no-store" });
  if (!res.ok) throw new Error(`Resolver returned HTTP ${res.status}`);
  const data = await res.json();
  if (data.Status !== 0) throw new Error(`Resolver status ${data.Status} (name may not exist)`);
  return (data.Answer || []).map((a) => ({ name: a.name, type: a.type, ttl: a.TTL, data: a.data }));
}
