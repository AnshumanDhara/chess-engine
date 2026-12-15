#!/usr/bin/env python3
"""Optional: play this engine against Stockfish over UCI (needs `pip install chess` and a stockfish binary).
   python3 tools/match.py --stockfish /usr/games/stockfish --elo 1600 --games 6
"""
import argparse, os, random, chess, chess.engine

ap = argparse.ArgumentParser()
ap.add_argument('--stockfish', default='stockfish'); ap.add_argument('--elo', type=int, default=1600)
ap.add_argument('--games', type=int, default=6); ap.add_argument('--ours', type=float, default=0.25, help='seconds per move for this engine')
args = ap.parse_args()
uci = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'uci.js')

score = 0.0
for g in range(args.games):
    ours_white = g % 2 == 0
    ours = chess.engine.SimpleEngine.popen_uci(['node', uci]); sf = chess.engine.SimpleEngine.popen_uci(args.stockfish)
    sf.configure({'UCI_LimitStrength': True, 'UCI_Elo': args.elo})
    board, rng = chess.Board(), random.Random(g)
    for _ in range(4): board.push(rng.choice(list(board.legal_moves)))   # varied openings
    while not board.is_game_over(claim_draw=True) and board.fullmove_number < 150:
        mine = (board.turn == chess.WHITE) == ours_white
        board.push((ours if mine else sf).play(board, chess.engine.Limit(time=args.ours if mine else 0.05)).move)
    result = board.result(claim_draw=True)
    pts = {'1-0': 1.0 if ours_white else 0.0, '0-1': 0.0 if ours_white else 1.0}.get(result, 0.5)
    score += pts; ours.quit(); sf.quit()
    print(f'game {g + 1}: {"white" if ours_white else "black"} {result} -> {pts}')
print(f'score {score}/{args.games} vs Stockfish Elo {args.elo}')
