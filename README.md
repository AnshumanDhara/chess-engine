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

## Using the UI

**Game**
- **Play as** White or Black against the engine, or leave it on *Both sides* to push pieces for both colours. Choosing a side flips the board so you are at the bottom.
- **Engine level:** Beginner, Casual, Club, Strong. Lower levels search shallower and sometimes pick a lower-ranked move from the MultiPV list.
- **Moving:** click a piece to see its legal moves, then click a highlighted square, or drag the piece there. Promotions open a piece picker. The last move is highlighted.
- **Move table and browsing:** every move is listed in a table; click any move to jump to it, or use the buttons / ← → / Home / End. Playing a move from an earlier position **discards the later moves** (there are no variations).
- **Take back** undoes your last move (and the engine's reply). **New game** resets to the start position.
- Checkmate, stalemate, insufficient material, the fifty-move rule and threefold repetition end the game.

**Analysis**
- Press *Analyze* at any position (including earlier ones in the game) for the N best moves, with scores and principal variations. The best move is the strong green arrow; click a result to emphasise its arrow. The bar beside the board shows the evaluation from White's point of view.
- Choose N (1-10), max depth and max time. The search runs in a Web Worker, so the page never freezes.

**Position**
- Paste a FEN and press *Apply* (invalid or illegal FENs show an inline error), pick a preset, or toggle side to move / castling rights. Each of these starts a new game from that position.
- **Edit board** mode: drag pieces around (drop one off the board to delete it), or choose a piece in the palette and click squares. Switch back to *Play* to continue.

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
- Invalid FENs throw a `FenError` with a readable message (`Missing white king`, `Invalid rank 7: 9 squares`, ...). `validateFen(fen)` returns `{ ok, error }` instead of throwing.
- `gameStatus(fen, historyFens)` reports checkmate / stalemate / draws, including threefold repetition from the game history.
- Other exports: `legalMovesFor(fen)`, `playUci(fen, uci)`, `perft`, `parseFen`, `toFen`, `START_FEN`.

## How it works

| File | Role |
|------|------|
| `src/engine/position.js` | 0x88 board, FEN parser/validator, make/unmake, attack detection |
| `src/engine/movegen.js` | Legal move generation (castling, en passant, promotions), perft |
| `src/engine/eval.js` | Material + piece-square tables, bishop pair, tapered king table, insufficient material |
| `src/engine/search.js` | Iterative-deepening negamax, alpha-beta, quiescence, MVV-LVA + killer ordering, check extensions, MultiPV |
| `src/engine/san.js` | SAN and UCI notation |
| `src/engine/index.js` | `analyze()` and helpers |
| `public/` | Web UI (`app.js`, `worker.js`, `style.css`) |
| `server.js` | Tiny static file server |

MultiPV works at the root: once N moves have been found, every further root move is searched against the
N-th best score, so the N moves returned always have exact scores. If the time limit hits mid-iteration, the
result of the last completed depth is returned.

## Not included (out of MVP scope)

UCI protocol, PGN import/export, opening books/tablebases, transposition table, variations in the move list.
The search itself does not detect repetitions (a FEN has no history); repetition is detected at game level in the UI.
