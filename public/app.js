// UI: board (play + edit modes), game history, engine opponent, analysis, arrows, eval bar.
import { START_FEN, validateFen, legalMovesFor, playUci, gameStatus } from './src/engine/index.js';
import { winPercent } from './src/engine/review.js';

const PRESETS = [
  ['Start position', START_FEN],
  ['Back-rank mate in 1', '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'],
  ['Kiwipete (tactical)', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'],
  ['Hanging queen', 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'],
];
// Engine strength: search limits, plus how often it plays a lower-ranked move (from MultiPV)
// that is no more than `window` centipawns worse than the best one.
const LEVELS = {
  beginner: { depth: 1, timeMs: 300, n: 4, mistake: 0.5, window: 400 },
  casual:   { depth: 2, timeMs: 500, n: 3, mistake: 0.3, window: 200 },
  club:     { depth: 3, timeMs: 1000, n: 2, mistake: 0.1, window: 100 },
  strong:   { depth: 6, timeMs: 2500, n: 1, mistake: 0, window: 0 },
};
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const glyph = (p) => GLYPH[p.toLowerCase()] + '\uFE0E'; // \uFE0E = text (not emoji) presentation
const FILES = 'abcdefgh';
const $ = (s) => document.querySelector(s);

// board[0] is a8 ... board[63] is h1 (FEN reading order); pieces are FEN letters or null
const state = { board: Array(64).fill(null), side: 'w', castling: '', ep: '-', half: 0, full: 1 };
const nameOf = (i) => FILES[i % 8] + (8 - Math.floor(i / 8));
const idxOf = (n) => (8 - +n[1]) * 8 + FILES.indexOf(n[0]);

// The game: start position + list of played moves; `ply` is the position being viewed (0 = start).
let game = { startFen: START_FEN, moves: [], ply: 0 };
let mode = 'play', engineSide = null; // engineSide: 'w' | 'b' | null (no engine)
let flipped = false, tool = 'select', selected = null;
let valid = false, legal = [], status = { over: false };
let results = null, activeMove = 0, busy = false, pending = null, errorMsg = '';
let worker = null, reqId = 0;
let review = null, reviewing = null, reviewFocus = null; // finished review {key,data}; running {worker,...}; arrows to show

const fenAt = (ply) => (ply === 0 ? game.startFen : game.moves[ply - 1].fen);
// FENs of the positions before the one on the board: lets the engine see repetitions in the game.
const historyFens = () => [game.startFen, ...game.moves.map((m) => m.fen)].slice(0, game.ply);

// ---------- state <-> FEN ----------
function setStateFromFen(fen) {
  const [placement, side, castle, ep, half, full] = fen.trim().split(/\s+/);
  const board = [];
  for (const ch of placement) {
    if (ch === '/') continue;
    if (/\d/.test(ch)) for (let k = 0; k < +ch; k++) board.push(null);
    else board.push(ch);
  }
  Object.assign(state, { board, side, castling: castle === '-' ? '' : castle, ep, half: +half, full: +full });
}
function stateFen() {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let s = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = state.board[r * 8 + f];
      if (!p) { empty++; continue; }
      if (empty) { s += empty; empty = 0; }
      s += p;
    }
    rows.push(s + (empty || ''));
  }
  const cs = [...'KQkq'].filter((c) => state.castling.includes(c)).join('') || '-';
  return `${rows.join('/')} ${state.side} ${cs} ${state.ep} ${state.half} ${state.full}`;
}
// After a manual edit, drop castling rights whose king/rook left home, and the en passant square.
function sanitizeAfterEdit() {
  const need = { K: ['e1', 'K', 'h1', 'R'], Q: ['e1', 'K', 'a1', 'R'], k: ['e8', 'k', 'h8', 'r'], q: ['e8', 'k', 'a8', 'r'] };
  state.castling = [...state.castling].filter((c) => {
    const [ks, kp, rs, rp] = need[c];
    return state.board[idxOf(ks)] === kp && state.board[idxOf(rs)] === rp;
  }).join('');
  state.ep = '-';
}

