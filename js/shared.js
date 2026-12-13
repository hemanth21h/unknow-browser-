const PREFIX = "pa.";

export function readNumber(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeNumber(key, value) {
  try {
    localStorage.setItem(PREFIX + key, String(value));
  } catch {
    /* storage can be unavailable in private mode */
  }
}

export function loadBest(game) {
  const value = readNumber("best." + game);
  return value !== null && value > 0 ? value : null;
}

export function saveBest(game, score) {
  const current = loadBest(game);
  if (current === null || score > current) {
    writeNumber("best." + game, score);
    return true;
  }
  return false;
}

export function buzz(pattern = 8) {
  if (typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* ignore */
  }
}

export function fmtTime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return `${m}:${String(rest).padStart(2, "0")}`;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Swipe detection on an element.
 * mode "move" fires as soon as the threshold is crossed (and re-arms),
 * mode "end" fires once per gesture when the pointer lifts.
 */
export function swipe(el, onSwipe, { threshold = 24, mode = "move" } = {}) {
  let start = null;

  const resolve = (dx, dy) => {
    if (Math.hypot(dx, dy) < threshold) return;
    const dir =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? "right"
          : "left"
        : dy > 0
          ? "down"
          : "up";
    onSwipe(dir);
  };

  el.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    start = { x: event.clientX, y: event.clientY, id: event.pointerId };
  });

  el.addEventListener("pointermove", (event) => {
    if (!start || event.pointerId !== start.id || mode !== "move") return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.hypot(dx, dy) < threshold) return;
    resolve(dx, dy);
    start = { x: event.clientX, y: event.clientY, id: event.pointerId };
  });

  const finish = (event) => {
    if (!start || event.pointerId !== start.id) return;
    if (mode === "end") {
      resolve(event.clientX - start.x, event.clientY - start.y);
    }
    start = null;
  };

  el.addEventListener("pointerup", finish);
  el.addEventListener("pointercancel", (event) => {
    if (start && event.pointerId === start.id) start = null;
  });
}
