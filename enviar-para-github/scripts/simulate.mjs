#!/usr/bin/env node
// Simulação multiplayer narrada: 6 jogadores robôs (3 em português, 3 em inglês)
// jogam 4 jogos completos contra um servidor real (em memória).
//
//   npm run simulate
//
// Cobre: os dois modos (pistas digitadas e "Estamos em chamada"), os dois idiomas
// na mesma sala, votação pulada, empate, várias rodadas, host encerrando o jogo,
// última chance digitada, os 4 finais possíveis, reconexão no meio do jogo e troca
// de host. E confere que nada avança sem o host e que ninguém recebe o tema.

import assert from 'node:assert/strict';
import {
  SKIP, closeVoting, continueAfterVotes, createRoomWith, dealCards, everyone, everyoneVotes, finishDiscussion,
  hostDoes, hostOf, patiently, playClueRound, playLap, roles, sleep, startServer, vote,
} from '../server/test/helpers.js';
import { mainWord } from '../server/src/text.js';
import { wordBank } from '../server/src/wordBank.js';

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  magenta: (s) => `\x1b[35m${s}\x1b[0m`,
};
const log = (...a) => console.log(...a);
const step = (title) => log(`\n${c.magenta('━━')} ${c.bold(title)}`);
let checks = 0;
const check = (label, fn) => {
  fn();
  checks += 1;
  log(`   ${c.green('✔')} ${label}`);
};

const NAMES = ['João', 'Emma', 'Pedro', 'Lucas', 'Olivia', 'Sarah'];
const LANGS = ['pt-BR', 'en', 'pt-BR', 'pt-BR', 'en', 'en'];
const AVATARS = ['🦊', '🐼', '🐸', '🐙', '🦁', '🤖'];
const flag = (lang) => (lang === 'en' ? '🇺🇸' : '🇧🇷');

/** Quanto tempo o jogo fica "abandonado" nas esperas (ele tem que continuar parado). */
const IDLE_MS = 500;

// Preenchidos em main()
let server;
let bots = [];
let code;

const nick = (id) => bots.find((b) => b.id === id)?.nickname ?? '?';
/** O jogo de verdade, direto da memória do servidor (os jogadores não têm acesso a isto). */
const truth = () => server.manager.rooms.get(code).game;
const wordFor = (entry, bot) => wordBank.textFor(entry, bot.lang).word;

/** Todo mundo já fez a sua parte: o jogo tem que ficar parado esperando o host. */
async function staysPut(what) {
  const { phase } = hostOf(bots).state;
  const { round, turnIndex, pass } = hostOf(bots).state.game;
  await sleep(IDLE_MS);
  check(`${what}: o jogo espera o host`, () => {
    for (const b of bots) {
      assert.equal(b.state.phase, phase);
      assert.deepEqual([b.state.game.round, b.state.game.turnIndex, b.state.game.pass], [round, turnIndex, pass]);
    }
  });
}

/** Um convidado tenta fazer o que é do host: o servidor recusa. */
async function guestCannot(...events) {
  const guest = bots.find((b) => b.socket.connected && !b.state.you.isHost);
  const { phase } = guest.state;
  const codes = [];
  for (const event of events) codes.push((await patiently(guest, event)).code);
  check(`${guest.nickname} (convidado) tentou ${events.join(', ')}: recusado`, () => {
    assert.deepEqual(codes, events.map(() => 'NOT_HOST'));
    assert.equal(guest.state.phase, phase);
  });
}