// ---------- worker (analysis and engine moves share it) ----------
function newWorker() {
  worker = new Worker('/worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.id !== reqId) return;
    const kind = pending;
    busy = false; pending = null;
    if (kind === 'engine') {
      if (data.ok && data.result.moves.length) { playMove(chooseEngineMove(data.result, LEVELS[$('#level').value])); return; }
      errorMsg = data.ok ? 'The engine found no move.' : data.error;
    } else if (data.ok) { results = data.result; activeMove = 0; errorMsg = ''; }
    else { results = null; errorMsg = data.error; }
    renderAll();
  };
}
function cancelSearch() {
  if (busy) { worker.terminate(); newWorker(); busy = false; pending = null; reqId++; }
}
function invalidate() { // the position changed: forget results, cancel any search, close the promotion picker
  results = null; selected = null; errorMsg = '';
  $('#promo').hidden = true;
  cancelSearch();
}
function runAnalyze() {
  if (!valid || busy) return;
  const clampInt = (el, lo, hi) => Math.min(hi, Math.max(lo, parseInt(el.value, 10) || lo));
  const n = clampInt($('#n'), 1, 10), depth = clampInt($('#depth'), 1, 20), timeMs = clampInt($('#time'), 100, 60000);
  $('#n').value = n; $('#depth').value = depth; $('#time').value = timeMs;
  busy = true; pending = 'analysis'; results = null; errorMsg = ''; reqId++;
  worker.postMessage({ id: reqId, fen: stateFen(), opts: { n, depth, timeMs, history: historyFens() } });
  renderAll();
}

// ---------- engine opponent ----------
function maybeEngineMove() {
  if (!engineSide || mode !== 'play' || !valid || busy || status.over) return;
  if (game.ply !== game.moves.length || state.side !== engineSide) return;
  const L = LEVELS[$('#level').value];
  busy = true; pending = 'engine'; results = null; errorMsg = ''; reqId++;
  worker.postMessage({ id: reqId, fen: stateFen(), opts: { n: L.n, depth: L.depth, timeMs: L.timeMs, history: historyFens() } });
  renderAll();
}
function chooseEngineMove(res, L) {
  const mv = res.moves;
  const score = (m) => (m.mate != null ? Math.sign(m.mate) * (100000 - Math.abs(m.mate)) : m.scoreCp);
  let pick = mv[0];
  if (mv.length > 1 && !(mv[0].mate > 0) && Math.random() < L.mistake) {
    const pool = mv.slice(1).filter((m) => score(mv[0]) - score(m) <= L.window);
    if (pool.length) pick = pool[Math.floor(Math.random() * pool.length)];
  }
  return pick.uci;
}
const humanCanMove = () => mode === 'play' && valid && !status.over && state.side !== engineSide && !(busy && pending === 'engine');

// ---------- game flow ----------
function loadPosition() { setStateFromFen(fenAt(game.ply)); invalidate(); refresh(); }
function newGame(fen) { cancelReview(); game = { startFen: fen, moves: [], ply: 0 }; loadPosition(); maybeEngineMove(); }
function restartFromState() { cancelReview(); game = { startFen: stateFen(), moves: [], ply: 0 }; invalidate(); refresh(); maybeEngineMove(); }

