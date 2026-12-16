const { spawn } = require('child_process');
require('dotenv').config();

const TOKEN = process.env.LICHESS_TOKEN;

if (!TOKEN) {
  throw new Error("Missing LICHESS_TOKEN environment variable");
}

const BOT_ID = 'bot-anshuman';
const headers = { Authorization: `Bearer ${TOKEN}` };

// Ask your existing src/uci.js for the best move
function getBestMove(moves, wtime, btime, winc, binc) {
  return new Promise((resolve) => {
    const engine = spawn('node', ['src/uci.js']);
    engine.stdout.on('data', (data) => {
      const match = data.toString().match(/bestmove\s+(\S+)/);
      if (match) {
        engine.kill();
        resolve(match[1]);
      }
    });
    engine.stdin.write('uci\nisready\n');
    engine.stdin.write(moves ? `position startpos moves ${moves}\n` : 'position startpos\n');
    engine.stdin.write(`go wtime ${wtime} btime ${btime} winc ${winc} binc ${binc}\n`);
  });
}

// Stream a single active game
async function playGame(gameId) {
  const res = await fetch(`https://lichess.org/api/bot/game/stream/${gameId}`, { headers });
  let isWhite = true;

  for await (const chunk of res.body) {
    for (const line of Buffer.from(chunk).toString().split('\n').filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.type === 'gameFull') isWhite = event.white.id === BOT_ID;
      const state = event.type === 'gameFull' ? event.state : event.type === 'gameState' ? event : null;
      if (!state || state.status !== 'started') continue;

      const moves = state.moves ? state.moves.trim().split(' ') : [];
      const myTurn = (moves.length % 2 === 0) === isWhite;
      if (myTurn) {
        const move = await getBestMove(state.moves, state.wtime, state.btime, state.winc, state.binc);
        await fetch(`https://lichess.org/api/bot/game/${gameId}/move/${move}`, { method: 'POST', headers });
      }
    }
  }
}

// Listen for incoming challenges and start games
async function main() {
  console.log('Bot online, listening for challenges...');
  const res = await fetch('https://lichess.org/api/stream/event', { headers });
  for await (const chunk of res.body) {
    for (const line of Buffer.from(chunk).toString().split('\n').filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.type === 'challenge' && event.challenge.variant.key === 'standard') {
        await fetch(`https://lichess.org/api/challenge/${event.challenge.id}/accept`, { method: 'POST', headers });
      } else if (event.type === 'gameStart') {
        playGame(event.game.id);
      }
    }
  }
}

main();