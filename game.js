/**
 * 67 — выделение, стрелки, стены, раунды с нарастающей сложностью.
 */

const TARGET = 67;

let ROWS = 9;
let COLS = 5;
let CELL_W = 50;
let CELL_H = 50;
let walls = new Set();
/** @type {Set<string>} */
let pinnedTs = new Set();
/** @type {(null|Tile)[][]} */
let grid = [];
/** Стартовая пустая клетка при генерации раунда */
let startEmptyR = 6;
let startEmptyC = 2;
let selR = null;
let selC = null;
/** Сумма значений сложенных вручную пар (a+b) за серию до проигрыша */
let mergeScore = 0;
let round = 1;
/** Шаги за текущую серию (с «Новая игра» или после проигрыша до следующего проигрыша) */
let sessionSteps = 0;
let best = Number(localStorage.getItem("best67") || 0);
const LEADERBOARD_KEY = "leaderboard67";
const LEADERBOARD_MAX = 25;
let bestRound = Number(localStorage.getItem("bestRound67") || 1);
let locked = false;
let nextId = 1;
let animating = false;
let wallCandidatePool = [];

/** @typedef {{ id: number, kind: 'zero' } | { id: number, kind: 'n', v: number } | { id: number, kind: 'ts', pinned?: boolean }} Tile */

const boardEl = document.getElementById("board");
const cellsBgEl = document.getElementById("cellsBg");
const tilesLayerEl = document.getElementById("tilesLayer");
const scoreEl = document.getElementById("currentSum");
const bestEl = document.getElementById("bestScore");
const roundEl = document.getElementById("roundNum");
const targetSumEl = document.getElementById("targetSum");
const messageEl = document.getElementById("message");
const hintEl = document.getElementById("hint");
const btnReset = document.getElementById("btnReset");
const stepsEl = document.getElementById("stepsNum");
const leaderboardBodyEl = document.getElementById("leaderboardBody");

const DIR_DELTA = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

const SPAWN_AFTER_MERGE = [1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9];
/** После слияния: пусто ~52%, цифра ~48% (каждая цифра < 6%). */
const EMPTY_AFTER_MERGE_P = 0.52;

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Чем выше раунд — тем меньше цифр при генерации (0.88 → 0.22). */
function digitChanceForRound(r) {
  return Math.max(0.22, 0.88 - (r - 1) * 0.07);
}

/** Число стен на поле (раунд 1 — без стен). */
function wallCountForRound(r) {
  if (r <= 1) return 0;
  return Math.min(22, Math.floor((r - 1) * 1.6));
}

/** Число фишек Ц. */
function tsCountForRound(r) {
  return Math.min(7, 1 + Math.floor((r - 1) * 0.65));
}

function makeTile(v) {
  if (v === "ts") return { id: nextId++, kind: "ts", pinned: true };
  const n = Number(v);
  if (n === 0) return { id: nextId++, kind: "zero" };
  return { id: nextId++, kind: "n", v: n };
}

function isPinnedTs(r, c) {
  return pinnedTs.has(`${r},${c}`);
}

function isMovable(t) {
  return t && t.kind !== "ts";
}

/** Любая клетка без фишки — пустое место (чёрное поле), их может быть несколько. */
function isHole(r, c) {
  return inBounds(r, c) && grid[r][c] === null;
}

function canSelectAt(r, c) {
  if (isPinnedTs(r, c)) return false;
  return !!grid[r][c];
}

function inBounds(r, c) {
  return r >= 0 && r < ROWS && c >= 0 && c < COLS;
}

function wallBetween(r1, c1, r2, c2) {
  if (r1 === r2 && Math.abs(c1 - c2) === 1) {
    return walls.has(`${r1},${Math.min(c1, c2)},R`);
  }
  if (c1 === c2 && Math.abs(r1 - r2) === 1) {
    return walls.has(`${Math.min(r1, r2)},${c1},B`);
  }
  return false;
}

function neighborInDir(r, c, dir) {
  const [dr, dc] = DIR_DELTA[dir];
  const nr = r + dr;
  const nc = c + dc;
  if (!inBounds(nr, nc)) return null;
  if (wallBetween(r, c, nr, nc)) return null;
  return [nr, nc];
}

