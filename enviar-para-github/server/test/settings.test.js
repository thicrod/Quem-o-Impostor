// Testes das configurações avançadas: mix de categorias, voltas de pistas,
// votos anônimos e pontuação-alvo. (Ajuda do impostor: theme.test.js.)

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRoomWith, everyone, everyoneVotes, finishDiscussion, hostDoes, playClueRound, playLap, roles,
  startAndReveal, startServer, voteAndContinue,
} from './helpers.js';

let server;
const bots = [];

before(async () => {
  server = await startServer();
});

after(async () => {
  bots.forEach((b) => b.close());
  await server.close();
});

async function room(n, settings, names) {
  const r = await createRoomWith(server.url, n, names ? { names } : {});
  bots.push(...r.bots);
  if (settings) {
    const res = await r.host.request('settings:update', settings);
    assert.equal(res.ok, true, res.code);
  }
  return r;
}

test('valida as novas configurações', async () => {
  const { host } = await room(3, null, ['Cfg1', 'Cfg2', 'Cfg3']);
  const bad = [
    { clueRounds: 3 }, { playMode: 'telepatia' }, { anonymousVotes: 'sim' }, { targetScore: 5 },
    { impostorHint: 'deus' }, { categories: [] }, { categories: ['naoexiste'] }, { categories: 'comida' },
    { categories: Array.from({ length: 50 }, (_, i) => `c${i}`) },
  ];
  for (const patch of bad) {
    const res = await host.request('settings:update', patch);
    assert.equal(res.ok, false, JSON.stringify(patch));
  }
  const ok = await host.request('settings:update', {
    categories: ['comida', 'animais', 'comida'], clueRounds: 2, playMode: 'call',
    anonymousVotes: true, targetScore: 10, impostorHint: 'letters',
  });
  assert.equal(ok.ok, true, ok.code);
  await host.waitFor((b) => b.state.settings.targetScore === 10);
  assert.deepEqual(host.state.settings.categories, ['comida', 'animais']);
  // compatibilidade: "aleatoria" = todas as categorias
  await host.request('settings:update', { category: 'aleatoria' });
  await host.waitFor((b) => b.state.settings.categories.length > 10);
});

test('mix de categorias: o servidor sorteia entre as escolhidas', async () => {
  const { bots: three, code } = await room(3, { categories: ['comida', 'animais'] }, ['Mix1', 'Mix2', 'Mix3']);
  await startAndReveal(three);
  assert.ok(['comida', 'animais'].includes(server.manager.rooms.get(code).game.category));
});

test('duas voltas de pistas: a segunda começa quando o host quer', async () => {
  const { bots: three, host } = await room(3, { clueRounds: 2 }, ['Volta1', 'Volta2', 'Volta3']);
  await startAndReveal(three);
  await playLap(three);
  assert.equal(host.state.phase, 'clues');
  assert.equal(host.state.game.passInRound, 1, 'a 2ª volta não começa sozinha');
  assert.equal(host.state.game.clueRounds, 2);
  await hostDoes(three, 'clues:anotherLap');
  await host.waitFor((b) => b.state.game.passInRound === 2, { label: '2ª volta' });
  await playLap(three);
  await hostDoes(three, 'clues:startDiscussion', { phase: 'discussion' });
  assert.equal(host.state.game.clues.length, 6);
  assert.deepEqual([...new Set(host.state.game.clues.map((c) => c.pass))], [1, 2]);
});

test('votos anônimos: ninguém recebe quem votou em quem', async () => {
  const { bots: three, host } = await room(3, { anonymousVotes: true }, ['Anon1', 'Anon2', 'Anon3']);
  await startAndReveal(three);
  const { impostor } = roles(three);
  await playClueRound(three);
  await finishDiscussion(three);
  const rec = await voteAndContinue(three, everyoneVotes(three, impostor), 'lastChance');
  assert.deepEqual(rec.votes, []);
  assert.equal(rec.tallies[impostor.id], 2);
  for (const b of three) {
    const leaked = b.received.some((r) => r.event === 'room:state'
      && r.payload.game?.voteHistory?.some((v) => v.votes.length > 0));
    assert.equal(leaked, false, `${b.nickname} recebeu votos individuais`);
  }
  await impostor.waitPhase('lastChance');
  await impostor.request('guess:submit', { text: 'errado' });
  await host.waitPhase('result');
  const innocent = three.find((b) => b !== impostor);
  assert.equal(host.state.players.find((p) => p.id === innocent.id).stats.impostorsFound, 1);
});

test('pontuação-alvo: primeiro a chegar vence a partida e o placar zera na nova partida', async () => {
  const { bots: three, host } = await room(3, { targetScore: 10 }, ['Meta1', 'Meta2', 'Meta3']);
  let result;
  for (let i = 0; i < 12; i += 1) {
    if (i > 0) {
      await hostDoes(three, 'game:playAgain');
    }
    await startAndReveal(three);
    const { impostor } = roles(three);
    await playClueRound(three);
    await finishDiscussion(three);
    // o grupo sempre elimina um inocente: o impostor ganha +3 por rodada
    const innocent = three.find((b) => b !== impostor);
    await voteAndContinue(three, everyoneVotes(three, innocent), 'result');
    await everyone(three, (b) => b.waitPhase('result'));
    result = host.state.game.result;
    if (result.matchOver) break;
    assert.equal(result.champions.length, 0);
  }
  assert.equal(result.matchOver, true);
  const top = Math.max(...host.state.players.map((p) => p.score));
  assert.ok(top >= 10);
  for (const id of result.champions) {
    const p = host.state.players.find((x) => x.id === id);
    assert.equal(p.score, top);
    assert.equal(p.stats.matchesWon, 1);
  }
  await hostDoes(three, 'game:playAgain');
  await host.waitFor((b) => b.state.phase === 'reveal' && b.state.players.every((p) => p.score === 0), { label: 'placar zerado' });
});
