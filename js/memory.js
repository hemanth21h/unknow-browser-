import { readNumber, writeNumber, buzz, fmtTime } from "./shared.js";

const boardEl = document.getElementById("board");
const movesEl = document.getElementById("moves");
const timeEl = document.getElementById("time");
const bestEl = document.getElementById("best");
const overlay = document.getElementById("overlay");
const ovKicker = document.getElementById("ov-kicker");
const ovTitle = document.getElementById("ov-title");
const ovText = document.getElementById("ov-text");
const ovBtn = document.getElementById("ov-btn");
const restartBtn = document.getElementById("restart");

const FACES = ["🍒", "🍋", "🍇", "🥑", "🍄", "🌶️", "🫐", "🍩"];
const TOTAL_PAIRS = FACES.length;

let first = null;
let lock = false;
let moves = 0;
let matches = 0;
let startedAt = 0;
let timer = null;
let bestMoves = readNumber("best.memoryMoves");
let playing = false;

bestEl.textContent = bestMoves ? String(bestMoves) : "—";

function elapsed() {
  if (!startedAt) return 0;
  return Math.floor((Date.now() - startedAt) / 1000);
}

function startTimer() {
  if (timer) return;
  startedAt = Date.now();
  timer = setInterval(() => {
    timeEl.textContent = fmtTime(elapsed());
  }, 300);
}

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function shuffled(list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildDeck() {
  const deck = shuffled([...FACES, ...FACES]);
  boardEl.querySelectorAll(".mcard").forEach((el) => el.remove());

  deck.forEach((face, index) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "mcard";
    card.dataset.face = face;
    card.setAttribute("aria-label", `Card ${index + 1}`);

    const back = document.createElement("span");
    back.className = "mface mface--back";
    back.textContent = "✦";

    const front = document.createElement("span");
    front.className = "mface mface--front";
    front.textContent = face;

    card.append(back, front);
    card.addEventListener("click", () => flip(card));
    boardEl.appendChild(card);
  });
}

function flip(card) {
  if (lock || !playing || !card) return;
  if (card.classList.contains("is-flipped") || card.classList.contains("is-matched")) return;

  startTimer();
  card.classList.add("is-flipped");
  buzz(6);

  if (!first) {
    first = card;
    return;
  }

  moves += 1;
  movesEl.textContent = String(moves);

  if (first.dataset.face === card.dataset.face) {
    first.classList.add("is-matched");
    card.classList.add("is-matched");
    first = null;
    matches += 1;
    buzz(14);
    if (matches === TOTAL_PAIRS) win();
    return;
  }

  lock = true;
  const a = first;
  first = null;
  setTimeout(() => {
    a.classList.remove("is-flipped");
    card.classList.remove("is-flipped");
    lock = false;
  }, 620);
}

function win() {
  playing = false;
  stopTimer();
  const seconds = elapsed();
  timeEl.textContent = fmtTime(seconds);

  if (!bestMoves || moves < bestMoves) {
    bestMoves = moves;
    writeNumber("best.memoryMoves", moves);
    bestEl.textContent = String(bestMoves);
    ovKicker.textContent = "New best";
    ovTitle.textContent = `${moves} moves`;
  } else {
    ovKicker.textContent = "Cleared";
    ovTitle.textContent = `${moves} moves`;
  }

  ovText.textContent = `All ${TOTAL_PAIRS} pairs in ${fmtTime(seconds)}. Best is ${bestMoves} moves.`;
  ovBtn.textContent = "Play again";
  overlay.classList.add("is-on");
  buzz([12, 40, 12, 40, 20]);
}

function start() {
  stopTimer();
  first = null;
  lock = false;
  moves = 0;
  matches = 0;
  startedAt = 0;
  playing = true;
  movesEl.textContent = "0";
  timeEl.textContent = "0:00";
  buildDeck();
  overlay.classList.remove("is-on");
}

ovBtn.addEventListener("click", start);
restartBtn.addEventListener("click", start);

start();
ovKicker.textContent = "Memory Match";
ovTitle.textContent = "Find the pairs";
ovText.textContent = "Flip two cards. Matching pairs stay face up. Fewest moves wins.";
ovBtn.textContent = "Play";
overlay.classList.add("is-on");
playing = false;