function posPx(r, c) {
  return { x: c * CELL_W, y: r * CELL_H };
}

function fontSizeFor(v) {
  const s = String(v);
  if (s.length >= 3) return "22px";
  if (s.length === 2) return "30px";
  return "38px";
}

function fillTileInner(inner, t) {
  inner.innerHTML = "";
  inner.className = "tile-inner tile-chip";

  if (t.kind === "ts") {
    inner.classList.add("tile-ts");
    const label = document.createElement("span");
    label.className = "tile-ts-letter";
    label.textContent = "Ц";
    inner.appendChild(label);
    return;
  }

  if (t.kind === "zero") {
    inner.classList.add("tile-zero");
    return;
  }

  const label = document.createElement("span");
  label.className = "tile-num";
  label.textContent = String(t.v);
  label.style.fontSize = fontSizeFor(t.v);
  inner.appendChild(label);
}

/** Складываются только фишки с числом; не пустые (kind zero) и не Ц. */
function isMergeableTile(t) {
  return t?.kind === "n";
}

function canMergeTiles(ta, tb) {
  return isMergeableTile(ta) && isMergeableTile(tb);
}

function canMergeAt(r1, c1, r2, c2) {
  return canMergeTiles(grid[r1]?.[c1], grid[r2]?.[c2]);
}

function mergeSum(va, vb) {
  return va + vb;
}

function randomGenValue(rnd) {
  if (Math.random() > digitChanceForRound(rnd)) return 0;
  return 1 + Math.floor(Math.random() * 9);
}

function randomSpawnValue() {
  return SPAWN_AFTER_MERGE[Math.floor(Math.random() * SPAWN_AFTER_MERGE.length)];
}

function spawnAt(r, c) {
  const tile = makeTile(randomSpawnValue());
  grid[r][c] = tile;
  return tile;
}

/** Итог слияния: пустая клетка остаётся пустой или появляется фишка с числом. @returns {number|null} id новой фишки */
function fillAfterMerge(spawnR, spawnC) {
  if (Math.random() < EMPTY_AFTER_MERGE_P) {
    grid[spawnR][spawnC] = null;
    return null;
  }
  return spawnAt(spawnR, spawnC).id;
}

const tileEls = new Map();
let emptySlotsEl = null;
let selectionEl = null;
let wallsLayerEl = null;
const WALL_THICK = 10;

function buildWallCandidatePool() {
  wallCandidatePool = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS - 1; c++) {
      wallCandidatePool.push([r, c, "R"]);
    }
  }
  for (let r = 0; r < ROWS - 1; r++) {
    for (let c = 0; c < COLS; c++) {
      wallCandidatePool.push([r, c, "B"]);
    }
  }
}

function configureWallsForRound(rnd) {
  const need = wallCountForRound(rnd);
  walls = new Set();
  const pool = shuffle([...wallCandidatePool]);
  for (const [wr, wc, side] of pool) {
    if (walls.size >= need) break;
    walls.add(`${wr},${wc},${side}`);
  }
}

function configureTsForRound(rnd) {
  pinnedTs = new Set();
  const need = tsCountForRound(rnd);
  const cells = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (r === startEmptyR && c === startEmptyC) continue;
      cells.push([r, c]);
    }
  }
  shuffle(cells);
  for (let i = 0; i < need && i < cells.length; i++) {
    pinnedTs.add(`${cells[i][0]},${cells[i][1]}`);
  }
}

function ensureWallsLayer() {
  if (!wallsLayerEl) {
    wallsLayerEl = document.createElement("div");
    wallsLayerEl.className = "walls-layer";
    wallsLayerEl.id = "wallsLayer";
    boardEl.insertBefore(wallsLayerEl, tilesLayerEl);
  }
}