function playMove(uci) {
  const m = legal.find((x) => x.uci === uci);
  if (!m) return;
  const next = playUci(stateFen(), uci);
  cancelReview();
  game.moves = game.moves.slice(0, game.ply); // playing from an earlier position discards the later moves
  game.moves.push({ san: m.san, uci, fen: next });
  game.ply = game.moves.length;
  loadPosition();
  maybeEngineMove();
}
function goTo(ply) {
  ply = Math.max(0, Math.min(game.moves.length, ply));
  if (reviewFocus && reviewFocus.ply !== ply) reviewFocus = null; // key-moment arrows belong to one position
  if (ply === game.ply) return;
  game.ply = ply; loadPosition();
  if (ply === game.moves.length) maybeEngineMove();
}
function takeBack() {
  if (!game.moves.length) return;
  cancelReview();
  const sideAt = (k) => fenAt(k).split(' ')[1];
  game.moves.pop();
  while (engineSide && game.moves.length && sideAt(game.moves.length) === engineSide) game.moves.pop(); // back to the human's turn
  game.ply = game.moves.length;
  loadPosition(); maybeEngineMove();
}
function tryHumanMove(from, to) {
  if (!humanCanMove()) return;
  const cands = legal.filter((m) => m.from === nameOf(from) && m.to === nameOf(to));
  if (!cands.length) return;
  if (cands.length === 1) { playMove(cands[0].uci); return; }
  showPromo(cands); // several candidates = promotion
}
function showPromo(cands) {
  const box = $('#promo'), white = state.side === 'w';
  box.innerHTML = '';
  for (const pc of 'qrbn') {
    const m = cands.find((c) => c.uci.endsWith(pc));
    const b = document.createElement('button');
    b.type = 'button'; b.className = white ? 'w' : 'b'; b.textContent = glyph(white ? pc.toUpperCase() : pc);
    b.setAttribute('aria-label', 'Promote to ' + { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[pc]);
    b.addEventListener('click', () => { box.hidden = true; playMove(m.uci); });
    box.append(b);
  }
  box.hidden = false;
}


// ---------- game review ----------
const SYMBOL = { inaccuracy: '?!', mistake: '?', blunder: '??' };
const LABEL = { best: 'the best move', good: 'a good move', inaccuracy: 'an inaccuracy', mistake: 'a mistake', blunder: 'a blunder' };
const gameKey = () => game.startFen + '|' + game.moves.map((m) => m.uci).join(' ');
const reviewValid = () => !!review && review.key === gameKey();
const fmtCp = (cp) => (Math.abs(cp) >= 9000 ? (cp > 0 ? 'winning' : 'lost') : (cp > 0 ? '+' : '') + (cp / 100).toFixed(1));

function startReview() {
  if (!game.moves.length || reviewing) return;
  const key = gameKey(), w = new Worker('/worker.js', { type: 'module' });
  reviewing = { worker: w, key, done: 0, total: game.moves.length + 1 };
  w.onmessage = ({ data }) => {
    if (!reviewing || reviewing.key !== key) return;
    if (data.progress) { reviewing.done = data.progress[0]; renderReview(); return; }
    w.terminate(); reviewing = null;
    if (data.ok) review = { key, data: data.review }; else errorMsg = data.error;
    renderAll();
  };
  w.postMessage({ id: 0, review: true, startFen: game.startFen, moves: game.moves.map((m) => m.uci), opts: { depth: 5, timeMs: 600 } });
  renderAll();
}
function cancelReview() { if (reviewing) { reviewing.worker.terminate(); reviewing = null; } reviewFocus = null; }

// Jump to the position before a flagged move and draw the played move (red) and the engine's choice (green).
function focusMoment(ply) {
  const m = review.data.moves[ply - 1];
  reviewFocus = { ply: ply - 1, best: m.bestUci, played: m.uci };
  if (game.ply === ply - 1) renderAll(); else goTo(ply - 1);
}

function renderReview() {
  const box = $('#review');
  if (reviewing) {
    box.hidden = false;
    box.innerHTML = `<div class="loading"><span class="spinner"></span>Reviewing game… ${reviewing.done}/${reviewing.total} positions</div>
      <progress max="${reviewing.total}" value="${reviewing.done}"></progress><div><button id="reviewCancel" type="button">Cancel</button></div>`;
    return;
  }
  if (!reviewValid()) { box.hidden = true; box.innerHTML = ''; return; }
  const d = review.data, N = d.moves.length, W = 300, H = 90;
  const x = (i) => (i / N) * W, y = (cp) => H * (1 - winPercent(cp) / 100);
  const pts = d.evals.map((cp, i) => `${x(i).toFixed(1)},${y(cp).toFixed(1)}`).join(' ');
  const dots = d.moves.filter((m) => SYMBOL[m.cls]).map((m) => `<circle class="dot ${m.cls}" cx="${x(m.ply).toFixed(1)}" cy="${y(d.evals[m.ply]).toFixed(1)}" r="3"><title>${m.san}${SYMBOL[m.cls]}</title></circle>`).join('');
  const acc = (v) => (v === null ? '–' : Math.round(v) + '%');
  const cnt = (c) => `${c.inaccuracy} inaccuracies · ${c.mistake} mistakes · ${c.blunder} blunders`;
  const flagged = d.moves.filter((m) => SYMBOL[m.cls]);
  const moments = flagged.map((m) => {
    const num = fenAt(m.ply - 1).split(' ')[5], dots = m.color === 'w' ? '.' : '…';
    const better = m.bestSan ? `Better: ${m.bestSan}. ` : '';
    return `<li><button type="button" data-moment="${m.ply}"><span class="mname">${num}${dots} ${m.san}<span class="sym ${m.cls}">${SYMBOL[m.cls]}</span></span>
      <span class="mdetail">${better}${fmtCp(m.cpBefore)} → ${fmtCp(m.cpAfter)} for ${m.color === 'w' ? 'White' : 'Black'}</span></button></li>`;
  }).join('');
  const cur = game.ply > 0 ? d.moves[game.ply - 1] : null;
  const note = !cur ? '' : `<p class="rv-note"><strong>${cur.san}</strong> is ${LABEL[cur.cls]}.${
    cur.cls !== 'best' && cur.bestSan ? ` The engine preferred <strong>${cur.bestSan}</strong>. <button type="button" data-moment="${cur.ply}">Show</button>` : ''}</p>`;
  box.hidden = false;
  box.innerHTML = `<div class="rv-summary"><div><small>White accuracy</small><br><strong>${acc(d.accuracy.w)}</strong></div>
      <div><small>Black accuracy</small><br><strong>${acc(d.accuracy.b)}</strong></div></div>
    <div class="rv-counts"><span>White: ${cnt(d.counts.w)}</span><span>Black: ${cnt(d.counts.b)}</span></div>
    <svg id="reviewGraph" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evaluation graph. Click to jump to a move.">
      <rect class="g-bg" width="${W}" height="${H}"/><polygon class="g-area" points="0,${H} ${pts} ${W},${H}"/>
      <line class="g-mid" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"/>${dots}
      <line class="g-cur" x1="${x(game.ply).toFixed(1)}" x2="${x(game.ply).toFixed(1)}" y1="0" y2="${H}"/></svg>
    ${note}${flagged.length ? `<p class="rv-title">Key moments</p><ol class="moments">${moments}</ol>` : '<p class="rv-note">No inaccuracies, mistakes or blunders found.</p>'}`;
}

// ---------- editing (Edit board mode) ----------
function edited() { sanitizeAfterEdit(); restartFromState(); }
function loadFen(fen) {
  const v = validateFen(fen);
  if (!v.ok) { showFenError(v.error); return false; }
  newGame(fen.trim().replace(/\s+/g, ' ')); return true;
}
function showFenError(msg) { const el = $('#fenError'); el.textContent = msg; el.hidden = !msg; }

function onSquareClick(idx) {
  $('#promo').hidden = true;
  if (mode === 'edit') {
    if (tool === 'erase') { state.board[idx] = null; edited(); }
    else if (tool !== 'select') { state.board[idx] = tool; edited(); }
    return;
  }
  if (!humanCanMove()) return;
  if (selected !== null && legal.some((m) => m.from === nameOf(selected) && m.to === nameOf(idx))) {
    const from = selected; selected = null; renderBoard(); tryHumanMove(from, idx); return;
  }
  const p = state.board[idx];
  selected = p && idx !== selected && (p === p.toUpperCase()) === (state.side === 'w') ? idx : null;
  renderBoard();
}
function onDrop(e, idx) {
  e.preventDefault();
  const data = e.dataTransfer.getData('text/plain');
  if (mode === 'play') { if (data.startsWith('sq:')) tryHumanMove(+data.slice(3), idx); return; }
  if (data.startsWith('sq:')) {
    const from = +data.slice(3);
    if (from === idx) return;
    state.board[idx] = state.board[from]; state.board[from] = null;
  } else if (data.startsWith('pc:')) state.board[idx] = data.slice(3);
  else return;
  edited();
}

// ---------- rendering ----------
function renderBoard() {
  const el = $('#board'); el.innerHTML = '';
  const from = selected !== null ? nameOf(selected) : null;
  const targets = new Set(from ? legal.filter((m) => m.from === from).map((m) => m.to) : []);
  const last = game.ply > 0 ? game.moves[game.ply - 1].uci : '';
  const canMove = humanCanMove();
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const rank = flipped ? i : 7 - i, file = flipped ? 7 - j : j;
    const idx = (7 - rank) * 8 + file, p = state.board[idx], name = nameOf(idx);
    const sq = document.createElement('div');
    sq.className = 'sq ' + ((rank + file) % 2 === 0 ? 'dark' : 'light');
    if (idx === selected) sq.classList.add('selected');
    if (last && (name === last.slice(0, 2) || name === last.slice(2, 4))) sq.classList.add('last');
    if (targets.has(name)) sq.classList.add('target', ...(p ? ['occupied'] : []));
    if (j === 0) sq.insertAdjacentHTML('beforeend', `<i class="rk">${rank + 1}</i>`);
    if (i === 7) sq.insertAdjacentHTML('beforeend', `<i class="fl">${FILES[file]}</i>`);
    if (p) {
      const span = document.createElement('span');
      const own = (p === p.toUpperCase()) === (state.side === 'w');
      span.className = 'piece ' + (p === p.toUpperCase() ? 'w' : 'b');
      span.textContent = glyph(p);
      span.draggable = mode === 'edit' || (canMove && own);
      span.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', 'sq:' + idx); e.dataTransfer.effectAllowed = 'move'; });
      span.addEventListener('dragend', (e) => { if (mode === 'edit' && e.dataTransfer.dropEffect === 'none') { state.board[idx] = null; edited(); } });
      sq.append(span);
    }
    sq.addEventListener('click', () => onSquareClick(idx));
    sq.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
    sq.addEventListener('drop', (e) => onDrop(e, idx));
    el.append(sq);
  }
}

