import { loadBest, saveBest, buzz, swipe } from "./shared.js";

const boardEl = document.getElementById("board");
const tilesEl = document.getElementById("tiles");
const scoreEl = document.getElementById("score");
const bestEl = document.getElementById("best");
const overlay = document.getElementById("overlay");
const ovKicker = document.getElementById("ov-kicker");
const ovTitle = document.getElementById("ov-title");
const ovText = document.getElementById("ov-text");
const ovBtn = document.getElementById("ov-btn");
const restartBtn = document.getElementById("restart");

const SIZE = 4;
const TARGET = 2048;

let grid = [];
let tiles = [];
let score = 0;
let best = loadBest("2048");
let idc = 0;
let over = false;
let won = false;
let overlayMode = "start";

bestEl.textContent = best ?? "—";

function makeTileEl(value, x, y, extra) {
  const el = document.createElement("div");
  el.className = extra ? `tile ${extra}` : "tile";
  el.dataset.v = String(value);
  el.style.setProperty("--x", String(x));
  el.style.setProperty("--y", String(y));
  const span = document.createElement("span");
  span.textContent = String(value);
  el.appendChild(span);
  tilesEl.appendChild(el);
  return el;
}

function updateScore() {
  scoreEl.textContent = String(score);
  if (best === null || score > best) {
    best = score;
    bestEl.textContent = String(best);
    if (score > 0) saveBest("2048", score);
  }
}

function addRandomTile() {
  const free = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (!grid[y][x]) free.push({ x, y });
    }
  }
  if (!free.length) return;

  const spot = free[(Math.random() * free.length) | 0];
  const value = Math.random() < 0.9 ? 2 : 4;
  const el = makeTileEl(value, spot.x, spot.y, "is-new");
  el.addEventListener(
    "animationend",
    () => el.classList.remove("is-new"),
    { once: true }
  );
  const tile = { value, x: spot.x, y: spot.y, el };
  grid[spot.y][spot.x] = tile;
  tiles.push(tile);
}

function lineOrder(dir, index) {
  const out = [];
  for (let j = 0; j < SIZE; j++) {
    if (dir === "left") out.push([j, index]);
    else if (dir === "right") out.push([SIZE - 1 - j, index]);
    else if (dir === "up") out.push([index, j]);
    else out.push([index, SIZE - 1 - j]);
  }
  return out;
}

function canMove() {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const tile = grid[y][x];
      if (!tile) return true;
      if (x + 1 < SIZE && grid[y][x + 1] && grid[y][x + 1].value === tile.value) return true;
      if (y + 1 < SIZE && grid[y + 1][x] && grid[y + 1][x].value === tile.value) return true;
    }
  }
  return false;
}

function move(dir) {
  if (over) return;

  let moved = false;
  let gained = 0;
  const absorbed = [];

  for (let index = 0; index < SIZE; index++) {
    const order = lineOrder(dir, index);
    const line = [];

    for (const [x, y] of order) {
      const tile = grid[y][x];
      if (tile) line.push(tile);
      grid[y][x] = null;
    }

    let slot = 0;
    let k = 0;
    while (k < line.length) {
      const tile = line[k];
      let value = tile.value;
      let merged = false;

      if (k + 1 < line.length && line[k + 1].value === tile.value) {
        value *= 2;
        gained += value;
        merged = true;
        const other = line[k + 1];
        const [ox, oy] = order[slot];
        other.x = ox;
        other.y = oy;
        other.el.style.setProperty("--x", String(ox));
        other.el.style.setProperty("--y", String(oy));
        other.el.classList.add("is-absorbed");
        absorbed.push(other);
        k += 2;
      } else {
        k += 1;
      }

      const [tx, ty] = order[slot];
      if (tile.x !== tx || tile.y !== ty) moved = true;
      tile.x = tx;
      tile.y = ty;

      if (merged) {
        tile.value = value;
        tile.el.dataset.v = String(value);
        tile.el.firstChild.textContent = String(value);
        tile.el.classList.remove("is-merged");
        void tile.el.offsetWidth;
        tile.el.classList.add("is-merged");
        moved = true;
      }

      grid[ty][tx] = tile;
      slot += 1;
    }
  }

  for (const tile of tiles) {
    tile.el.style.setProperty("--x", String(tile.x));
    tile.el.style.setProperty("--y", String(tile.y));
  }

  if (absorbed.length) {
    for (const tile of absorbed) {
      tile.el.classList.add("is-gone");
      setTimeout(() => tile.el.remove(), 140);
    }
    tiles = tiles.filter((tile) => !absorbed.includes(tile));
  }

  if (!moved) {
    if (!canMove()) endGame();
    return;
  }

  if (gained) {
    score += gained;
    updateScore();
    buzz(12);
  } else {
    buzz(4);
  }

  addRandomTile();

  if (!won && tiles.some((tile) => tile.value >= TARGET)) {
    won = true;
    show("win", "You hit 2048", "Board's still going. Keep stacking for a higher score.", "Keep going");
    return;
  }

  if (!canMove()) endGame();
}

function show(mode, title, text, button) {
  overlayMode = mode;
  ovKicker.textContent = mode === "win" ? "Nice" : "No moves";
  ovTitle.textContent = title;
  ovText.textContent = text;
  ovBtn.textContent = button;
  overlay.classList.add("is-on");
}

function endGame() {
  over = true;
  if (score > 0) saveBest("2048", score);
  show("over", `${score} points`, best ? `Best so far: ${best}.` : "Every swipe counts — go again.", "Try again");
  buzz([15, 40, 25]);
}

function start() {
  grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  tiles = [];
  tilesEl.replaceChildren();
  score = 0;
  over = false;
  won = false;
  scoreEl.textContent = "0";
  addRandomTile();
  addRandomTile();
  overlay.classList.remove("is-on");
}

ovBtn.addEventListener("click", () => {
  if (overlayMode === "win" || overlayMode === "start") {
    overlay.classList.remove("is-on");
    return;
  }
  start();
});

restartBtn.addEventListener("click", start);

swipe(boardEl, move, { threshold: 18, mode: "end" });

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  const map = {
    arrowup: "up",
    arrowdown: "down",
    arrowleft: "left",
    arrowright: "right",
    w: "up",
    a: "left",
    s: "down",
    d: "right",
  };
  if (map[key]) {
    event.preventDefault();
    move(map[key]);
  }
});

start();
show("start", "Stack the tiles", "Swipe in any direction. Equal tiles merge — reach 2048.", "Play");