function renderWalls() {
  ensureWallsLayer();
  wallsLayerEl.innerHTML = "";
  const half = WALL_THICK / 2;
  for (const key of walls) {
    const [rs, cs, side] = key.split(",");
    const r = Number(rs);
    const c = Number(cs);
    const p = posPx(r, c);
    const line = document.createElement("div");
    line.className = "wall-line";
    if (side === "R") {
      line.classList.add("wall-v");
      line.style.left = `${p.x + CELL_W - half}px`;
      line.style.top = `${p.y}px`;
      line.style.width = `${WALL_THICK}px`;
      line.style.height = `${CELL_H}px`;
    } else {
      line.classList.add("wall-h");
      line.style.left = `${p.x}px`;
      line.style.top = `${p.y + CELL_H - half}px`;
      line.style.width = `${CELL_W}px`;
      line.style.height = `${WALL_THICK}px`;
    }
    wallsLayerEl.appendChild(line);
  }
}

function buildGridDom() {
  cellsBgEl.innerHTML = "";
  const w = COLS * CELL_W;
  const h = ROWS * CELL_H;
  cellsBgEl.style.width = `${w}px`;
  cellsBgEl.style.height = `${h}px`;
  boardEl.style.width = `${w}px`;
  boardEl.style.height = `${h}px`;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const cell = document.createElement("div");
      cell.className = "cell-slot";
      cellsBgEl.appendChild(cell);
    }
  }
  renderWalls();
}

function renderEmptySlots() {
  if (!emptySlotsEl) {
    emptySlotsEl = document.createElement("div");
    emptySlotsEl.className = "empty-slots-layer";
    boardEl.insertBefore(emptySlotsEl, tilesLayerEl);
  }
  emptySlotsEl.innerHTML = "";
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (grid[r][c] !== null) continue;
      const slot = document.createElement("div");
      slot.className = "empty-slot";
      const p = posPx(r, c);
      slot.style.transform = `translate(${p.x}px, ${p.y}px)`;
      emptySlotsEl.appendChild(slot);
    }
  }
}

/** Выделение только на фишке (не пусто, не Ц). */
function validateSelection() {
  if (selR === null || selC === null) {
    selR = null;
    selC = null;
    return;
  }
  const t = grid[selR]?.[selC];
  if (!t || !canSelectAt(selR, selC)) {
    selR = null;
    selC = null;
  }
}

/**
 * В DOM должно быть 0 или 1 .selection-overlay. Убирает дубликаты (баг с несколькими квадратами).
 * @returns {boolean} нужно ли рисовать выделение
 */
function removeAllSelectionOverlays() {
  boardEl.querySelectorAll(".selection-overlay").forEach((el) => el.remove());
  selectionEl = null;
}

function sanitizeSelectionDom() {
  const overlays = [...boardEl.querySelectorAll(".selection-overlay")];
  const wantSelection =
    selR !== null && selC !== null && inBounds(selR, selC) && canSelectAt(selR, selC);

  if (!wantSelection) {
    if (overlays.length > 0) {
      console.warn(`[67] Выделение снято, но в DOM осталось ${overlays.length} overlay — удаляем`);
      removeAllSelectionOverlays();
    } else {
      selectionEl = null;
    }
    return false;
  }

  if (overlays.length > 1) {
    console.warn(`[67] Лишних выделений: ${overlays.length}, оставляем одно`);
    for (let i = 1; i < overlays.length; i++) overlays[i].remove();
  }

  selectionEl = boardEl.querySelector(".selection-overlay");
  if (!selectionEl || !selectionEl.isConnected) {
    selectionEl = document.createElement("div");
    selectionEl.className = "selection-overlay";
    tilesLayerEl.appendChild(selectionEl);
  }
  return true;
}

function assertSingleSelectionOverlay() {
  const n = boardEl.querySelectorAll(".selection-overlay").length;
  const want = selR !== null && selC !== null ? 1 : 0;
  if (n !== want) {
    console.warn(`[67] Проверка выделения: в DOM ${n}, ожидалось ${want}`);
    sanitizeSelectionDom();
    if (want) renderSelectionOverlayPosition();
  }
}

