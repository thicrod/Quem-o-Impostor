#!/usr/bin/env node
// Teste de fumaça contra um servidor JÁ PUBLICADO (ex.: Render).
// 6 jogadores robôs (metade em inglês) entram numa sala nova, jogam um jogo com
// pistas digitadas e outro "em chamada", e saem.
//
//   npm run smoke -- https://seu-jogo.onrender.com
//
// Não mexe em nada além da sala criada pelo próprio teste.

import assert from 'node:assert/strict';
import {
  PROTOCOL, createRoomWith, everyone, everyoneVotes, finishDiscussion, hostDoes, playClueRound, roles,
  startAndReveal, voteAndContinue,
} from '../server/test/helpers.js';

const url = (process.argv[2] || process.env.SMOKE_URL || '').replace(/\/$/, '');
if (!/^https?:\/\//.test(url)) {
  console.error('Uso: npm run smoke -- https://seu-jogo.onrender.com');
  process.exit(1);
}

const started = Date.now();
let bots = [];
try {
  const health = await fetch(`${url}/health`).then((r) => r.json());
  assert.equal(health.ok, true, '/health não respondeu ok');
  console.log(`✔ /health ok (${health.rooms} salas ativas, ${health.online} jogadores online)`);

  const room = await createRoomWith(url, 6, {
    names: ['Bot1', 'Bot2', 'Bot3', 'Bot4', 'Bot5', 'Bot6'],
    langs: ['pt-BR', 'en', 'pt-BR', 'en', 'pt-BR', 'en'],
  });
  bots = room.bots;
  await room.host.waitFor((b) => b.meta, { label: 'dados do servidor' });
  assert.equal(room.host.meta.protocol, PROTOCOL, 'o site publicado é de outra versão: publique o código atual e tente de novo');
  console.log(`✔ sala ${room.code} criada com 6 jogadores (3 em português, 3 em inglês)`);

  // Jogo 1: pistas digitadas, o grupo encontra o impostor
  const secret = await startAndReveal(bots);
  const { impostor } = roles(bots);
  console.log(`✔ cartas distribuídas (palavra: ${secret}, impostor: ${impostor.nickname})`);
  await playClueRound(bots);
  await finishDiscussion(bots);
  await voteAndContinue(bots, everyoneVotes(bots, impostor), 'lastChance');
  await impostor.waitPhase('lastChance');
  await impostor.request('guess:submit', { text: 'palpite-errado' });
  await everyone(bots, (b) => b.waitPhase('result', { timeout: 15000 }));
  assert.equal(bots[0].state.game.result.outcome, 'caught');
  console.log('✔ jogo 1: pistas digitadas, votação, última chance e resultado (+2 para cada inocente)');

  // Jogo 2: em chamada, o host pula a votação e encerra
  await hostDoes(bots, 'settings:update', { payload: { playMode: 'call' } });
  await hostDoes(bots, 'game:playAgain', { phase: 'reveal' });
  await startAndReveal(bots);
  await playClueRound(bots);
  await hostDoes(bots, 'voting:skip', { phase: 'roundEnd' });
  await hostDoes(bots, 'round:endGame', { phase: 'result' });
  assert.equal(bots[0].state.game.result.outcome, 'ended');
  console.log('✔ jogo 2: "Estamos em chamada", votação pulada e jogo encerrado pelo host');

  for (const b of bots) await b.request('room:leave');
  console.log(`\n✅ Servidor OK em ${((Date.now() - started) / 1000).toFixed(1)}s — pronto para 6 jogadores.`);
} catch (err) {
  console.error('\n❌ Falhou:', err.message);
  process.exitCode = 1;
} finally {
  bots.forEach((b) => b.close());
}
