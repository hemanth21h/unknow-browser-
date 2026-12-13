import { loadBest, saveBest, buzz, clamp } from "./shared.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const stage = document.getElementById("stage");
const scoreEl = document.getElementById("score");
const levelEl = document.getElementById("level");
const livesEl = document.getElementById("lives");
const overlay = document.getElementById("overlay");
const ovKicker = document.getElementById("ov-kicker");
const ovTitle = document.getElementById("ov-title");
const ovText = document.getElementById("ov-text");
const ovBtn = document.getElementById("ov-btn");
const restartBtn = document.getElementById("restart");

const COLS = 7;
const ROWS = 4;
const ROW_COLORS = ["#ff8e6e", "#ffc978", "#8fd3c7", "#b8a6f0"];
const START_LIVES = 3;

const view = { w: 0, h: 0 };

const paddle = { x: 0, y: 0, w: 90, h: 12, target: 0 };
const ball = { x: 0, y: 0, r: 6, vx: 0, vy: 0, stuck: true };

let bricks = [];
let score = 0;
let lives = START_LIVES;
let levelIndex = 0;
let state = "ready";
let best = loadBest("bricks");
let lastFrame = 0;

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

function brickLayout() {
  const pad = view.w * 0.028;
  const gap = view.w * 0.013;
  return {
    pad,
    gap,
    w: (view.w - pad * 2 - gap * (COLS - 1)) / COLS,
    h: Math.max(10, view.h * 0.032),
    top: Math.max(14, view.h * 0.11),
    rowGap: Math.max(6, view.h * 0.014),
  };
}

function brickRect(brick) {
  const layout = brickLayout();
  return {
    x: layout.pad + brick.c * (layout.w + layout.gap),
    y: layout.top + brick.r * (layout.h + layout.rowGap),
    w: layout.w,
    h: layout.h,
  };
}

function buildBricks() {
  bricks = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      bricks.push({ c, r, alive: true, color: ROW_COLORS[r % ROW_COLORS.length] });
    }
  }
}

function baseSpeed() {
  return view.h * (0.62 + levelIndex * 0.07);
}

function resetBall() {
  ball.stuck = true;
  ball.vx = 0;
  ball.vy = 0;
  ball.x = paddle.x;
  ball.y = paddle.y - paddle.h / 2 - ball.r - 2;
}

function updateHud() {
  scoreEl.textContent = String(score);
  levelEl.textContent = String(levelIndex + 1);
  livesEl.textContent = lives > 0 ? "♥".repeat(lives) : "—";
}

function resize() {
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  view.w = rect.width;
  view.h = rect.height;

  paddle.w = Math.max(64, rect.width * 0.24);
  paddle.h = Math.max(10, Math.round(rect.height * 0.022));
  paddle.y = view.h - Math.max(38, view.h * 0.1);
  paddle.x = paddle.x ? clamp(paddle.x, paddle.w / 2, view.w - paddle.w / 2) : view.w / 2;
  paddle.target = clamp(paddle.target || paddle.x, paddle.w / 2, view.w - paddle.w / 2);

  ball.r = Math.max(4.5, rect.width * 0.018);
  if (ball.stuck) {
    resetBall();
  } else {
    ball.x = clamp(ball.x, ball.r, view.w - ball.r);
    ball.y = clamp(ball.y, ball.r, view.h - ball.r);
  }
  draw();
}

function launch() {
  if (state !== "playing" || !ball.stuck) return;
  const speed = baseSpeed();
  const angle = (Math.random() - 0.5) * 0.5;
  ball.vx = Math.sin(angle) * speed;
  ball.vy = -Math.cos(angle) * speed;
  ball.stuck = false;
  buzz(8);
}

function loseLife() {
  lives -= 1;
  updateHud();
  buzz([18, 40, 18]);
  if (lives <= 0) {
    state = "over";
    if (saveBest("bricks", score)) best = score;
    ovKicker.textContent = "Game over";
    ovTitle.textContent = `${score} points`;
    ovText.textContent = best ? `Best so far: ${best}.` : "Drag the paddle early and keep the ball low.";
    ovBtn.textContent = "Play again";
    overlay.classList.add("is-on");
    return;
  }
  resetBall();
}

function hitBricks() {
  for (const brick of bricks) {
    if (!brick.alive) continue;
    const rect = brickRect(brick);
    const nearestX = clamp(ball.x, rect.x, rect.x + rect.w);
    const nearestY = clamp(ball.y, rect.y, rect.y + rect.h);
    const dx = ball.x - nearestX;
    const dy = ball.y - nearestY;
    if (dx * dx + dy * dy > ball.r * ball.r) continue;

    const overlapX = Math.min(ball.x + ball.r - rect.x, rect.x + rect.w - (ball.x - ball.r));
    const overlapY = Math.min(ball.y + ball.r - rect.y, rect.y + rect.h - (ball.y - ball.r));
    if (overlapX < overlapY) {
      ball.vx = -ball.vx;
      ball.x += ball.vx > 0 ? 1 : -1;
    } else {
      ball.vy = -ball.vy;
      ball.y += ball.vy > 0 ? 1 : -1;
    }

    brick.alive = false;
    score += 10;
    updateHud();
    buzz(5);
    return true;
  }
  return false;
}