function renderSelectionOverlayPosition() {
  if (!selectionEl || selR === null || selC === null) return;
  if (!inBounds(selR, selC)) {
    removeAllSelectionOverlays();
    return;
  }
  const p = posPx(selR, selC);
  selectionEl.style.display = "block";
  selectionEl.style.width = `${CELL_W}px`;
  selectionEl.style.height = `${CELL_H}px`;
  selectionEl.style.transform = `translate(${p.x}px, ${p.y}px)`;
}

function renderSelection() {
  validateSelection();
  if (!sanitizeSelectionDom()) return;
  renderSelectionOverlayPosition();
  assertSingleSelectionOverlay();
}

function renderTiles(animFrom, opts = {}) {
  const seen = new Set();

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const t = grid[r][c];
      if (!t) continue;

      seen.add(t.id);
      const target = posPx(r, c);
      let rec = tileEls.get(t.id);

      if (!rec) {
        const el = document.createElement("div");
        el.className = "tile";
        if (isPinnedTs(r, c)) el.classList.add("tile-pinned");
        el.dataset.tileId = String(t.id);
        if (opts.spawnId === t.id) el.classList.add("spawn");
        if (t.merged) el.classList.add("merged");

        const inner = document.createElement("div");
        inner.className = "tile-inner";
        fillTileInner(inner, t);
        el.appendChild(inner);
        tilesLayerEl.appendChild(el);

        const from = animFrom?.get(t.id);
        el.style.transform = from
          ? `translate(${from.x}px, ${from.y}px)`
          : `translate(${target.x}px, ${target.y}px)`;
        if (from) {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              el.style.transform = `translate(${target.x}px, ${target.y}px)`;
            });
          });
        }

        if (!isPinnedTs(r, c)) el.style.cursor = "pointer";
        tileEls.set(t.id, { el, r, c });
      } else {
        const { el } = rec;
        rec.r = r;
        rec.c = c;
        fillTileInner(el.querySelector(".tile-inner"), t);
        el.classList.toggle("merged", !!t.merged);
        el.classList.toggle("spawn", opts.spawnId === t.id);
        const from = animFrom?.get(t.id) ?? posPx(rec.r, rec.c);
        el.style.transform = `translate(${from.x}px, ${from.y}px)`;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            el.style.transform = `translate(${target.x}px, ${target.y}px)`;
          });
        });
      }
      delete t.merged;
    }
  }

  for (const [id, rec] of tileEls) {
    if (!seen.has(id)) {
      rec.el.remove();
      tileEls.delete(id);
    }
  }
  renderEmptySlots();
  renderSelection();
}

function snapshotPositions() {
  const m = new Map();
  for (const [id, rec] of tileEls) {
    m.set(id, posPx(rec.r, rec.c));
  }
  return m;
}

function canMergeAdjacent(selR, selC, dir) {
  const n = neighborInDir(selR, selC, dir);
  if (!n) return false;
  const [nr, nc] = n;
  return canMergeAt(selR, selC, nr, nc);
}

function canMergeThroughHole(selR, selC, dir) {
  const n1 = neighborInDir(selR, selC, dir);
  if (!n1) return false;
  const [er, ec] = n1;
  if (!isHole(er, ec)) return false;
  const n2 = neighborInDir(er, ec, dir);
  if (!n2) return false;
  const [pr, pc] = n2;
  return canMergeAt(selR, selC, pr, pc);
}

function canMoveToHole(selR, selC, dir) {
  const n = neighborInDir(selR, selC, dir);
  if (!n) return false;
  const [er, ec] = n;
  return isHole(er, ec) && isMovable(grid[selR][selC]);
}

function canTransferSelection(selR, selC, dir) {
  const n = neighborInDir(selR, selC, dir);
  if (!n) return false;
  const [nr, nc] = n;
  if (isHole(nr, nc)) return false;
  return isMovable(grid[nr][nc]);
}