function centre(name) {
  const file = FILES.indexOf(name[0]), rank = +name[1] - 1;
  return [(flipped ? 7 - file : file) + 0.5, (flipped ? rank : 7 - rank) + 0.5];
}
function arrowSvg(uci, color, opacity, width) {
  const [x1, y1] = centre(uci.slice(0, 2)), [x2, y2] = centre(uci.slice(2, 4));
  const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const head = 0.34, tx = x2 - ux * 0.08, ty = y2 - uy * 0.08, bx = tx - ux * head, by = ty - uy * head;
  const sx = x1 + ux * 0.22, sy = y1 + uy * 0.22, px = -uy * head * 0.55, py = ux * head * 0.55;
  return `<g opacity="${opacity}" fill="${color}" stroke="${color}">
    <line x1="${sx}" y1="${sy}" x2="${bx + ux * 0.03}" y2="${by + uy * 0.03}" stroke-width="${width}" stroke-linecap="round"/>
    <polygon points="${tx},${ty} ${bx + px},${by + py} ${bx - px},${by - py}" stroke-width="0.02" stroke-linejoin="round"/></g>`;
}
function renderArrows() {
  const svg = $('#arrows'); svg.innerHTML = '';
  if ((!results || results.status !== 'ok') && reviewFocus && reviewFocus.ply === game.ply) {
    svg.innerHTML = (reviewFocus.best ? arrowSvg(reviewFocus.best, 'var(--best)', 0.9, 0.17) : '') + arrowSvg(reviewFocus.played, 'var(--danger)', 0.75, 0.12);
    return;
  }
  if (!results || results.status !== 'ok') return;
  const parts = [];
  results.moves.forEach((m, i) => { if (i !== activeMove) parts.push(arrowSvg(m.uci, i === 0 ? 'var(--best)' : 'var(--alt)', i === 0 ? 0.7 : 0.4, 0.12)); });
  const a = results.moves[activeMove];
  if (a) parts.push(arrowSvg(a.uci, activeMove === 0 ? 'var(--best)' : 'var(--alt)', 0.95, 0.17));
  svg.innerHTML = parts.join('');
}