async function deal(title, start) {
  step(title);
  const from = new Map(bots.map((b) => [b, b.received.length]));
  await hostDoes(bots, start, { phase: 'reveal' });
  await dealCards(bots);
  const { impostor, innocents } = roles(bots);
  const { entry, category, mode } = truth();
  const cat = wordBank.categories.get(category);
  log(`   Palavra secreta: ${flag('pt-BR')} ${c.cyan(entry.word)} · ${flag('en')} ${c.cyan(entry.tr.en.word)} ${c.dim(`(tema, que só o servidor sabe: ${cat.emoji} ${cat.labels['pt-BR']})`)}`);
  log(`   Impostor: ${c.red(impostor.nickname)} ${c.dim(impostor.card.word ? `(recebeu a palavra parecida: ${impostor.card.word})` : '(não recebeu palavra)')}`);
  check('cada inocente recebeu a palavra no próprio idioma; o impostor, não', () => {
    innocents.forEach((b) => assert.equal(b.card.word, wordFor(entry, b)));
    assert.equal(innocents.length, bots.length - 1);
    assert.equal(impostor.card.word, mode === 'similar' ? wordBank.textFor(entry, impostor.lang).similar : null);
  });
  for (const b of bots) await patiently(b, 'card:seen');
  await hostOf(bots).waitFor((b) => b.state.game.seenIds.length === bots.length, { label: 'todos viram' });
  return { impostor, innocents, entry, category, from };
}

/**
 * Procura, em TUDO que cada celular recebeu neste jogo, o que ele não podia saber:
 * o tema (ninguém, em momento nenhum) e a palavra secreta (o impostor, até o resultado).
 */
function checkSecrets({ impostor, entry, category, from }) {
  const cat = wordBank.categories.get(category);
  const theme = [`"${category}"`, cat.emoji, ...Object.values(cat.labels).map((l) => `"${l}"`)];
  const words = [entry.word, ...Object.values(entry.tr).map((t) => t.word)];
  const secret = [entry.code, ...words, ...words.map(mainWord)].map((s) => `"${s}"`);
  let packets = 0;
  check('o tema não chegou a nenhum celular, nem a palavra ao impostor', () => {
    for (const b of bots) {
      for (const { event, payload } of b.received.slice(from.get(b))) {
        if (event === 'server:meta') continue; // catálogo de temas, igual para todo mundo
        packets += 1;
        const text = JSON.stringify(payload ?? '');
        for (const mark of theme) assert.ok(!text.includes(mark), `${b.nickname} recebeu o tema em ${event}`);
        if (b !== impostor || payload?.phase === 'result') continue;
        for (const mark of secret) assert.ok(!text.includes(mark), `o impostor recebeu a palavra em ${event}`);
      }
    }
  });
  log(c.dim(`     (${packets} pacotes conferidos)`));
}

function tellClues() {
  const { game } = hostOf(bots).state;
  const mine = game.clues.filter((x) => x.round === game.round);
  log(`   ${game.playMode === 'call' ? '🎙️  Falaram' : '✍️  Pistas'}: ${mine.map((x) => {
    if (x.skipped) return c.yellow(`${nick(x.playerId)} (host passou a vez)`);
    return x.text ? `${nick(x.playerId)} "${x.text}"` : nick(x.playerId);
  }).join(' · ')}`);
}

function tellVotes(record) {
  const tally = [
    ...Object.entries(record.tallies).filter(([, n]) => n > 0).map(([id, n]) => `${nick(id)} ${n}`),
    ...(record.skipCount ? [`pular ${record.skipCount}`] : []),
  ].join(', ');
  const verdict = {
    tie: c.yellow('empate, ninguém sai'),
    skipped: c.yellow('a maioria pulou, ninguém sai'),
    hostSkipped: c.yellow('o host pulou a votação'),
  }[record.verdict] ?? `sai ${nick(record.eliminatedId)}`;
  log(`   🗳️  Votação da rodada ${record.round}: ${tally ? `${tally} → ` : ''}${verdict}`);
}

function tellResult() {
  const { result } = hostOf(bots).state.game;
  log(`   ${{
    caught: c.green('🟢 O GRUPO VENCEU!'),
    stolen: c.red('🎉 O IMPOSTOR ROUBOU A VITÓRIA!'),
    escaped: c.red('🔴 O IMPOSTOR ESCAPOU!'),
    ended: c.yellow('🏁 O HOST ENCERROU O JOGO'),
  }[result.outcome]}`);
  const points = Object.entries(result.pointsDelta).filter(([, n]) => n > 0).map(([id, n]) => `${nick(id)} +${n}`);
  log(`   Pontos: ${points.join(', ') || 'ninguém pontuou'}`);
  return result;
}