function applyAdjacentMerge(selR, selC, dir) {
  const n = neighborInDir(selR, selC, dir);
  if (!n) return null;
  const [nr, nc] = n;
  const a = grid[selR][selC];
  const b = grid[nr][nc];
  if (!canMergeTiles(a, b)) return null;
  const sum = mergeSum(a.v, b.v);
  const keepId = grid[nr][nc].id;
  grid[nr][nc] = { id: keepId, kind: "n", v: sum, merged: true };
  grid[selR][selC] = null;
  const spawnId = fillAfterMerge(selR, selC);
  recordMergeScore(a.v, b.v);
  return { selR: nr, selC: nc, spawnId };
}

function applyMergeThroughHole(selR, selC, dir) {
  const n2 = neighborInDir(selR, selC, dir);
  if (!n2) return null;
  const [er, ec] = n2;
  const n3 = neighborInDir(er, ec, dir);
  if (!n3) return null;
  const [pr, pc] = n3;
  const a = grid[selR][selC];
  const b = grid[pr][pc];
  if (!canMergeTiles(a, b)) return null;
  const sum = mergeSum(a.v, b.v);
  const keepId = grid[pr][pc].id;
  grid[pr][pc] = { id: keepId, kind: "n", v: sum, merged: true };
  grid[selR][selC] = null;
  const spawnId = fillAfterMerge(selR, selC);
  recordMergeScore(a.v, b.v);
  return { selR: pr, selC: pc, spawnId };
}

function recordMergeScore(va, vb) {
  mergeScore += va + vb;
  if (mergeScore > best) {
    best = mergeScore;
    localStorage.setItem("best67", String(best));
  }
}

function applyMoveToHole(selR, selC, dir) {
  const n = neighborInDir(selR, selC, dir);
  if (!n) return null;
  const [er, ec] = n;
  const tile = grid[selR][selC];
  if (!isMovable(tile) || !isHole(er, ec)) return null;

  grid[er][ec] = tile;
  grid[selR][selC] = null;
  return { selR: er, selC: ec };
}

function applyTransferSelection(selR, selC, dir) {
  if (!canTransferSelection(selR, selC, dir)) return null;
  const n = neighborInDir(selR, selC, dir);
  const [nr, nc] = n;
  return { selR: nr, selC: nc };
}

function resolveArrow(dir) {
  if (selR === null || selC === null) return { ok: false, reason: "select" };

  const sr = selR;
  const sc = selC;

  // Один ход = одно действие. Сначала соседнее слияние, затем шаг на пусто,
  // и только потом слияние через пусто (иначе шаг на пустую клетку сразу «съедался» merge-through-hole).
  if (canMergeAdjacent(sr, sc, dir)) {
    const res = applyAdjacentMerge(sr, sc, dir);
    if (!res) return { ok: false };
    selR = res.selR;
    selC = res.selC;
    return { ok: true, spawnId: res.spawnId };
  }
  if (canMoveToHole(sr, sc, dir)) {
    const res = applyMoveToHole(sr, sc, dir);
    if (!res) return { ok: false };
    selR = res.selR;
    selC = res.selC;
    return { ok: true };
  }
  if (canMergeThroughHole(sr, sc, dir)) {
    const res = applyMergeThroughHole(sr, sc, dir);
    if (!res) return { ok: false };
    selR = res.selR;
    selC = res.selC;
    return { ok: true, spawnId: res.spawnId };
  }
  if (canTransferSelection(sr, sc, dir)) {
    const res = applyTransferSelection(sr, sc, dir);
    if (!res) return { ok: false };
    selR = res.selR;
    selC = res.selC;
    return { ok: true, selectionOnly: true };
  }
  return { ok: false, reason: "blocked" };
}

function generateRandomField() {
  grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (r === startEmptyR && c === startEmptyC) continue;
      if (isPinnedTs(r, c)) {
        grid[r][c] = makeTile("ts");
        continue;
      }
      grid[r][c] = makeTile(randomGenValue(round));
    }
  }
}

function setupRound(rnd) {
  configureWallsForRound(rnd);
  configureTsForRound(rnd);
  generateRandomField();
}

function setMessage(text, type = "") {
  messageEl.textContent = text;
  messageEl.className = "message" + (type ? ` ${type}` : "");
}