const fmtScore = (m) => m.mate != null ? (m.mate > 0 ? `M${m.mate}` : `-M${-m.mate}`) : (m.scoreCp > 0 ? '+' : '') + (m.scoreCp / 100).toFixed(2);
function renderResults() {
  const box = $('#results');
  if (busy) { box.innerHTML = `<div class="loading"><span class="spinner"></span>${pending === 'engine' ? 'Engine is thinking…' : 'Searching…'}</div>`; return; }
  if (errorMsg) { box.innerHTML = ''; const p = document.createElement('p'); p.className = 'error'; p.textContent = errorMsg; box.append(p); return; }
  if (!results) { box.innerHTML = `<p class="muted">${valid ? 'Press Analyze to see the best moves.' : 'Fix the position to enable analysis.'}</p>`; return; }
  if (results.status === 'checkmate') { box.innerHTML = `<div class="status checkmate">Checkmate — ${state.side === 'w' ? 'Black' : 'White'} wins.</div>`; return; }
  if (results.status === 'stalemate') { box.innerHTML = '<div class="status">Stalemate — the game is drawn.</div>'; return; }
  if (results.status === 'draw') { box.innerHTML = `<div class="status">Draw — ${results.reason}.</div>`; return; }
  box.innerHTML = '<ol class="moves"></ol>';
  const ol = box.firstChild;
  results.moves.forEach((m, i) => {
    const li = document.createElement('li');
    if (i === activeMove) li.classList.add('active');
    li.innerHTML = `<span class="score">${fmtScore(m)}</span><span class="san">${m.san}</span><span class="uci">${m.uci}</span><span class="pv">${m.pvSan.join(' ')}</span>`;
    li.addEventListener('click', () => { activeMove = i; renderResults(); renderArrows(); });
    ol.append(li);
  });
  const note = results.note ? ` ${results.note}` : '';
  box.insertAdjacentHTML('beforeend', `<p class="meta">Depth ${results.depth} · ${results.nodes.toLocaleString()} nodes · ${results.elapsedMs} ms. Scores are from ${state.side === 'w' ? "White's" : "Black's"} point of view.${note}</p>`);
}

