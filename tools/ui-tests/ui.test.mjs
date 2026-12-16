import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const ROOT = new URL('../../', import.meta.url);
const { analyze } = await import(new URL('src/engine/index.js', ROOT));

const html = fs.readFileSync(new URL('public/index.html', ROOT), 'utf8').replace(/<script[^>]*><\/script>/, '');
const dom = new JSDOM(html, { url: 'http://localhost/' });
const { window } = dom;
Object.assign(globalThis, { document: window.document, window, Option: window.Option, Event: window.Event });
let scrollIntoViewCalls = 0;
window.Element.prototype.scrollIntoView = () => { scrollIntoViewCalls++; };
globalThis.Worker = class {
  postMessage(msg) { setTimeout(() => { let data; try { data = { id: msg.id, ok: true, result: analyze(msg.fen, msg.opts) }; } catch (e) { data = { id: msg.id, ok: false, error: e.message }; } if (!this.dead) this.onmessage?.({ data }); }, 0); }
  terminate() { this.dead = true; }
};
await import(new URL('public/app.js', ROOT));

const $ = (s) => document.querySelector(s);
const sleep = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const sq = (idx) => $('#board').children[idx];            // display order, board not flipped
const at = (name) => sq((8 - +name[1]) * 8 + 'abcdefgh'.indexOf(name[0]));
const atFlipped = (name) => sq((+name[1] - 1) * 8 + 7 - 'abcdefgh'.indexOf(name[0]));
const moves = () => [...document.querySelectorAll('#history td.mv')].map((t) => t.textContent);
const say = (m) => console.log('ok -', m);

assert.match($('#history').textContent, /No moves yet/);
assert.equal($('#gameStatus').textContent, 'White to move'); say('initial state');

$('#playAs').value = 'w'; $('#playAs').dispatchEvent(new window.Event('change'));
click(at('e2')); assert.equal(document.querySelectorAll('.sq.target').length, 2, 'e2 pawn shows 2 targets');
click(at('e4')); assert.deepEqual(moves(), ['e4']); assert.equal($('#gameStatus').textContent, 'Engine is thinking…');
assert.ok(at('e4').classList.contains('last')); say('click-to-play, legal-move dots, last-move highlight');

await sleep(); assert.equal(moves().length, 2, 'engine (black) replied'); assert.equal($('#gameStatus').textContent, 'White to move');
say('engine replies as black: ' + moves().join(' '));

click($('#navPrev')); assert.match($('#gameStatus').textContent, /Viewing move 1 of 2/);
click($('#navFirst')); assert.equal(moves().length, 2); assert.equal(document.querySelectorAll('td.cur').length, 0);
document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
assert.equal($('td.cur').textContent, 'e4'); say('navigation buttons + arrow keys');
click(document.querySelectorAll('#history td.mv')[1]); assert.equal(document.querySelectorAll('td.cur')[0].dataset.ply, '2'); say('click move in table');

click($('#navFirst')); click(at('d2')); click(at('d4'));        // new move from the start: later moves discarded
await sleep(); assert.equal(moves()[0], 'd4'); assert.equal(moves().length, 2); say('playing from earlier position discards later moves: ' + moves().join(' '));

click($('#takeBack')); await sleep(); assert.equal(moves().length, 0); say('take back returns to human turn');

$('#playAs').value = 'b'; $('#playAs').dispatchEvent(new window.Event('change'));
await sleep(); assert.equal(moves().length, 1, 'engine (white) opens when playing as black');
assert.equal($('#gameStatus').textContent, 'Black to move');
click(atFlipped('e7')); click(atFlipped('e5')); await sleep();
assert.equal(moves().length, 3, 'human can play black after the engine opening');
say('engine plays white and human replies as black: ' + moves().join(' '));
assert.equal(scrollIntoViewCalls, 0, 'updating move history does not scroll the page');

$('#playAs').value = 'both'; $('#playAs').dispatchEvent(new window.Event('change'));
click($('#flip'));
click($('#navFirst'));
const history = $('#history'), getRect = window.Element.prototype.getBoundingClientRect;
history.scrollTop = 0;
window.Element.prototype.getBoundingClientRect = function () {
  if (this === history) return { top: 0, bottom: 100 };
  if (this.matches?.('#history .cur')) return { top: 120, bottom: 140 };
  return getRect.call(this);
};
click($('#navLast'));
const historyScrollTop = history.scrollTop;
window.Element.prototype.getBoundingClientRect = getRect;
assert.equal(historyScrollTop, 40, 'only the move-history panel scrolls to the current move');
assert.equal(window.scrollY, 0, 'move-history updates leave the page position unchanged');
$('#fen').value = '8/P6k/8/8/8/8/8/K7 w - - 0 1'; click($('#apply'));
click(at('a7')); click(at('a8')); assert.equal($('#promo').hidden, false, 'promotion picker shown');
click($('#promo button')); assert.deepEqual(moves(), ['a8=Q']); say('promotion picker');

$('#fen').value = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'; click($('#apply'));
click(at('a1')); click(at('a8'));
assert.match($('#gameStatus').textContent, /Checkmate — White wins \(1-0\)/); say('game over: ' + $('#gameStatus').textContent);
click(at('g2')); assert.equal(moves().length, 1, 'no moves after game over');

$('#fen').value = 'nonsense'; click($('#apply')); assert.equal($('#fenError').hidden, false); say('invalid FEN shows inline error');

click($('#modeEdit')); assert.equal($('#palette').hidden, false);
$('#fen').value = '4k3/8/8/8/8/8/8/4K3 w - - 0 1'; click($('#apply'));
document.querySelector('#palette button[data-tool="Q"]').click(); click(at('d4'));
assert.match($('#fen').value, /^4k3\/8\/8\/8\/3Q4\/8\/8\/4K3 w/); say('edit mode: palette placement updates FEN');

click($('#analyze')); await sleep(300);
assert.ok(document.querySelectorAll('ol.moves li').length >= 1); assert.ok($('#arrows').innerHTML.includes('polygon')); say('analysis list + arrows');
console.log('ALL UI CHECKS PASSED');
process.exit(0);