function updateHud() {
  scoreEl.textContent = String(mergeScore);
  bestEl.textContent = String(best);
  if (roundEl) roundEl.textContent = String(round);
  if (stepsEl) stepsEl.textContent = String(sessionSteps);
  targetSumEl.textContent = String(TARGET);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function loadLeaderboard() {
  try {
    const raw = localStorage.getItem(LEADERBOARD_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLeaderboard(list) {
  localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(list.slice(0, LEADERBOARD_MAX)));
}

function addLeaderboardEntry(name, maxRound, steps, totalMerged) {
  const list = loadLeaderboard();
  list.push({
    name: (name || "").trim().slice(0, 20) || "Игрок",
    maxRound,
    steps,
    mergeScore: totalMerged,
    at: Date.now(),
  });
  list.sort(
    (a, b) =>
      b.maxRound - a.maxRound ||
      (b.mergeScore || 0) - (a.mergeScore || 0) ||
      a.steps - b.steps
  );
  saveLeaderboard(list);
  renderLeaderboard();
}

function renderLeaderboard() {
  if (!leaderboardBodyEl) return;
  const list = loadLeaderboard();
  if (!list.length) {
    leaderboardBodyEl.innerHTML =
      '<tr><td colspan="5" class="leaderboard-empty">Пока пусто — сыграйте до проигрыша</td></tr>';
    return;
  }
  leaderboardBodyEl.innerHTML = list
    .map(
      (e, i) =>
        `<tr><td>${i + 1}</td><td>${escapeHtml(e.name)}</td><td>${e.maxRound}</td><td>${e.mergeScore ?? 0}</td><td>${e.steps}</td></tr>`
    )
    .join("");
}

function hasWinningTile() {
  for (const row of grid) {
    for (const t of row) {
      if (t?.kind === "n" && t.v === TARGET) return true;
    }
  }
  return false;
}

function hasLostTile() {
  for (const row of grid) {
    for (const t of row) {
      if (t?.kind === "n" && t.v > TARGET) return true;
    }
  }
  return false;
}

const MERGE_SEARCH_LIMIT = 2500;

function countsToKey(counts) {
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([v, n]) => `${v}:${n}`)
    .join("|");
}

function listToCounts(arr) {
  const m = new Map();
  for (const v of arr) m.set(v, (m.get(v) || 0) + 1);
  return m;
}

/**
 * Можно ли из фишек с числом (цепочкой сложений) потенциально получить 67.
 * Ограниченный поиск — без зависания UI.
 */
function canPotentiallyReach67() {
  const vals = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (grid[r][c]?.kind === "n") vals.push(grid[r][c].v);
    }
  }
  if (vals.some((v) => v === TARGET)) return true;
  if (vals.length < 2) return false;

  for (let i = 0; i < vals.length; i++) {
    for (let j = i + 1; j < vals.length; j++) {
      if (vals[i] + vals[j] === TARGET) return true;
    }
  }

  let total = 0;
  for (const v of vals) total += v;
  if (total < TARGET) return false;

  const seen = new Set();
  const queue = [listToCounts(vals)];
  seen.add(countsToKey(queue[0]));
  let head = 0;

  while (head < queue.length) {
    if (seen.size >= MERGE_SEARCH_LIMIT) return true;

    const counts = queue[head++];
    if (counts.has(TARGET)) return true;

    const keys = [...counts.keys()];
    for (let i = 0; i < keys.length; i++) {
      for (let j = i; j < keys.length; j++) {
        const a = keys[i];
        const b = keys[j];
        if (a === b && (counts.get(a) || 0) < 2) continue;
        const sum = a + b;
        if (sum > TARGET) continue;

        const next = new Map(counts);
        const dec = (v) => {
          const n = next.get(v) - 1;
          if (n <= 0) next.delete(v);
          else next.set(v, n);
        };
        dec(a);
        if (b !== a) dec(b);
        next.set(sum, (next.get(sum) || 0) + 1);

        if (next.has(TARGET)) return true;

        const key = countsToKey(next);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push(next);
      }
    }
  }
  return false;
}