function renderEvalBar() {
  const fill = $('#evalFill'), text = $('#evalText');
  $('#evalbar').classList.toggle('flipped', flipped);
  let pct = 50, label = '0.0';
  if (results && results.status === 'ok') {
    const top = results.moves[0], w = state.side === 'w' ? 1 : -1;
    if (top.mate != null) { pct = top.mate * w > 0 ? 100 : 0; label = (top.mate * w > 0 ? '' : '-') + 'M' + Math.abs(top.mate); }
    else { const cp = top.scoreCp * w; pct = 100 / (1 + Math.exp(-cp / 400)); label = (cp > 0 ? '+' : '') + (cp / 100).toFixed(1); }
  } else if (status.over && status.winner) { pct = status.winner === 'w' ? 100 : 0; label = '#'; }
  fill.style.height = pct + '%';
  text.textContent = label;
  text.style.color = '#7d8c99';
}

// Move table: one row per full move; every SAN cell jumps to that position.
function renderHistory() {
  const box = $('#history');
  if (!game.moves.length) { box.innerHTML = '<p class="empty">No moves yet. Click a piece, then a highlighted square.</p>'; }
  else {
    const [, startSide, , , , startNum] = game.startFen.split(' ');
    const rows = [];
    game.moves.forEach((m, i) => {
      const white = (startSide === 'w') === (i % 2 === 0);
      const num = +startNum + Math.floor((i + (startSide === 'b' ? 1 : 0)) / 2);
      const last = rows[rows.length - 1];
      if (white) rows.push({ num, w: i + 1, b: null });
      else if (last && last.num === num && last.b === null) last.b = i + 1;
      else rows.push({ num, w: null, b: i + 1 });
    });
    const rv = reviewValid() ? review.data.moves : null;
    const cell = (ply) => {
      if (ply === null) return '<td>…</td>';
      const cls = rv && SYMBOL[rv[ply - 1].cls] ? rv[ply - 1].cls : '';
      return `<td class="mv${ply === game.ply ? ' cur' : ''}" data-ply="${ply}">${game.moves[ply - 1].san}${cls ? `<span class="sym ${cls}">${SYMBOL[cls]}</span>` : ''}</td>`;
    };
    box.innerHTML = `<table><thead><tr><th>#</th><th>White</th><th>Black</th></tr></thead><tbody>${
      rows.map((r) => `<tr><td class="num">${r.num}.</td>${cell(r.w)}${r.b === null ? '<td></td>' : cell(r.b)}</tr>`).join('')}</tbody></table>`;
    const cur = box.querySelector('.cur');
    if (cur) {
      const cellRect = cur.getBoundingClientRect(), boxRect = box.getBoundingClientRect();
      if (cellRect.top < boxRect.top) box.scrollTop -= boxRect.top - cellRect.top;
      else if (cellRect.bottom > boxRect.bottom) box.scrollTop += cellRect.bottom - boxRect.bottom;
    }
  }
  const end = game.moves.length;
  $('#navFirst').disabled = $('#navPrev').disabled = game.ply === 0;
  $('#navNext').disabled = $('#navLast').disabled = game.ply === end;
  $('#takeBack').disabled = end === 0;

  const gs = $('#gameStatus');
  gs.className = 'gstatus';
  if (status.over) {
    gs.classList.add('over');
    gs.textContent = status.winner ? `${status.reason} — ${status.winner === 'w' ? 'White' : 'Black'} wins (${status.result})` : `Draw — ${status.reason} (½-½)`;
  } else if (busy && pending === 'engine') gs.textContent = 'Engine is thinking…';
  else gs.textContent = (state.side === 'w' ? 'White' : 'Black') + ' to move';
  if (game.ply < end) gs.insertAdjacentHTML('beforeend', `<small>Viewing move ${game.ply} of ${end}. Playing a move here discards the later moves.</small>`);
}

