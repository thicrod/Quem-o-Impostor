// O tema (categoria) da palavra é segredo: só o host vê, e só no lobby.
// Estes testes olham TODOS os pacotes que cada jogador recebeu.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRoomWith, dealCards, everyone, everyoneVotes, finishDiscussion, hostDoes, playClueRound, roles,
  startAndReveal, startServer, voteAndContinue,
} from './helpers.js';
import { mainWord } from '../src/text.js';
import { wordBank } from '../src/wordBank.js';

let server;
const bots = [];

before(async () => {
  server = await startServer();
});

after(async () => {
  bots.forEach((b) => b.close());
  await server.close();
});

async function room(names, settings, langs) {
  const r = await createRoomWith(server.url, names.length, { names, langs });
  bots.push(...r.bots);
  const res = await r.host.request('settings:update', settings);
  assert.equal(res.ok, true, res.code);
  await everyone(r.bots, (b) => b.waitFor((x) => x.state.settings.impostorMode === (settings.impostorMode ?? 'noWord')));
  return r;
}

/** Marcas que denunciam o tema: chave, emoji e nome em todos os idiomas, e quantas palavras ele tem. */
function marksOf(key) {
  const cat = wordBank.categories.get(key);
  return [`"${key}"`, cat.emoji, ...Object.values(cat.labels).map((l) => `"${l}"`), `"total":${cat.words.length}`];
}

/** Pacotes de jogo recebidos (sem o catálogo público de temas, que é igual para todo mundo). */
const packets = (bot, filter = () => true) => bot.received.filter((r) => r.event !== 'server:meta' && filter(r));
const leaksOf = (bot, marks, filter) => packets(bot, filter)
  .flatMap((r) => marks.filter((m) => JSON.stringify(r.payload ?? '').includes(m)).map((m) => `${r.payload?.phase ?? r.event}: ${m}`));

test('no lobby só o host sabe o tema escolhido', async () => {
  const { bots: three, host } = await room(['Lob1', 'Lob2', 'Lob3'], { categories: ['animais'] });
  await host.waitFor((b) => b.state.settings.categories?.[0] === 'animais', { label: 'tema salvo' });
  assert.equal(host.state.words.total, wordBank.categories.get('animais').words.length);
  for (const guest of three.slice(1)) {
    assert.equal(guest.state.settings.categories, undefined, 'convidado não recebe a lista de temas');
    assert.equal(guest.state.words, null, 'nem a contagem de palavras (que entregaria o tema)');
    assert.deepEqual(leaksOf(guest, marksOf('animais')), []);
  }
});

test('na partida inteira ninguém recebe o tema, nem no resultado', async () => {
  for (const impostorMode of ['noWord', 'similar']) {
    const { bots: four, host } = await room(
      ['Seg1', 'Seg2', 'Seg3', 'Seg4'].map((n) => `${n}${impostorMode}`),
      { categories: ['comida'], impostorMode, impostorHint: 'letters' },
      ['pt-BR', 'en', 'pt-BR', 'en'],
    );
    await startAndReveal(four);
    const { impostor } = roles(four);
    await playClueRound(four);
    await finishDiscussion(four);
    await voteAndContinue(four, everyoneVotes(four, impostor), 'lastChance');
    await impostor.request('guess:submit', { text: 'chuteerrado' });
    await everyone(four, (b) => b.waitPhase('result'));
    const marks = marksOf('comida');
    for (const b of four) {
      const inGame = (r) => r.event !== 'room:state' || r.payload.phase !== 'lobby';
      assert.deepEqual(leaksOf(b, marks, inGame), [], `${b.nickname} recebeu o tema durante a partida`);
      if (b !== host) assert.deepEqual(leaksOf(b, marks), [], `${b.nickname} recebeu o tema`);
    }
  }
});

test('o impostor não recebe a palavra, o código dela nem o tema antes do resultado', async () => {
  const { bots: three, host, code } = await room(['Imp1', 'Imp2', 'Imp3'], { categories: ['paises'] }, ['en', 'pt-BR', 'en']);
  await startAndReveal(three);
  const { impostor } = roles(three);
  await playClueRound(three);
  await finishDiscussion(three);
  await voteAndContinue(three, everyoneVotes(three, impostor), 'lastChance');
  await impostor.waitPhase('lastChance');
  const { entry } = server.manager.rooms.get(code).game;
  const secrets = [entry.word, entry.code, ...Object.values(entry.tr).map((t) => t.word)].map((s) => `"${s}"`);
  assert.ok(secrets.length >= 3, 'palavra nos dois idiomas + código');
  assert.deepEqual(leaksOf(impostor, secrets), []);
  assert.deepEqual(impostor.card, { role: 'impostor', word: null, code: null, shape: null });
  assert.ok(host.state.game.category === undefined);
});

test('ajuda "nº de letras" mostra só o formato da palavra; sem ajuda, nada', async () => {
  const easy = await room(['Let1', 'Let2', 'Let3'], { impostorHint: 'letters', categories: ['lugares'] });
  const secret = await startAndReveal(easy.bots);
  const { impostor, innocents } = roles(easy.bots);
  const expected = mainWord(secret).split(/[\s-]+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '').length).filter(Boolean);
  assert.deepEqual(impostor.card, { role: 'impostor', word: null, code: null, shape: expected });
  assert.equal(innocents[0].card.shape, undefined);

  // com palavra parecida a ajuda não se aplica (o formato seria o da palavra secreta)
  const similar = await room(['LetS1', 'LetS2', 'LetS3'], { impostorHint: 'letters', impostorMode: 'similar' });
  await startAndReveal(similar.bots);
  assert.equal(roles(similar.bots).impostor.card.shape, null);
});

test('as antigas ajudas que mostravam a categoria não existem mais', async () => {
  const { host } = await room(['Ant1', 'Ant2', 'Ant3'], { impostorHint: 'none' });
  for (const impostorHint of ['normal', 'hard', 'easy']) {
    assert.equal((await host.request('settings:update', { impostorHint })).ok, false, impostorHint);
  }
});

test('a coroa passa para o impostor no meio da rodada: ele não descobre o tema', async () => {
  const { bots: four, host } = await room(['Cor1', 'Cor2', 'Cor3', 'Cor4'], { categories: ['bebidas'] });
  await dealCards(four);
  const { impostor } = roles(four);
  if (impostor === host) {
    // o host já conhecia o tema (foi ele quem escolheu), mas a partida não repete essa informação
    assert.equal(host.state.settings.categories, undefined);
    return;
  }
  assert.equal((await host.request('host:transfer', { targetId: impostor.id })).ok, true);
  await impostor.waitFor((b) => b.state.you.isHost, { label: 'impostor virou host' });
  assert.equal(impostor.state.settings.categories, undefined);
  assert.deepEqual(leaksOf(impostor, marksOf('bebidas')), []);
  // de volta ao lobby, aí sim ele escolhe os temas da próxima
  await hostDoes([impostor], 'game:end', { phase: 'lobby' });
  assert.deepEqual(impostor.state.settings.categories, ['bebidas']);
});

test('avisos (toasts) nunca citam o tema', async () => {
  const { bots: three, host } = await room(['Avi1', 'Avi2', 'Avi3'], { categories: ['futebol'] });
  await startAndReveal(three);
  await hostDoes(three, 'game:end', { phase: 'lobby' });
  const guest = three.find((b) => b !== host);
  await guest.waitPhase('lobby');
  assert.ok(guest.notices.length > 0);
  assert.deepEqual(leaksOf(guest, marksOf('futebol')), []);
});