function showWin(onContinue) {
  document.querySelector(".win-overlay")?.remove();
  const ov = document.createElement("div");
  ov.className = "win-overlay";
  ov.innerHTML = `<div class="win-box">67!<br><small>Раунд ${round} пройден</small><br><small style="font-size:14px">Клик — следующий раунд</small></div>`;
  const go = () => {
    ov.remove();
    onContinue();
  };
  ov.addEventListener("click", go);
  document.body.appendChild(ov);
}

function showGameOverDialog(title, subtitle) {
  document.querySelector(".win-overlay")?.remove();
  selR = null;
  selC = null;
  removeAllSelectionOverlays();
  const maxRound = round;
  const steps = sessionSteps;
  const savedMergeScore = mergeScore;
  const ov = document.createElement("div");
  ov.className = "win-overlay loss-overlay";
  ov.innerHTML = `
    <div class="win-box loss-box">
      <div class="loss-title">${escapeHtml(title)}</div>
      <small>${escapeHtml(subtitle)}</small>
      <p class="loss-stats">Раунд ${maxRound} · сложено ${savedMergeScore} · шагов ${steps}</p>
      <label class="loss-name-label">
        Ваше имя
        <input type="text" id="lossNameInput" maxlength="20" placeholder="Введите имя" autocomplete="nickname" />
      </label>
      <button type="button" class="loss-submit-btn" id="lossSubmitBtn">В таблицу и продолжить</button>
    </div>`;
  document.body.appendChild(ov);
  const input = ov.querySelector("#lossNameInput");
  const btn = ov.querySelector("#lossSubmitBtn");
  input.focus();
  const submit = () => {
    addLeaderboardEntry(input.value, maxRound, steps, savedMergeScore);
    ov.remove();
    continueAfterLoss();
  };
  btn.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  });
}

function showLossDialog() {
  showGameOverDialog("Перебор!", `Число больше ${TARGET}`);
}

function continueAfterLoss() {
  locked = false;
  sessionSteps = 0;
  mergeScore = 0;
  clearBoardDom();
  startRound(true);
  setMessage(`Снова раунд ${round}. Сложено сброшено — новая серия до проигрыша.`);
  updateHud();
}

/**
 * @param {boolean} afterMove — проверка «нет пути к 67» только после хода, не в начале раунда
 */
function checkEnd(afterMove = false) {
  if (hasLostTile()) {
    locked = true;
    showLossDialog();
    setMessage(`Проигрыш: число больше ${TARGET}. Введите имя для таблицы лидеров.`, "err");
    return;
  }
  if (hasWinningTile()) {
    if (round > bestRound) {
      bestRound = round;
      localStorage.setItem("bestRound67", String(bestRound));
    }
    showWin(() => nextRound());
    return;
  }
  if (afterMove && !canPotentiallyReach67()) {
    locked = true;
    showGameOverDialog(
      "Конец игры",
      `Нет фишек, из которых можно получить ${TARGET}`
    );
    setMessage(`Нельзя получить ${TARGET} — конец игры`, "err");
    return;
  }
  locked = false;
  const max = maxOnBoard();
  setMessage(`Раунд ${round}. Макс: ${max}. Нужна фишка ${TARGET}`);
}

function maxOnBoard() {
  let m = 0;
  for (const row of grid) {
    for (const t of row) {
      if (t?.kind === "n" && t.v > m) m = t.v;
    }
  }
  return m;
}

async function doArrow(dir) {
  if (locked || animating) return;
  if (selR === null) {
    setMessage("Сначала выберите фишку кликом", "err");
    return;
  }

  const before = snapshotPositions();
  const result = resolveArrow(dir);

  if (!result.ok) {
    if (result.reason === "select") setMessage("Сначала выберите фишку кликом", "err");
    else setMessage("Нельзя в эту сторону (стена?)", "err");
    return;
  }

  animating = true;
  sessionSteps += 1;
  updateHud();
  renderTiles(before, { spawnId: result.spawnId });

  setTimeout(() => {
    animating = false;
    validateSelection();
    sanitizeSelectionDom();
    renderSelection();
    requestAnimationFrame(() => checkEnd(true));
  }, 160);
}

