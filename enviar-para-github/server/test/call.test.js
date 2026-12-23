// Modo "Estamos em chamada" (We're in a call): as pistas são faladas. Ninguém
// digita nada: quem falou aperta "Já falei" e a vez passa para o próximo.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  closeVoting, continueAfterVotes, createRoomWith, everyone, everyoneVotes, finishDiscussion, hostDoes, playClueRound,
  playLap, roles, sleep, startAndReveal, startServer, vote, voteAndContinue,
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

async function room(names, settings) {
  const r = await createRoomWith(server.url, names.length, { names });
  bots.push(...r.bots);
  if (settings) {
    const res = await r.host.request('settings:update', settings);
    assert.equal(res.ok, true, res.code);
  }
  return r;
}

const CALL = { playMode: 'call' };

test('o modo texto é o padrão e continua igual: pista digitada, sem botão "Já falei"', async () => {
  const { bots: three, host } = await room(['Txt1', 'Txt2', 'Txt3']);
  assert.equal(host.state.settings.playMode, 'text');
  await startAndReveal(three);
  assert.equal(host.state.game.playMode, 'text');
  const current = three.find((b) => b.id === host.state.game.currentTurnId);
  assert.equal((await current.request('clue:spoken')).code, 'CLUE_TYPED_MODE');
  assert.equal(host.state.game.currentTurnId, current.id, 'a vez não passou');
  assert.equal((await current.request('clue:submit', { text: 'pistinha' })).ok, true);
  await host.waitFor((b) => b.state.game.clues.length === 1, { label: 'pista' });
  assert.equal(host.state.game.clues[0].text, 'pistinha');
});

test('em chamada: "Já falei" passa a vez na ordem, e só quem está na vez pode apertar', async () => {
  const { bots: four, host } = await room(['Voz1', 'Voz2', 'Voz3', 'Voz4'], CALL);
  await startAndReveal(four);
  assert.equal(host.state.game.playMode, 'call');
  const order = [...host.state.game.turnOrder];
  assert.equal(order.length, 4);

  for (const [i, playerId] of order.entries()) {
    await everyone(four, (b) => b.waitFor((x) => x.state.game.currentTurnId === playerId, { label: `vez ${i + 1}` }));
    for (const b of four.filter((x) => x.id !== playerId)) {
      assert.equal((await b.request('clue:spoken')).code, 'NOT_YOUR_TURN');
    }
    assert.equal(host.state.game.currentTurnId, playerId, 'ninguém passa a vez dos outros');
    const speaker = four.find((b) => b.id === playerId);
    assert.equal((await speaker.request('clue:spoken')).ok, true);
  }

  await everyone(four, (b) => b.waitFor((x) => x.state.game.cluesDone, { label: 'todos falaram' }));
  assert.equal(host.state.game.currentTurnId, null);
  assert.equal(host.state.game.clues.length, 4);
  assert.ok(host.state.game.clues.every((c) => c.spoken && !c.skipped && c.text === null), 'nada foi digitado');
  await sleep(120);
  assert.equal(host.state.phase, 'clues', 'espera o host seguir em frente');
  await hostDoes(four, 'clues:startDiscussion', { phase: 'discussion' });
});

test('em chamada o servidor não aceita pista digitada nem mensagem no chat', async () => {
  const { bots: three, host } = await room(['Mudo1', 'Mudo2', 'Mudo3'], { ...CALL, discussionMode: 'chat' });
  await startAndReveal(three);
  const current = three.find((b) => b.id === host.state.game.currentTurnId);
  assert.equal((await current.request('clue:submit', { text: 'digitei' })).code, 'CLUE_SPOKEN_MODE');
  assert.equal(host.state.game.clues.length, 0);
  await playClueRound(three);
  assert.equal(host.state.game.discussionMode, 'call', 'em chamada a conversa também é por voz');
  assert.equal((await current.request('chat:send', { text: 'oi' })).code, 'CHAT_OFF');
});

test('toque duplo em "Já falei" não passa a vez de duas pessoas', async () => {
  const { bots: three, host } = await room(['Toque1', 'Toque2', 'Toque3'], CALL);
  await startAndReveal(three);
  const [firstId, secondId] = host.state.game.turnOrder;
  const first = three.find((b) => b.id === firstId);
  const [a, b] = await Promise.all([first.request('clue:spoken'), first.request('clue:spoken')]);
  assert.equal(a.ok, true);
  assert.equal(b.code, 'NOT_YOUR_TURN');
  await host.waitFor((x) => x.state.game.turnIndex === 1, { label: 'segunda vez' });
  assert.equal(host.state.game.currentTurnId, secondId);
});

