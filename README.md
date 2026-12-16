# Chess Position Evaluator

Paste a position in **FEN**, press **Analyze**, and get the **N best moves** with scores and principal
variations, drawn as arrows on an interactive board. Pure JavaScript, no dependencies.

## Run it

Requires Node.js 18 or newer.

```bash
npm install      # nothing to download, but keeps the usual workflow
npm start        # then open http://localhost:5173  (set PORT=... to change)
npm test         # perft, FEN validation, tactics, MultiPV, SAN
```

## Deploy (Vercel or any static host)

The web app is fully client-side (the engine runs in a Web Worker), so it deploys as static files.
`vercel.json` runs `npm run build`, which copies `src/engine` into `public/src/engine`, and serves `public/`.
That generated folder is git-ignored. `server.js` is only for local use. Preview locally with `npm run build`
then any static server on `public/`, e.g. `npx serve public`.

## Using the UI

**Game**
- **Play as** White or Black against the engine, or leave it on *Both sides* to push pieces for both colours. Choosing a side flips the board so you are at the bottom.
- **Engine level:** Beginner, Casual, Club, Strong. Lower levels search shallower and sometimes pick a lower-ranked move from the MultiPV list.
- **Moving:** click a piece to see its legal moves, then click a highlighted square, or drag the piece there. Promotions open a piece picker. The last move is highlighted.
- **Move table and browsing:** every move is listed in a table; click any move to jump to it, or use the buttons / ← → / Home / End. Playing a move from an earlier position **discards the later moves** (there are no variations).
- **Take back** undoes your last move (and the engine's reply). **New game** resets to the start position.
- Checkmate, stalemate, insufficient material, the fifty-move rule and threefold repetition end the game.

**Game review**
- Press *Review game* once there are moves. Every position is analysed and each move is graded by how much winning chance it lost: **inaccuracy** `?!`, **mistake** `?`, **blunder** `??`. A progress bar shows while it runs (it can be cancelled).
- You get accuracy for both sides, an evaluation graph (click it to jump to that move), the flagged symbols in the move table, and a *Key moments* list. Clicking a key moment jumps to the position before the move and draws the move you played in red and the engine's better move in green.
- The review is tied to the game: it disappears if the game changes (a new move, take back, new position).

**Analysis**
- Press *Analyze* at any position (including earlier ones in the game) for the N best moves, with scores and principal variations. The best move is the strong green arrow; click a result to emphasise its arrow. The bar beside the board shows the evaluation from White's point of view.
- Choose N (1-10), max depth and max time. The search runs in a Web Worker, so the page never freezes.

**Position**
- Paste a FEN and press *Apply* (invalid or illegal FENs show an inline error), pick a preset, or toggle side to move / castling rights. Each of these starts a new game from that position.
- **Edit board** mode: drag pieces around (drop one off the board to delete it), or choose a piece in the palette and click squares. Switch back to *Play* to continue.

## Play other bots (UCI)

The engine speaks the UCI protocol, so it can play in Cute Chess, Arena, Lichess-bot and similar tools:

```bash
npm run uci          # or: node src/uci.js
```

Point your GUI at that command (engine type UCI, working directory = this folder). Supported: `uci`, `isready`,
`ucinewgame`, `position startpos|fen ... moves ...`, `go` with `depth`, `movetime`, `wtime/btime/winc/binc/movestogo`,
`infinite` and `perft N`, plus `stop`, `quit` and the options `Hash` (MB) and `MultiPV` (1-10). Searches run in a worker
thread so `stop` is heard instantly, and `info` lines report depth, score (cp or mate), nodes, speed and the line.

## Run the Lichess bot

Copy `.env.example` to `.env` and replace the placeholder with your Lichess bot API token. The local `.env` file is
git-ignored. Start the bot with:

```bash
node lichess.cjs
```

To measure strength against Stockfish (needs `pip install chess` and a stockfish binary):
`python3 tools/match.py --stockfish /usr/games/stockfish --elo 1600 --games 6`. In my own runs it beat Stockfish's
strength limiter at 1320 and 1600 (12/12), scored 4/6 at 2000 and 0/6 at 2400, so expect roughly 2000 (a rough, noisy estimate).

## Engine API

```js
import { analyze } from './src/engine/index.js';

analyze('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { n: 3, depth: 4, timeMs: 3000 });
// {
//   sideToMove: 'w',
//   status: 'ok',                      // ok | checkmate | stalemate | draw
//   moves: [{ san: 'Ra8#', uci: 'a1a8', scoreCp: null, mate: 1, depth: 4,
//             pv: ['a1a8'], pvSan: ['Ra8#'] }, ...],
//   depth: 4, nodes: 4948, elapsedMs: 3
// }
```

- Scores are centipawns from the **side to move's** perspective. `mate` is `+N` (side to move mates in N) or `-N` (gets mated in N); `scoreCp` is `null` for mates.
- `analyze(fen, { history })` takes the FENs played before `fen`, so repetitions are recognised as draws.
- Invalid FENs throw a `FenError` with a readable message (`Missing white king`, `Invalid rank 7: 9 squares`, ...). `validateFen(fen)` returns `{ ok, error }` instead of throwing.
- `reviewGame(startFen, uciMoves, { depth, timeMs, onProgress })` (from `src/engine/review.js`) grades a whole game.
- `gameStatus(fen, historyFens)` reports checkmate / stalemate / draws, including threefold repetition from the game history.
- Other exports: `legalMovesFor(fen)`, `playUci(fen, uci)`, `perft`, `parseFen`, `toFen`, `START_FEN`.

## How it works

| File | Role |
|------|------|
| `src/engine/position.js` | 0x88 board, FEN parser/validator, make/unmake, attack detection |
| `src/engine/movegen.js` | Legal move generation (castling, en passant, promotions), perft |
| `src/engine/eval.js` | Material + piece-square tables, bishop pair, tapered king table, insufficient material |
| `src/engine/search.js` | Iterative-deepening negamax, alpha-beta, **transposition table (Zobrist)**, repetition detection, quiescence, hash/MVV-LVA/killer ordering, check extensions, MultiPV |
| `src/engine/san.js` | SAN and UCI notation |
| `src/engine/review.js` | Game review: per-move grading, accuracy, evaluation curve |
| `src/engine/index.js` | `analyze()` and helpers |
| `src/uci.js`, `src/uci-worker.js` | UCI protocol front-end (search runs in a worker thread) |
| `public/` | Web UI (`app.js`, `worker.js`, `style.css`) |
| `server.js` | Tiny static file server |
| `tools/match.py` | Optional Stockfish match script |
| `tools/ui-tests/` | Optional jsdom tests of the web UI (`cd tools/ui-tests && npm install && npm test`) |

MultiPV works at the root: once N moves have been found, every further root move is searched against the
N-th best score, so the N moves returned always have exact scores. If the time limit hits mid-iteration, the
result of the last completed depth is returned.

## Not included (yet)

PGN import/export, opening book/tablebases, variations in the move list, null-move pruning / late-move reductions,
pondering in UCI. The transposition table is allocated per search (so `Hash` sets its size but it is not kept between moves).