function selectTile(r, c) {
  if (!canSelectAt(r, c)) return;
  if (selR === r && selC === c) {
    selR = null;
    selC = null;
    renderSelection();
    setMessage("Выделение снято");
    return;
  }
  selR = r;
  selC = c;
  renderSelection();
  setMessage("Стрелки: слияние → на пусто → смена выделения");
}

function onBoardClick(e) {
  if (locked || animating) return;
  const cell = e.target.closest(".tile");
  if (!cell || cell.classList.contains("tile-pinned")) return;
  const id = Number(cell.dataset.tileId);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (grid[r][c]?.id === id) {
        selectTile(r, c);
        return;
      }
    }
  }
}

function clearBoardDom() {
  tileEls.forEach((rec) => rec.el.remove());
  tileEls.clear();
  removeAllSelectionOverlays();
  emptySlotsEl = null;
  selR = null;
  selC = null;
}

function startRound(keepMergeScore) {
  selR = null;
  selC = null;
  locked = false;
  if (!keepMergeScore) mergeScore = 0;
  setupRound(round);
  updateHud();
  buildGridDom();
  renderTiles(null);
  const tsN = tsCountForRound(round);
  const wN = wallCountForRound(round);
  setMessage(
    `Раунд ${round}: цифр ~${Math.round(digitChanceForRound(round) * 100)}%, Ц: ${tsN}, стен: ${wN}. Цель — фишка ${TARGET}.`
  );
  document.querySelector(".win-overlay")?.remove();
}

function nextRound() {
  round += 1;
  startRound(true);
}

function newGame() {
  round = 1;
  sessionSteps = 0;
  mergeScore = 0;
  clearBoardDom();
  startRound(false);
  updateHud();
}

function onKey(e) {
  const map = {
    ArrowLeft: "left",
    ArrowRight: "right",
    ArrowUp: "up",
    ArrowDown: "down",
    a: "left",
    d: "right",
    w: "up",
    s: "down",
  };
  const dir = map[e.key];
  if (!dir) return;
  e.preventDefault();
  doArrow(dir);
}

let touchStart = null;

function onTouchStart(ev) {
  const t = ev.changedTouches?.[0] || ev.touches?.[0];
  if (!t) return;
  touchStart = { x: t.clientX, y: t.clientY };
}

function onTouchEnd(ev) {
  if (!touchStart) return;
  const t = ev.changedTouches?.[0];
  if (!t) return;
  const dx = t.clientX - touchStart.x;
  const dy = t.clientY - touchStart.y;
  touchStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 28) return;
  if (Math.abs(dx) > Math.abs(dy)) doArrow(dx > 0 ? "right" : "left");
  else doArrow(dy > 0 ? "down" : "up");
}

btnReset.addEventListener("click", newGame);
document.addEventListener("keydown", onKey);
boardEl.addEventListener("click", onBoardClick);
tilesLayerEl.style.pointerEvents = "auto";
boardEl.addEventListener("touchstart", onTouchStart, { passive: true });
boardEl.addEventListener("touchend", onTouchEnd, { passive: true });

let boardConfig;

async function init() {
  const res = await fetch("board.json");
  boardConfig = await res.json();
  ROWS = boardConfig.rows;
  COLS = boardConfig.cols;
  CELL_W = boardConfig.cellW || 50;
  CELL_H = boardConfig.cellH || 50;
  startEmptyR = boardConfig.greenStart[0];
  startEmptyC = boardConfig.greenStart[1];

  buildWallCandidatePool();

  document.documentElement.style.setProperty("--rows", String(ROWS));
  document.documentElement.style.setProperty("--cols", String(COLS));
  document.documentElement.style.setProperty("--cell-w", `${CELL_W}px`);
  document.documentElement.style.setProperty("--cell-h", `${CELL_H}px`);

  if (hintEl) {
    hintEl.textContent =
      "Проигрыш — имя в таблицу лидеров, затем тот же раунд. «Новая игра» — с 1-го раунда.";
  }
  renderLeaderboard();
  newGame();
}

init().catch((err) => {
  console.error(err);
  setMessage("Запустите через start.bat.", "err");
});