function renderPanel() {
  $('#fen').value = stateFen();
  document.querySelectorAll('input[name=side]').forEach((r) => { r.checked = r.value === state.side; });
  document.querySelectorAll('input[data-c]').forEach((c) => { c.checked = state.castling.includes(c.dataset.c); });
  $('#epInfo').textContent = state.ep;
  $('#analyze').disabled = !valid || busy;
  $('#reviewBtn').disabled = !game.moves.length || !!reviewing;
  $('#modePlay').setAttribute('aria-pressed', String(mode === 'play'));
  $('#modeEdit').setAttribute('aria-pressed', String(mode === 'edit'));
  $('#palette').hidden = mode !== 'edit';
  $('#hint').textContent = mode === 'edit'
    ? 'Edit mode: drag pieces to rearrange (drop one off the board to remove it), or pick a palette piece and click squares. Any edit starts a new game from the edited position.'
    : 'Click a piece to see its legal moves, then click a highlighted square (or drag the piece there). Use ← → or the buttons to step through the game.';
}

function renderAll() { renderBoard(); renderArrows(); renderResults(); renderEvalBar(); renderHistory(); renderReview(); renderPanel(); }
function refresh() {
  const fen = stateFen(), v = validateFen(fen);
  valid = v.ok; showFenError(v.ok ? '' : v.error);
  legal = valid ? legalMovesFor(fen) : [];
  const fens = [game.startFen, ...game.moves.map((m) => m.fen)].slice(0, game.ply + 1);
  status = valid ? gameStatus(fen, fens) : { over: false };
  renderAll();
}