function update(dt) {
  paddle.x += (paddle.target - paddle.x) * Math.min(1, dt * 20);
  paddle.x = clamp(paddle.x, paddle.w / 2, view.w - paddle.w / 2);

  if (ball.stuck) {
    ball.x = paddle.x;
    ball.y = paddle.y - paddle.h / 2 - ball.r - 2;
    return;
  }

  const speed = Math.hypot(ball.vx, ball.vy);
  const distance = speed * dt;
  const steps = Math.max(1, Math.ceil(distance / Math.max(3, ball.r * 0.8)));
  const stepDt = dt / steps;

  for (let i = 0; i < steps; i++) {
    ball.x += ball.vx * stepDt;
    ball.y += ball.vy * stepDt;

    if (ball.x - ball.r < 0) {
      ball.x = ball.r;
      ball.vx = Math.abs(ball.vx);
    } else if (ball.x + ball.r > view.w) {
      ball.x = view.w - ball.r;
      ball.vx = -Math.abs(ball.vx);
    }

    if (ball.y - ball.r < 0) {
      ball.y = ball.r;
      ball.vy = Math.abs(ball.vy);
    }

    const paddleTop = paddle.y - paddle.h / 2;
    if (
      ball.vy > 0 &&
      ball.y + ball.r >= paddleTop &&
      ball.y - ball.r <= paddle.y + paddle.h / 2 &&
      ball.x >= paddle.x - paddle.w / 2 - ball.r &&
      ball.x <= paddle.x + paddle.w / 2 + ball.r
    ) {
      const offset = clamp((ball.x - paddle.x) / (paddle.w / 2), -1, 1);
      const magnitude = Math.max(speed, view.h * 0.55);
      const angle = offset * 1.05;
      ball.vx = Math.sin(angle) * magnitude;
      ball.vy = -Math.abs(Math.cos(angle) * magnitude);
      ball.y = paddleTop - ball.r;
      buzz(4);
    }

    if (hitBricks()) {
      const remaining = bricks.some((brick) => brick.alive);
      if (!remaining) {
        score += 50;
        updateHud();
        state = "level";
        ovKicker.textContent = "Cleared";
        ovTitle.textContent = `Level ${levelIndex + 1} down`;
        ovText.textContent = "+50 bonus. The ball gets a little quicker each level.";
        ovBtn.textContent = "Next level";
        overlay.classList.add("is-on");
        return;
      }
    }

    if (ball.y - ball.r > view.h) {
      loseLife();
      return;
    }
  }
}

function draw() {
  if (!view.w) return;
  ctx.clearRect(0, 0, view.w, view.h);

  for (const brick of bricks) {
    if (!brick.alive) continue;
    const rect = brickRect(brick);
    rr(rect.x, rect.y, rect.w, rect.h, Math.min(7, rect.h / 2));
    ctx.fillStyle = brick.color;
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1;
    rr(rect.x, rect.y, rect.w, Math.min(3, rect.h * 0.3), 1.5);
    ctx.fillStyle = "rgba(255,255,255,.32)";
    ctx.fill();
  }

  const px = paddle.x - paddle.w / 2;
  const py = paddle.y - paddle.h / 2;
  ctx.save();
  ctx.shadowColor = "rgba(255,255,255,.32)";
  ctx.shadowBlur = 14;
  rr(px, py, paddle.w, paddle.h, paddle.h / 2);
  ctx.fillStyle = "#f6f4ef";
  ctx.fill();
  ctx.restore();

  const pulse = ball.stuck ? 1 + Math.sin(performance.now() / 220) * 0.06 : 1;
  ctx.save();
  ctx.shadowColor = "rgba(255,255,255,.7)";
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ball.r * pulse, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.restore();

  if (ball.stuck && state === "playing") {
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.font = "600 13px ui-sans-serif,system-ui,sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Tap or press space to launch", view.w / 2, paddle.y - 46);
    ctx.textAlign = "start";
  }
}

function loop(now) {
  requestAnimationFrame(loop);
  if (!lastFrame) lastFrame = now;
  const dt = Math.min((now - lastFrame) / 1000, 0.033);
  lastFrame = now;
  if (state === "playing") update(dt);
  draw();
}

function start() {
  score = 0;
  lives = START_LIVES;
  levelIndex = 0;
  state = "playing";
  buildBricks();
  updateHud();
  resetBall();
  overlay.classList.remove("is-on");
  lastFrame = performance.now();
}

function nextLevel() {
  levelIndex += 1;
  buildBricks();
  updateHud();
  resetBall();
  overlay.classList.remove("is-on");
  state = "playing";
  lastFrame = performance.now();
}

function pointToPaddle(clientX) {
  const rect = stage.getBoundingClientRect();
  paddle.target = clamp(clientX - rect.left, paddle.w / 2, view.w - paddle.w / 2);
}

ovBtn.addEventListener("click", () => {
  if (state === "level") nextLevel();
  else start();
});

restartBtn.addEventListener("click", start);

stage.addEventListener("pointerdown", (event) => {
  pointToPaddle(event.clientX);
  launch();
  event.preventDefault();
});
stage.addEventListener("pointermove", (event) => {
  if (event.pointerType === "mouse" && event.buttons === 0) {
    pointToPaddle(event.clientX);
    return;
  }
  pointToPaddle(event.clientX);
});
window.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft" || event.key.toLowerCase() === "a") {
    paddle.target = clamp(paddle.target - 42, paddle.w / 2, view.w - paddle.w / 2);
    event.preventDefault();
  }
  if (event.key === "ArrowRight" || event.key.toLowerCase() === "d") {
    paddle.target = clamp(paddle.target + 42, paddle.w / 2, view.w - paddle.w / 2);
    event.preventDefault();
  }
  if (event.key === " ") {
    event.preventDefault();
    launch();
  }
});

window.addEventListener("resize", resize);
if (typeof ResizeObserver === "function") {
  new ResizeObserver(resize).observe(stage);
}

updateHud();
buildBricks();
resize();
requestAnimationFrame(loop);