test('quem esqueceu de apertar: o host passa a vez; duas voltas também funcionam', async () => {
  const { bots: three, host } = await room(['Esq1', 'Esq2', 'Esq3'], { ...CALL, clueRounds: 2 });
  await startAndReveal(three);
  const lazy = three.find((b) => b !== host);
  await playLap(three, { skip: new Set([lazy.nickname]) });
  assert.equal(host.state.game.clues.find((c) => c.playerId === lazy.id).skipped, true);
  assert.equal(host.state.game.passInRound, 1);
  await hostDoes(three, 'clues:anotherLap');
  await host.waitFor((b) => b.state.game.passInRound === 2, { label: '2ª volta' });
  await playLap(three);
  assert.equal(host.state.game.clues.length, 6);
});

test('reconectar no meio da vez: continua sendo a vez dele', async () => {
  const { bots: three, host, code } = await room(['Volta1', 'Volta2', 'Volta3'], CALL);
  await startAndReveal(three);
  if (host.state.game.currentTurnId === host.id) await host.request('clue:spoken');
  await host.waitFor((b) => b.state.game.currentTurnId && b.state.game.currentTurnId !== host.id, { label: 'vez de outro' });
  const current = three.find((b) => b.id === host.state.game.currentTurnId);
  await current.reconnect();
  assert.equal((await current.resume(code)).ok, true);
  await current.waitFor((b) => b.state?.game?.currentTurnId === b.id, { label: 'minha vez de novo' });
  assert.equal((await current.request('clue:spoken')).ok, true);
});

async function toLastChance(names) {
  const r = await room(names, CALL);
  const secret = await startAndReveal(r.bots);
  const { impostor, innocents } = roles(r.bots);
  await playClueRound(r.bots);
  await finishDiscussion(r.bots);
  await voteAndContinue(r.bots, everyoneVotes(r.bots, impostor), 'lastChance');
  await everyone(r.bots, (b) => b.waitPhase('lastChance'));
  return { ...r, secret, impostor, innocents };
}

test('palpite falado: o host marca "acertou" e o impostor rouba a vitória', async () => {
  const { bots: three, host, impostor, innocents } = await toLastChance(['Pal1', 'Pal2', 'Pal3']);
  const guest = three.find((b) => b !== host);
  assert.equal((await guest.request('guess:judge', { correct: true })).code, 'NOT_HOST');
  assert.equal((await host.request('guess:judge', { correct: 'sim' })).code, 'BAD_REQUEST');
  await hostDoes(three, 'guess:judge', { payload: { correct: true }, phase: 'result' });
  const { result } = host.state.game;
  assert.equal(result.outcome, 'stolen');
  assert.equal(result.guessSpoken, true);
  assert.equal(result.guessCorrect, true);
  assert.equal(result.guess, null);
  assert.equal(result.pointsDelta[impostor.id], 2);
  for (const b of innocents) assert.equal(result.pointsDelta[b.id], 0);
});

test('palpite falado: o host marca "errou" e o grupo vence', async () => {
  const { bots: three, host, impostor, innocents } = await toLastChance(['Err1', 'Err2', 'Err3']);
  await hostDoes(three, 'guess:judge', { payload: { correct: false }, phase: 'result' });
  const { result } = host.state.game;
  assert.equal(result.outcome, 'caught');
  assert.equal(result.guessSpoken, true);
  assert.equal(result.guessCorrect, false);
  assert.equal(result.pointsDelta[impostor.id], 0);
  for (const b of innocents) assert.equal(result.pointsDelta[b.id], 2);
});

test('em chamada o impostor ainda pode digitar o palpite, se preferir', async () => {
  const { host, impostor, secret } = await toLastChance(['Dig1', 'Dig2', 'Dig3']);
  assert.equal((await impostor.request('guess:submit', { text: secret })).ok, true);
  await host.waitPhase('result');
  assert.equal(host.state.game.result.outcome, 'stolen');
  assert.equal(host.state.game.result.guessSpoken, false);
});

test('no modo texto o palpite é digitado: o host não decide se acertou', async () => {
  const { bots: three, host } = await room(['Tpal1', 'Tpal2', 'Tpal3']);
  await startAndReveal(three);
  const { impostor } = roles(three);
  await playClueRound(three);
  await finishDiscussion(three);
  await vote(three, everyoneVotes(three, impostor));
  await closeVoting(three);
  await continueAfterVotes(three, 'lastChance');
  assert.equal((await host.request('guess:judge', { correct: true })).code, 'GUESS_TYPED_MODE');
  assert.equal(host.state.phase, 'lastChance');
});