// ---------- wiring ----------
function setMode(m) {
  mode = m; tool = 'select'; selected = null; $('#promo').hidden = true;
  document.querySelectorAll('#palette button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  renderAll();
  if (m === 'play') maybeEngineMove();
}

function init() {
  const pal = $('#palette');
  const addTool = (id, text, cls, title) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text; b.title = title; b.className = cls; b.dataset.tool = id;
    b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', title);
    b.addEventListener('click', () => {
      tool = tool === id ? 'select' : id;
      pal.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.tool === tool)));
    });
    if (/^[a-z]$/i.test(id)) { b.draggable = true; b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', 'pc:' + id); e.dataTransfer.effectAllowed = 'move'; }); }
    pal.append(b);
  };
  const names = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
  for (const p of 'KQRBNP') addTool(p, glyph(p), 'w', `Place white ${names[p.toLowerCase()]}`);
  for (const p of 'kqrbnp') addTool(p, glyph(p), 'b', `Place black ${names[p]}`);
  addTool('erase', '⌫', '', 'Erase pieces');

  for (const [name, fen] of PRESETS) $('#preset').add(new Option(name, fen));
  $('#preset').addEventListener('change', (e) => loadFen(e.target.value));
  $('#newGame').addEventListener('click', () => { $('#preset').selectedIndex = 0; newGame(START_FEN); });
  $('#takeBack').addEventListener('click', takeBack);
  $('#clear').addEventListener('click', () => { state.board = Array(64).fill(null); state.castling = ''; edited(); });
  $('#apply').addEventListener('click', () => loadFen($('#fen').value));
  $('#fen').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadFen($('#fen').value); });
  $('#flip').addEventListener('click', () => { flipped = !flipped; renderAll(); });
  $('#analyze').addEventListener('click', runAnalyze);
  $('#modePlay').addEventListener('click', () => setMode('play'));
  $('#modeEdit').addEventListener('click', () => setMode('edit'));
  $('#playAs').addEventListener('change', (e) => {
    const v = e.target.value;
    engineSide = ({ both: null, w: 'b', b: 'w' })[v];
    if (v !== 'both') flipped = v === 'b'; // human at the bottom
    cancelSearch(); renderAll(); maybeEngineMove();
  });

  $('#navFirst').addEventListener('click', () => goTo(0));
  $('#navPrev').addEventListener('click', () => goTo(game.ply - 1));
  $('#navNext').addEventListener('click', () => goTo(game.ply + 1));
  $('#navLast').addEventListener('click', () => goTo(game.moves.length));
  $('#reviewBtn').addEventListener('click', startReview);
  $('#review').addEventListener('click', (e) => {
    if (e.target.closest('#reviewCancel')) { cancelReview(); renderAll(); return; }
    const mom = e.target.closest('[data-moment]');
    if (mom) { focusMoment(+mom.dataset.moment); return; }
    const g = e.target.closest('#reviewGraph');
    if (g && reviewValid()) {
      const r = g.getBoundingClientRect(), N = review.data.moves.length;
      goTo(Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1))) * N));
    }
  });
  $('#history').addEventListener('click', (e) => { const td = e.target.closest('td[data-ply]'); if (td) goTo(+td.dataset.ply); });
  document.addEventListener('keydown', (e) => {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = { ArrowLeft: () => goTo(game.ply - 1), ArrowRight: () => goTo(game.ply + 1), Home: () => goTo(0), End: () => goTo(game.moves.length) }[e.key];
    if (k) { e.preventDefault(); k(); }
  });

  document.querySelectorAll('input[name=side]').forEach((r) => r.addEventListener('change', () => { state.side = r.value; state.ep = '-'; restartFromState(); }));
  document.querySelectorAll('input[data-c]').forEach((c) => c.addEventListener('change', () => {
    const set = new Set(state.castling); c.checked ? set.add(c.dataset.c) : set.delete(c.dataset.c);
    state.castling = [...'KQkq'].filter((x) => set.has(x)).join(''); restartFromState();
  }));

  newWorker();
  setStateFromFen(START_FEN);
  refresh();
}
init();
