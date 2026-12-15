import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const ROOT = new URL('../../', import.meta.url);
const { analyze } = await import(new URL('src/engine/index.js', ROOT));
const { reviewGame } = await import(new URL('src/engine/review.js', ROOT));

const html = fs.readFileSync(new URL('public/index.html', ROOT), 'utf8').replace(/<script[^>]*><\/script>/, '');
const dom = new JSDOM(html, { url: 'http://localhost/' });
const { window } = dom;
Object.assign(globalThis, { document: window.document, window, Option: window.Option, Event: window.Event });
window.Element.prototype.scrollIntoView = () => {};
globalThis.Worker = class {
  postMessage(msg) {
    setTimeout(() => {
      if (this.dead) return;
      if (msg.review) {
        const progress = [];
        let data;
        try { data = { id: msg.id, ok: true, review: reviewGame(msg.startFen, msg.moves, { depth: 3, timeMs: 1000, onProgress: (d, t) => progress.push([d, t]) }) }; }
        catch (e) { data = { id: msg.id, ok: false, error: e.message }; }
        progress.forEach((p) => this.onmessage?.({ data: { id: msg.id, progress: p } }));
        if (!this.dead) this.onmessage?.({ data });
      } else {
        let data; try { data = { id: msg.id, ok: true, result: analyze(msg.fen, msg.opts) }; } catch (e) { data = { id: msg.id, ok: false, error: e.message }; }
        this.onmessage?.({ data });
      }
    }, 0);
  }
  terminate() { this.dead = true; }
};
await import(new URL('public/app.js', ROOT));

const $ = (s) => document.querySelector(s);
const sleep = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const at = (name) => $('#board').children[(8 - +name[1]) * 8 + 'abcdefgh'.indexOf(name[0])];
const play = (from, to) => { click(at(from)); click(at(to)); };
const say = (m) => console.log('ok -', m);

assert.equal($('#reviewBtn').disabled, true); say('review button disabled with no moves');
for (const [f, t] of [['e2','e4'],['e7','e5'],['f1','c4'],['b8','c6'],['d1','h5'],['g8','f6'],['h5','f7']]) play(f, t);
assert.match($('#gameStatus').textContent, /Checkmate/);
assert.equal($('#reviewBtn').disabled, false);

click($('#reviewBtn')); assert.equal($('#review').hidden, false); assert.match($('#review').textContent, /Reviewing game/);
assert.equal($('#reviewBtn').disabled, true); say('progress shown while reviewing');
await sleep(1500);
assert.match($('#review').textContent, /White accuracy/); assert.ok($('#reviewGraph')); say('review finished: ' + $('.rv-summary').textContent.replace(/\s+/g, ' ').trim());

const cells = [...document.querySelectorAll('#history td.mv')];
const nf6 = cells.find((c) => c.textContent.startsWith('Nf6'));
assert.ok(nf6.querySelector('.sym.blunder'), 'Nf6 marked as blunder in the move table'); assert.match(nf6.textContent, /Nf6\?\?/);
assert.ok(!cells[0].querySelector('.sym'), 'e4 not flagged'); say('blunder symbol in move table: ' + nf6.textContent);

const mom = document.querySelector('[data-moment="6"]'); assert.ok(mom, 'Nf6 listed under key moments');
assert.match(mom.textContent, /Nf6\?\?/); assert.match(mom.textContent, /Better:/);
click(mom);
assert.equal($('td.cur')?.dataset.ply, '5', 'jumped to the position before the move');
assert.equal(document.querySelectorAll('#arrows g').length, 2, 'two arrows: played and better');
assert.ok($('#arrows').innerHTML.includes('var(--danger)') && $('#arrows').innerHTML.includes('var(--best)')); say('key moment shows played (red) + better (green) arrows');

click($('#navNext')); assert.equal(document.querySelectorAll('#arrows g').length, 0, 'arrows vanish on navigation');
assert.match($('.rv-note').textContent, /Nf6 is a blunder/); say('per-move note: ' + $('.rv-note').textContent.replace(/\s+/g, ' ').trim());

const g = $('#reviewGraph'); g.getBoundingClientRect = () => ({ left: 0, width: 300 });
g.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 150 }));
assert.equal($('td.cur').dataset.ply, '4'); say('clicking the graph jumps to that move (ply 4)');   // 150/300*7 = 3.5 -> round 4

click($('#navFirst')); click(at('e2')); click(at('e4'));          // new move at ply 0 discards moves: review must disappear
assert.equal($('#review').hidden, true); say('review hidden once the game changes');

// cancel path
for (const [f, t] of [['e7','e5'],['g1','f3']]) play(f, t);
click($('#reviewBtn')); click($('#reviewCancel')); assert.equal($('#review').hidden, true); assert.equal($('#reviewBtn').disabled, false); say('cancel works');
await sleep(300); assert.equal($('#review').hidden, true, 'cancelled review does not reappear');
console.log('ALL REVIEW UI CHECKS PASSED');
process.exit(0);