const toResult = async () => {
  await everyone(bots, (b) => b.waitPhase('result'));
  return tellResult();
};

/** O host escolhe "outra rodada" na tela de fim de rodada. */
async function anotherRound() {
  const { round } = hostOf(bots).state.game;
  await hostDoes(bots, 'round:next');
  await everyone(bots, (b) => b.waitFor((x) => x.state.phase === 'clues' && x.state.game.round === round + 1, { label: 'outra rodada' }));
  log(`   ${c.yellow('🔁')} O host começou a rodada ${round + 1} ${c.dim('(mesma palavra, pistas novas)')}`);
}

const cleanName = (b) => b.nickname.normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase();
const clueFor = (b, round) => `${b.lang === 'en' ? 'clue' : 'pista'}${round}${cleanName(b)}`;

async function main() {
  const started = Date.now();
  server = await startServer();
  log(c.bold('\n🎭 Simulação "Quem é o Impostor?" — 6 jogadores, 2 idiomas, 4 jogos'));
  log(c.dim(`   servidor de teste em ${server.url}`));
  const results = [];
  try {
    // ───────────────────────── lobby ─────────────────────────
    step('Lobby');
    const room = await createRoomWith(server.url, 6, { names: NAMES, langs: LANGS });
    bots = room.bots;
    code = room.code;
    const firstHost = room.host;
    for (const [i, b] of bots.entries()) await b.request('player:avatar', { avatar: AVATARS[i] });
    await firstHost.waitFor((b) => b.state.players.every((p, i) => p.avatar === AVATARS[i]));
    log(`   Sala ${c.cyan(code)} criada por ${firstHost.nickname}: ${bots.map((b, i) => `${AVATARS[i]} ${b.nickname} ${flag(b.lang)}`).join(', ')}`);
    check('6 jogadores, cada um no seu idioma', () => {
      assert.equal(firstHost.state.hostId, firstHost.id);
      assert.deepEqual(bots.map((b) => b.state.you.lang), LANGS);
    });
    await hostDoes(bots, 'settings:update', { payload: { categories: ['comida'], impostorMode: 'similar', playMode: 'text' } });
    await everyone(bots, (b) => b.waitFor((x) => x.state.settings.impostorMode === 'similar', { label: 'configurações' }));
    check('só o host vê o tema escolhido no lobby', () => {
      assert.deepEqual(firstHost.state.settings.categories, ['comida']);
      for (const guest of bots.slice(1)) {
        assert.equal(guest.state.settings.categories, undefined);
        assert.equal(guest.state.words, null);
      }
    });

    // ───────────────── jogo 1: o grupo encontra o impostor ─────────────────
    const g1 = await deal('Jogo 1 — pistas digitadas, palavra parecida: o grupo encontra o impostor', 'game:start');
    await staysPut('todos viram a carta');
    await guestCannot('reveal:startClues', 'game:end');
    await hostDoes(bots, 'reveal:startClues');
    await everyone(bots, (b) => b.waitPhase('clues'));

    const dropped = g1.innocents.find((b) => b !== firstHost);
    const card = { ...dropped.card };
    log(`   ${c.yellow('⚡')} ${dropped.nickname} fechou o navegador no meio das pistas…`);
    await dropped.reconnect();
    await dropped.resume(code);
    await dropped.waitFor((b) => b.state.phase === 'clues' && b.card);
    check(`${dropped.nickname} voltou com o mesmo papel, palavra e idioma`, () => assert.deepEqual(dropped.card, card));

    const first = bots.find((b) => b.id === firstHost.state.game.currentTurnId);
    const cheat = mainWord(first.card.word).replace(/\s+/g, '').toUpperCase();
    const refused = await first.request('clue:submit', { text: cheat });
    check(`pista "${cheat}" recusada (é a palavra da carta de ${first.nickname})`, () => assert.equal(refused.ok, false));
    await staysPut(`${first.nickname} demorou para responder`);
    await playLap(bots, { clueFor });
    await staysPut('todos deram a pista');
    await hostDoes(bots, 'clues:startDiscussion', { phase: 'discussion' });
    tellClues();
    await everyone(bots, (b) => b.waitPhase('discussion'));
    await bots[2].request('chat:send', { text: 'Achei uma pista meio estranha…' });
    await bots[4].request('chat:send', { text: 'Same here, that clue was weird' });
    await everyone(bots, (b) => b.waitFor((x) => x.chat.length === 2, { label: 'chat' }));
    bots[0].chat.forEach((m) => log(`   💬 ${nick(m.playerId)}: "${m.text}"`));
    for (const b of bots) await patiently(b, 'discussion:ready');
    await firstHost.waitFor((b) => b.state.game.readyIds.length === 6, { label: 'todos prontos' });
    await staysPut('todos marcaram "pronto"');
    await guestCannot('discussion:startVoting', 'voting:skip');
    await hostDoes(bots, 'discussion:startVoting', { phase: 'voting' });
    await vote(bots, everyoneVotes(bots, g1.impostor));
    await staysPut('todos votaram');
    await guestCannot('voting:close');
    tellVotes(await closeVoting(bots));
    await staysPut('os votos apareceram');
    await continueAfterVotes(bots, 'lastChance');
    await g1.impostor.waitPhase('lastChance');
    await staysPut(`última chance: ${g1.impostor.nickname} está pensando`);
    log(`   🚨 ${g1.impostor.nickname} chuta "chutei-errado"`);
    await patiently(g1.impostor, 'guess:submit', { text: 'chutei-errado' });
    const r1 = await toResult();
    check('+2 para cada inocente, 0 para o impostor', () => {
      assert.equal(r1.outcome, 'caught');
      g1.innocents.forEach((b) => assert.equal(r1.pointsDelta[b.id], 2));
      assert.equal(r1.pointsDelta[g1.impostor.id], 0);
    });
    checkSecrets(g1);
    await staysPut('resultado na tela');
    results.push(r1);

    // ───────────────── jogo 2: quatro rodadas ─────────────────
    await hostDoes(bots, 'settings:update', { payload: { categories: ['animais', 'objetos', 'lugares'], impostorMode: 'noWord' } });
    const g2 = await deal('Jogo 2 — quatro rodadas: empate, votação pulada, todos pulam e o impostor rouba', 'game:playAgain');
    await hostDoes(bots, 'reveal:startClues', { phase: 'clues' });
    await playClueRound(bots, { clueFor });
    tellClues();
    await finishDiscussion(bots);
    const [a, b2] = g2.innocents;
    const rest = bots.filter((x) => x !== a && x !== b2);
    await vote(bots, {
      [a.nickname]: b2.nickname,
      [b2.nickname]: a.nickname,
      [rest[0].nickname]: a.nickname,
      [rest[1].nickname]: a.nickname,
      [rest[2].nickname]: b2.nickname,
      [rest[3].nickname]: b2.nickname,
    });
    tellVotes(await closeVoting(bots));
    await continueAfterVotes(bots, 'roundEnd');
    await staysPut('fim da rodada 1');
    await guestCannot('round:next', 'round:endGame');
    await anotherRound();

    await playClueRound(bots, { clueFor });
    tellClues();
    await finishDiscussion(bots);
    await vote(bots.slice(0, 2), Object.fromEntries(bots.slice(0, 2).map((b) => [b.nickname, SKIP])));
    await hostDoes(bots, 'voting:skip', { phase: 'roundEnd' });
    tellVotes(hostOf(bots).state.game.voteHistory.at(-1));
    check('votos já dados foram descartados sem aparecer', () => {
      const last = hostOf(bots).state.game.voteHistory.at(-1);
      assert.deepEqual([last.votes, last.skips, last.skipCount], [[], [], 0]);
    });
    await anotherRound();

    await playClueRound(bots, { clueFor });
    tellClues();
    const sleepy = bots.find((b) => !b.state.you.isHost && b !== g2.impostor);
    log(`   ${c.yellow('⚡')} ${sleepy.nickname} perdeu a conexão na discussão…`);
    await sleepy.reconnect();
    await sleepy.resume(code);
    await sleepy.waitFor((b) => b.state?.phase === 'discussion');
    check(`${sleepy.nickname} voltou direto para a discussão`, () => assert.equal(sleepy.state.game.round, 3));
    await finishDiscussion(bots);
    await vote(bots, Object.fromEntries(bots.map((b) => [b.nickname, SKIP])));
    tellVotes(await closeVoting(bots));
    await continueAfterVotes(bots, 'roundEnd');
    await anotherRound();

    await playClueRound(bots, { clueFor });
    tellClues();
    await finishDiscussion(bots);
    await vote(bots, everyoneVotes(bots, g2.impostor));
    tellVotes(await closeVoting(bots));
    await continueAfterVotes(bots, 'lastChance');
    await g2.impostor.waitPhase('lastChance');
    // Palpite no idioma do OUTRO grupo: também vale.
    const guess = mainWord(wordBank.textFor(g2.entry, g2.impostor.lang === 'en' ? 'pt-BR' : 'en').word);
    log(`   🚨 ${g2.impostor.nickname} ${flag(g2.impostor.lang)} chuta "${guess}"`);
    await patiently(g2.impostor, 'guess:submit', { text: guess });
    const r2 = await toResult();
    check('4 rodadas: empate, votação pulada pelo host, todos pularam, impostor pego', () => {
      assert.deepEqual(hostOf(bots).state.game.voteHistory.map((v) => v.verdict), ['tie', 'hostSkipped', 'skipped', 'eliminated']);
    });
    check('palpite certo (no outro idioma): +2 para o impostor, 0 para o grupo', () => {
      assert.equal(r2.outcome, 'stolen');
      assert.equal(r2.pointsDelta[g2.impostor.id], 2);
      g2.innocents.forEach((b) => assert.equal(r2.pointsDelta[b.id], 0));
    });
    checkSecrets(g2);
    results.push(r2);

    // ───────────────── troca de host ─────────────────
    step('O host cai, demora, e volta');
    firstHost.disconnect();
    await bots[1].waitFor((b) => b.state.hostId !== firstHost.id, { label: 'novo host' });
    const interim = bots.find((b) => b.id === bots[1].state.hostId);
    log(`   👑 ${interim.nickname} segurou a coroa enquanto ${firstHost.nickname} estava fora`);
    await firstHost.reconnect();
    await firstHost.resume(code);
    await firstHost.waitFor((b) => b.state?.you?.isHost, { label: 'a coroa volta' });
    await interim.waitFor((b) => !b.state.you.isHost, { label: 'quem segurava devolve' });
    check(`${firstHost.nickname} voltou para a sala e recebeu a coroa de volta`, () => assert.equal(interim.state.hostId, firstHost.id));

    // ───────────────── jogo 3: em chamada, impostor escapa ─────────────────
    await hostDoes(bots, 'settings:update', { payload: { categories: ['filmes', 'geral'], playMode: 'call', clueRounds: 2 } });
    const g3 = await deal('Jogo 3 — "Estamos em chamada": ninguém digita nada, e o impostor escapa', 'game:playAgain');
    await hostDoes(bots, 'reveal:startClues');
    await everyone(bots, (b) => b.waitPhase('clues'));
    const speaker = bots.find((b) => b.id === firstHost.state.game.currentTurnId);
    const other = bots.find((b) => b !== speaker);
    const typed = await speaker.request('clue:submit', { text: 'digitando' });
    const jumped = await other.request('clue:spoken');
    check('pista digitada é recusada e ninguém aperta "Já falei" na vez dos outros', () => {
      assert.equal(typed.code, 'CLUE_SPOKEN_MODE');
      assert.equal(jumped.code, 'NOT_YOUR_TURN');
    });
    await staysPut(`${speaker.nickname} ainda está falando`);
    const forgot = bots.find((b) => b !== firstHost);
    await playLap(bots, { skip: new Set([forgot.nickname]) });
    tellClues();
    await staysPut('1ª volta completa');
    await hostDoes(bots, 'clues:anotherLap');
    await firstHost.waitFor((b) => b.state.game.passInRound === 2, { label: '2ª volta' });
    await playLap(bots);
    await hostDoes(bots, 'clues:startDiscussion', { phase: 'discussion' });
    check('2 voltas, 12 vezes, 1 passada pelo host e nenhuma palavra digitada', () => {
      const { clues } = firstHost.state.game;
      assert.equal(clues.length, 12);
      assert.equal(clues.filter((x) => x.skipped).length, 1);
      assert.ok(clues.every((x) => x.text === null));
    });
    const chat = await bots[3].request('chat:send', { text: 'oi' });
    check('a conversa é na chamada: chat do app desligado', () => assert.equal(chat.code, 'CHAT_OFF'));
    await finishDiscussion(bots);
    await vote(bots, everyoneVotes(bots, g3.innocents[0]));
    tellVotes(await closeVoting(bots));
    await continueAfterVotes(bots, 'result');
    const r3 = await toResult();
    check('+3 para o impostor que escapou', () => {
      assert.equal(r3.outcome, 'escaped');
      assert.equal(r3.pointsDelta[g3.impostor.id], 3);
      g3.innocents.forEach((b) => assert.equal(r3.pointsDelta[b.id], 0));
    });
    checkSecrets(g3);
    results.push(r3);

    // ───────────────── jogo 4: em chamada, sem votação ─────────────────
    await hostDoes(bots, 'settings:update', { payload: { categories: wordBank.keys(), clueRounds: 1 } });
    const g4 = await deal('Jogo 4 — em chamada, sem votar: o host pula a votação e encerra o jogo', 'game:playAgain');
    await hostDoes(bots, 'reveal:startClues', { phase: 'clues' });
    for (const round of [1, 2]) {
      await playClueRound(bots);
      tellClues();
      await hostDoes(bots, 'voting:skip', { phase: 'roundEnd' }); // direto da discussão
      tellVotes(firstHost.state.game.voteHistory.at(-1));
      await staysPut(`fim da rodada ${round}`);
      if (round === 1) await anotherRound();
    }
    await hostDoes(bots, 'round:endGame', { phase: 'result' });
    const r4 = await toResult();
    check('ninguém pontua, e a palavra e o impostor são revelados para todos', () => {
      assert.equal(r4.outcome, 'ended');
      assert.equal(r4.winner, null);
      assert.ok(Object.values(r4.pointsDelta).every((n) => n === 0));
      for (const b of bots) {
        assert.equal(b.state.game.result.word, wordFor(g4.entry, b));
        assert.deepEqual(b.state.game.result.impostorIds, [g4.impostor.id]);
      }
    });
    checkSecrets(g4);
    results.push(r4);

    // ───────────────── placar ─────────────────
    step('Placar final');
    await hostDoes(bots, 'game:toLobby', { phase: 'lobby' });
    await everyone(bots, (b) => b.waitPhase('lobby'));
    const ranked = [...firstHost.state.players].sort((x, y) => y.score - x.score);
    ranked.forEach((p, i) => {
      const s = p.stats;
      log(`   ${['🥇', '🥈', '🥉'][i] || '  '} ${p.avatar} ${p.nickname.padEnd(8)} ${String(p.score).padStart(2)} pts  ${c.dim(`vitórias ${s.wins} · jogos ${s.rounds} · impostor ${s.timesImpostor}x · descobriu ${s.impostorsFound}`)}`);
    });
    check('de volta ao lobby, com o placar = soma dos 4 jogos', () => {
      for (const p of firstHost.state.players) {
        assert.equal(p.score, results.reduce((sum, r) => sum + (r.pointsDelta[p.id] || 0), 0));
        assert.equal(p.stats.rounds, 4);
      }
    });
    log(`\n${c.green(c.bold(`✅ Simulação concluída: ${checks} verificações OK em ${((Date.now() - started) / 1000).toFixed(1)}s`))}\n`);
  } finally {
    bots.forEach((b) => b.close());
    await server.close();
  }
}

main().catch((err) => {
  console.error(`\n${c.red(c.bold('❌ Simulação falhou:'))}`, err);
  process.exit(1);
});
