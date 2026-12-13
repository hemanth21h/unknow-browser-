import { loadBest, saveBest, buzz, swipe } from "./shared.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const stage = document.getElementById("stage");
const scoreEl = document.getElementById("score");
const bestEl = document.getElementById("best");
const overlay = document.getElementById("overlay");
const ovKicker = document.getElementById("ov-kicker");
const ovTitle = document.getElementById("ov-title");
const ovText = document.getElementById("ov-text");
const ovBtn = document.getElementById("ov-btn");
const restartBtn = document.getElementById("restart");

const COLS = 16;
const ROWS = 16;
const BASE_SPEED = 160;
const MIN_SPEED = 78;

const view = { w: 0, h: 0, cell: 0, ox: 0, oy: 0 };

let snake = [];
let dir = { x: 1, y: 0 };
let queued = { x: 1, y: 0 };
let food = { x: 0, y: 0 };
let score = 0;
let speed = BASE_SPEED;
let state = "ready";
let acc = 0;
let lastFrame = 0;
let best = loadBest("snake");

bestEl.textContent = best ?? "—";

function rr(x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  }
  ctx.closePath();
}

function resize() {
  const rect = stage.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  view.w = rect.width;
  view.h = rect.height;
  view.cell = Math.min(rect.width / COLS, rect.height / ROWS);
  view.ox = (rect.width - view.cell * COLS) / 2;
  view.oy = (rect.height - view.cell * ROWS) / 2;
  draw();
}

function placeFood() {
  const taken = new Set(snake.map((seg) => seg.y * COLS + seg.x));
  const free = [];
  for (let i = 0; i < COLS * ROWS; i++) {
    if (!taken.has(i)) free.push(i);
  }
  if (!free.length) return;
  const pick = free[(Math.random() * free.length) | 0];
  food = { x: pick % COLS, y: (pick / COLS) | 0 };
}

function reset() {
  snake = [
    { x: 8, y: 8 },
    { x: 7, y: 8 },
    { x: 6, y: 8 },
  ];
  dir = { x: 1, y: 0 };
  queued = { x: 1, y: 0 };
  score = 0;
  speed = BASE_SPEED;
  acc = 0;
  scoreEl.textContent = "0";
  placeFood();
}

function draw() {
  const { w, h, cell, ox, oy } = view;
  if (!w || !h) return;

  ctx.clearRect(0, 0, w, h);
  rr(ox, oy, cell * COLS, cell * ROWS, 16);
  ctx.fillStyle = "rgba(255,255,255,.028)";
  ctx.fill();

  ctx.fillStyle = "rgba(255,255,255,.07)";
  const dot = Math.max(1, cell * 0.055);
  for (let y = 1; y < ROWS; y++) {
    for (let x = 1; x < COLS; x++) {
      ctx.fillRect(ox + x * cell - dot / 2, oy + y * cell - dot / 2, dot, dot);
    }
  }

  const pulse = 1 + Math.sin(performance.now() / 190) * 0.09;
  const fx = ox + (food.x + 0.5) * cell;
  const fy = oy + (food.y + 0.5) * cell;
  ctx.save();
  ctx.shadowColor = "rgba(255,122,89,.5)";
  ctx.shadowBlur = 14;
  ctx.fillStyle = "#ff7a59";
  ctx.beginPath();
  ctx.arc(fx, fy, cell * 0.28 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const pad = Math.max(1.4, cell * 0.09);
  for (let i = snake.length - 1; i >= 0; i--) {
    const seg = snake[i];
    const x = ox + seg.x * cell + pad;
    const y = oy + seg.y * cell + pad;
    const size = cell - pad * 2;

    if (i === 0) {
      ctx.save();
      ctx.shadowColor = "rgba(122,227,180,.45)";
      ctx.shadowBlur = 13;
      ctx.fillStyle = "#e9fff4";
      rr(x, y, size, size, size * 0.32);
      ctx.fill();
      ctx.restore();
    } else {
      const t = 1 - i / snake.length;
      ctx.fillStyle = `rgba(122,227,180,${0.32 + 0.6 * t})`;
      rr(x, y, size, size, size * 0.3);
      ctx.fill();
    }
  }
}

function end() {
  state = "over";
  if (score > 0 && saveBest("snake", score)) {
    best = score;
    bestEl.textContent = best;
  }
  ovKicker.textContent = "Game over";
  ovTitle.textContent = `${score} points`;
  ovText.textContent = best ? `Best so far: ${best}.` : "Swipe early to turn before the wall.";
  ovBtn.textContent = "Play again";
  overlay.classList.add("is-on");
  buzz([15, 40, 25]);
}

function step() {
  dir = queued;
  const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };

  if (head.x < 0 || head.y < 0 || head.x >= COLS || head.y >= ROWS) {
    end();
    return;
  }

  const grow = head.x === food.x && head.y === food.y;
  const body = grow ? snake : snake.slice(0, -1);
  if (body.some((seg) => seg.x === head.x && seg.y === head.y)) {
    end();
    return;
  }

  snake.unshift(head);
  if (grow) {
    score += 10;
    scoreEl.textContent = String(score);
    speed = Math.max(MIN_SPEED, speed - 3);
    placeFood();
    buzz(10);
  } else {
    snake.pop();
  }
}

function start() {
  reset();
  state = "playing";
  overlay.classList.remove("is-on");
  lastFrame = performance.now();
  acc = 0;
  draw();
}

function turn(name) {
  if (state !== "playing") return;
  const map = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  };
  const next = map[name];
  if (!next) return;
  if (next.x === -dir.x && next.y === -dir.y) return;
  if (next.x === queued.x && next.y === queued.y) return;
  queued = next;
}

function loop(now) {
  requestAnimationFrame(loop);
  if (!lastFrame) lastFrame = now;
  const dt = now - lastFrame;
  lastFrame = now;

  if (state === "playing") {
    acc += Math.min(dt, 120);
    while (acc >= speed) {
      acc -= speed;
      step();
      if (state !== "playing") break;
    }
  }
  draw();
}

ovBtn.addEventListener("click", () => {
  if (state === "paused") {
    state = "playing";
    overlay.classList.remove("is-on");
    lastFrame = performance.now();
    acc = 0;
  } else {
    start();
  }
});

restartBtn.addEventListener("click", start);

swipe(stage, turn, { threshold: 22, mode: "move" });

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  const keys = {
    arrowup: "up",
    arrowdown: "down",
    arrowleft: "left",
    arrowright: "right",
    w: "up",
    a: "left",
    s: "down",
    d: "right",
  };
  if (keys[key]) {
    event.preventDefault();
    turn(keys[key]);
  }
  if (key === " ") {
    event.preventDefault();
    if (state !== "playing") start();
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "playing") {
    state = "paused";
    ovKicker.textContent = "Paused";
    ovTitle.textContent = "Take a breath";
    ovText.textContent = "Your snake is waiting right where you left it.";
    ovBtn.textContent = "Resume";
    overlay.classList.add("is-on");
  }
});

window.addEventListener("resize", resize);
if (typeof ResizeObserver === "function") {
  new ResizeObserver(resize).observe(stage);
}

reset();
resize();
requestAnimationFrame(loop);
