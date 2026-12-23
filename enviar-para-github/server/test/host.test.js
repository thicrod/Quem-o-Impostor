// O host controla o ritmo: nenhuma fase começa ou termina sozinha, nem por tempo
// nem porque "todo mundo já fez a sua parte".

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Bot, SKIP, closeVoting, continueAfterVotes, createRoomWith, dealCards, everyone, everyoneVotes, finishDiscussion,
  hostDoes, patiently, playClueRound, playLap, roles, sleep, startAndReveal, startServer, vote, voteAndContinue,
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

async function room(n, names, settings) {
  const r = await createRoomWith(server.url, n, { names });
  bots.push(...r.bots);
  if (settings) {
    const res = await r.host.request('settings:update', settings);
    assert.equal(res.ok, true, res.code);
  }
  return r;
}

const everyoneSkips = (list) => Object.fromEntries(list.map((b) => [b.nickname, SKIP]));

/** Confere que a sala continua exatamente nessa fase mesmo depois de um tempo parada. */
async function staysIn(host, phase, why) {
  await sleep(120);
  assert.equal(host.state.phase, phase, why);
}

describe('nada avança sozinho', () => {
  test('cada fase espera o host, mesmo com todo mundo pronto', async () => {
    const { bots: three, host } = await room(3, ['Ritmo1', 'Ritmo2', 'Ritmo3']);
    await dealCards(three);

    for (const b of three) await b.request('card:seen');
    await host.waitFor((b) => b.state.game.seenIds.length === 3, { label: 'todos viram a carta' });
    await staysIn(host, 'reveal', 'todos viram a carta, mas quem começa as pistas é o host');
    await hostDoes(three, 'reveal:startClues', { phase: 'clues' });

    await playLap(three);
    assert.equal(host.state.game.cluesDone, true);
    assert.equal(host.state.game.currentTurnId, null);
    await staysIn(host, 'clues', 'todos deram pista, mas quem abre a discussão é o host');
    await hostDoes(three, 'clues:startDiscussion', { phase: 'discussion' });

    for (const b of three) await b.request('discussion:ready');
    await host.waitFor((b) => b.state.game.readyIds.length === 3, { label: 'todos prontos' });
    await staysIn(host, 'discussion', '"pronto" é só um aviso para o host');
    await hostDoes(three, 'discussion:startVoting', { phase: 'voting' });

    const { impostor } = roles(three);
    await vote(three, everyoneVotes(three, impostor));
    await host.waitFor((b) => b.state.game.votedIds.length === 3, { label: 'todos votaram' });
    await staysIn(host, 'voting', 'todos votaram, mas quem revela os votos é o host');
    assert.equal(host.state.game.voteHistory.length, 0, 'nenhum voto revelado antes da hora');

    await closeVoting(three);
    await staysIn(host, 'voteReveal', 'os votos ficam na tela até o host continuar');
    await continueAfterVotes(three, 'lastChance');
    await staysIn(host, 'lastChance', 'o impostor pensa o tempo que quiser');
    await impostor.request('guess:submit', { text: 'palpiteerrado' });
    await host.waitPhase('result');
    await staysIn(host, 'result', 'outra rodada só começa quando o host quiser');
  });

  test('nenhum pacote fala em cronômetro', async () => {
    const { bots: three } = await room(3, ['Tempo1', 'Tempo2', 'Tempo3']);
    await startAndReveal(three);
    await playClueRound(three);
    await finishDiscussion(three);
    for (const b of three) {
      const states = b.received.filter((r) => r.event === 'room:state').map((r) => r.payload);
      assert.ok(states.length > 5);
      const dump = JSON.stringify([b.meta, states]);
      assert.ok(!/timer|remainingMs|durationMs|Seconds/.test(dump), 'sobrou alguma informação de tempo');
    }
  });

  test('configurações de tempo não existem mais', async () => {
    const { host } = await room(3, ['SemT1', 'SemT2', 'SemT3']);
    for (const patch of [{ clueSeconds: 30 }, { discussionSeconds: 90 }, { votingSeconds: 45 }]) {
      assert.equal((await host.request('settings:update', patch)).code, 'BAD_SETTING', JSON.stringify(patch));
    }
  });
});

describe('só o host avança', () => {
  // Todas as ações de host, com um payload válido.
  const HOST_EVENTS = [
    ['reveal:startClues'], ['clue:skipTurn', (g) => ({ playerId: g?.currentTurnId ?? 'abcdef123456' })],
    ['clues:anotherLap'], ['clues:startDiscussion'], ['discussion:startVoting'], ['voting:skip'], ['voting:close'],
    ['voteReveal:continue'], ['round:next'], ['round:endGame'], ['guess:skip'], ['guess:judge', () => ({ correct: true })],
    ['game:start'], ['game:playAgain'], ['game:toLobby'], ['game:end'],
  ];

  /** Em cada fase, um jogador comum tenta TODAS as ações do host. */
  async function guestTriesEverything(host, guest, phase) {
    assert.equal(host.state.phase, phase);
    const snapshot = JSON.stringify(host.state.game);
    for (const [event, payload] of HOST_EVENTS) {
      const res = await patiently(guest, event, payload?.(host.state.game));
      assert.equal(res.ok, false, `${event} em ${phase} deveria ser recusado`);
      assert.ok(['NOT_HOST', 'WRONG_PHASE'].includes(res.code), `${event} em ${phase}: ${res.code}`);
    }
    assert.equal(host.state.phase, phase);
    assert.equal(JSON.stringify(host.state.game), snapshot, `nada mudou em ${phase}`);
  }

  test('um jogador comum não consegue avançar, pular nem encerrar nenhuma fase', async () => {
    const { bots: four, host } = await room(4, ['Dono', 'Penetra', 'Outro3', 'Outro4']);
    const guest = four[1];
    await guestTriesEverything(host, guest, 'lobby');
    await dealCards(four);
    await guestTriesEverything(host, guest, 'reveal');
    await hostDoes(four, 'reveal:startClues', { phase: 'clues' });
    await guestTriesEverything(host, guest, 'clues');
    await playLap(four);
    await guestTriesEverything(host, guest, 'clues');
    await hostDoes(four, 'clues:startDiscussion', { phase: 'discussion' });
    await guestTriesEverything(host, guest, 'discussion');
    await hostDoes(four, 'discussion:startVoting', { phase: 'voting' });
    await guestTriesEverything(host, guest, 'voting');
    await vote(four, everyoneSkips(four));
    await closeVoting(four);
    await guestTriesEverything(host, guest, 'voteReveal');
    await continueAfterVotes(four, 'roundEnd');
    await guestTriesEverything(host, guest, 'roundEnd');
    await hostDoes(four, 'round:endGame', { phase: 'result' });
    await guestTriesEverything(host, guest, 'result');
  });

  test('toque duplo do host não pula duas fases', async () => {
    const { bots: three, host } = await room(3, ['Duplo1', 'Duplo2', 'Duplo3']);
    await dealCards(three);
    const twice = async (event) => {
      const [first, second] = await Promise.all([host.request(event), host.request(event)]);
      assert.equal(first.ok, true, `${event}: ${first.code}`);
      assert.equal(second.ok, false, `${event} repetido deveria ser recusado`);
    };
    await twice('reveal:startClues');
    await playLap(three);
    await twice('clues:anotherLap'); // a segunda volta mal começou: não dá para pedir a terceira
    await playLap(three);
    await twice('clues:startDiscussion');
    await twice('discussion:startVoting');
    await twice('voting:close');
    await twice('voteReveal:continue');
    await twice('round:next');
    await host.waitFor((b) => b.state.phase === 'clues' && b.state.game.round === 2, { label: 'rodada 2' });
    assert.equal(host.state.game.round, 2);
  });

  test('o host cai no meio da rodada: o próximo assume o controle e consegue avançar', async () => {
    const { bots: four, host } = await room(4, ['Caiu1', 'Herda2', 'Resto3', 'Resto4']);
    await startAndReveal(four);
    host.disconnect();
    const heir = four[1];
    await heir.waitFor((b) => b.state.you.isHost, { label: 'novo host', timeout: 4000 });
    assert.equal(heir.state.phase, 'clues', 'a rodada continua de onde estava');
    const rest = four.slice(1);
    await playLap(rest); // a vez de quem caiu é pulada pelo novo host
    assert.equal(heir.state.game.clues.find((c) => c.playerId === host.id).skipped, true);
    await hostDoes(rest, 'clues:startDiscussion', { phase: 'discussion' });
  });

  test('quem entrou no meio só assiste, mas se virar host conduz o jogo até o fim', async () => {
    const { bots: three, host, code } = await room(3, ['Passa1', 'Joga2', 'Joga3']);
    await dealCards(three);
    const late = new Bot(server.url, 'Chegou4');
    bots.push(late);
    await late.ready();
    assert.equal((await late.join(code)).ok, true);
    assert.equal((await host.request('host:transfer', { targetId: late.id })).ok, true);
    await late.waitFor((b) => b.state.you.isHost, { label: 'espectador virou host' });
    assert.equal(late.state.you.isParticipant, false);
    assert.equal(late.state.you.card, null, 'continua sem carta: não joga esta');

    const all = [...three, late]; // hostOf() acha o host entre todos
    await hostDoes(all, 'reveal:startClues', { phase: 'clues' });
    await playClueRound(all);
    await hostDoes(all, 'discussion:startVoting', { phase: 'voting' });
    assert.equal((await late.request('vote:skip')).code, 'SPECTATOR', 'espectador não vota');
    await vote(three, everyoneSkips(three));
    await closeVoting(all);
    await continueAfterVotes(all, 'roundEnd');
    await hostDoes(all, 'round:endGame', { phase: 'result' });
    assert.equal(late.state.game.result.outcome, 'escaped');
    assert.equal(late.state.game.result.pointsDelta[late.id], undefined, 'quem só assistiu não pontua');
  });
});

describe('a coroa de quem caiu', () => {
  /** O bot cai, espera alguém assumir e devolve quem assumiu. */
  async function dropUntilReplaced(bot, others) {
    bot.disconnect();
    await Promise.any(others.map((b) => b.waitFor((x) => x.state.you.isHost, { label: 'alguém assume a coroa' })));
    return others.find((b) => b.state.you.isHost);
  }
  async function comeBack(bot, code) {
    await bot.reconnect();
    const res = await bot.resume(code);
    assert.equal(res.ok, true, res.code);
    await bot.waitFor((b) => b.state?.you, { label: 'voltou para a sala' });
  }

  test('volta para o host quando ele volta (ex.: ficou um tempo no Discord)', async () => {
    const { bots: four, host, code } = await room(4, ['Dono1', 'Segura1', 'Outra1', 'Quarta1']);
    await startAndReveal(four);
    const interim = await dropUntilReplaced(host, four.slice(1));

    await comeBack(host, code);
    await host.waitFor((b) => b.state.you.isHost, { label: 'a coroa volta', timeout: 1500 });
    await interim.waitFor((b) => !b.state.you.isHost, { label: 'quem segurava devolve' });
    await hostDoes(four, 'clues:startDiscussion', { phase: 'discussion' });
    const refused = await interim.request('discussion:startVoting');
    assert.equal(refused.code, 'NOT_HOST');
  });

  test('continua sendo do host mesmo se quem segurava também cair', async () => {
    const { bots: four, host, code } = await room(4, ['Dono2', 'Segura2', 'Outra2', 'Quarta2']);
    const second = await dropUntilReplaced(host, four.slice(1));
    const third = await dropUntilReplaced(second, four.slice(1).filter((b) => b !== second));

    await comeBack(second, code);
    await sleep(80);
    assert.equal(second.state.you.isHost, false, 'quem só segurava a coroa não a recebe de volta');
    assert.equal(third.state.you.isHost, true);
    await comeBack(host, code);
    await host.waitFor((b) => b.state.you.isHost, { label: 'a coroa volta para o dono', timeout: 1500 });
  });

  test('passada de propósito, não volta sozinha', async () => {
    const { bots: three, host, code } = await room(3, ['Dono3', 'Nova3', 'Outra3']);
    const [, chosen] = three;
    assert.equal((await host.request('host:transfer', { targetId: chosen.id })).ok, true);
    host.disconnect();
    await chosen.waitFor((b) => b.state.players.some((p) => !p.connected), { label: 'antigo host caiu' });
    await comeBack(host, code);
    await sleep(80);
    assert.equal(host.state.you.isHost, false);
    assert.equal(chosen.state.you.isHost, true);
  });

  test('quem saiu da sala de vez perde a coroa para sempre', async () => {
    const { bots: three, host, code } = await room(3, ['Dono4', 'Nova4', 'Outra4']);
    const [, heir] = three;
    await host.request('room:leave');
    await heir.waitFor((b) => b.state.you.isHost, { label: 'herdeiro' });
    assert.equal((await host.join(code)).ok, true);
    await host.waitFor((b) => b.state?.players.length === 3, { label: 'entrou de novo' });
    await sleep(80);
    assert.equal(heir.state.you.isHost, true, 'voltar como jogador novo não devolve a coroa');
    // e agora ela é do herdeiro: se ele cair e voltar, recebe de volta
    await dropUntilReplaced(heir, [host, three[2]]);
    await comeBack(heir, code);
    await heir.waitFor((b) => b.state.you.isHost, { label: 'a coroa volta para o herdeiro', timeout: 1500 });
  });
});

describe('pistas', () => {
  test('quem caiu ou travou não é pulado sozinho: o host pula a vez', async () => {
    const { bots: three, host } = await room(3, ['Vez1', 'Vez2', 'Vez3']);
    await startAndReveal(three);
    const firstId = host.state.game.currentTurnId;
    const first = three.find((b) => b.id === firstId);
    const nextId = host.state.game.turnOrder[1];
    if (first !== host) {
      first.disconnect();
      await host.waitFor((b) => b.state.players.find((p) => p.id === firstId).connected === false, { label: 'caiu' });
    }
    await staysIn(host, 'clues');
    assert.equal(host.state.game.currentTurnId, firstId, 'a vez continua sendo dele');

    // o host mirou em outra pessoa (a vez acabou de mudar): recusa em vez de pular a pessoa errada
    assert.equal((await host.request('clue:skipTurn', { playerId: nextId })).code, 'TURN_CHANGED');
    assert.equal((await host.request('clue:skipTurn', { playerId: firstId })).ok, true);
    await host.waitFor((b) => b.state.game.currentTurnId === nextId, { label: 'próxima vez' });
    const [clue] = host.state.game.clues;
    assert.equal(clue.playerId, firstId);
    assert.equal(clue.skipped, true);
    // dois cliques rápidos no mesmo botão pulam uma pessoa só
    assert.equal((await host.request('clue:skipTurn', { playerId: firstId })).code, 'TURN_CHANGED');
  });

  test('o host pode encerrar as pistas antes de todo mundo falar', async () => {
    const { bots: three, host } = await room(3, ['Cedo1', 'Cedo2', 'Cedo3']);
    await startAndReveal(three);
    const first = three.find((b) => b.id === host.state.game.currentTurnId);
    await first.request('clue:submit', { text: 'primeira' });
    await host.waitFor((b) => b.state.game.clues.length === 1, { label: '1 pista' });
    await hostDoes(three, 'clues:startDiscussion', { phase: 'discussion' });
    assert.equal(host.state.game.clues.length, 1);
  });

  test('mais uma volta: só depois que todos falaram, e quantas o host quiser', async () => {
    const { bots: three, host } = await room(3, ['Lap1', 'Lap2', 'Lap3']);
    await startAndReveal(three);
    assert.equal((await host.request('clues:anotherLap')).code, 'CLUES_NOT_DONE');
    for (let lap = 1; lap <= 3; lap += 1) {
      assert.equal(host.state.game.passInRound, lap);
      await playLap(three);
      if (lap < 3) {
        await hostDoes(three, 'clues:anotherLap');
        await host.waitFor((b) => b.state.game.passInRound === lap + 1, { label: `volta ${lap + 1}` });
      }
    }
    assert.equal(host.state.game.clues.length, 9);
  });
});

describe('votação nas mãos do host', () => {
  test('o host revela os votos antes de todo mundo votar', async () => {
    const { bots: four, host } = await room(4, ['Meio1', 'Meio2', 'Meio3', 'Meio4']);
    await startAndReveal(four);
    await playClueRound(four);
    await finishDiscussion(four);
    const [a, b, c] = four;
    await vote([a, b], { [a.nickname]: c.nickname, [b.nickname]: c.nickname }, four);
    const record = await closeVoting(four);
    assert.equal(record.eliminatedId, c.id);
    assert.equal(record.tallies[c.id], 2);
    assert.equal((await four[3].request('vote:cast', { targetId: a.id })).code, 'WRONG_PHASE', 'votação encerrada');
    assert.equal(host.state.game.voteHistory.length, 1);
  });

  test('pular a votação direto da discussão leva ao fim da rodada', async () => {
    const { bots: three, host } = await room(3, ['PulaD1', 'PulaD2', 'PulaD3']);
    await startAndReveal(three);
    await playClueRound(three);
    await hostDoes(three, 'voting:skip', { phase: 'roundEnd' });
    await everyone(three, (b) => b.waitPhase('roundEnd'));
    const record = host.state.game.voteHistory.at(-1);
    assert.equal(record.verdict, 'hostSkipped');
    assert.equal(record.eliminatedId, null);
    assert.deepEqual(record.votes, []);
    assert.equal((await three[1].request('vote:cast', { targetId: host.id })).code, 'WRONG_PHASE');
  });

  test('pular no meio da votação descarta os votos já dados', async () => {
    const { bots: three, host } = await room(3, ['PulaM1', 'PulaM2', 'PulaM3']);
    await startAndReveal(three);
    await playClueRound(three);
    await finishDiscussion(three);
    const [a, b, c] = three;
    await vote([a, b], { [a.nickname]: c.nickname, [b.nickname]: c.nickname }, three);
    await hostDoes(three, 'voting:skip', { phase: 'roundEnd' });
    const record = host.state.game.voteHistory.at(-1);
    assert.equal(record.verdict, 'hostSkipped');
    assert.equal(record.eliminatedId, null, 'ninguém sai');
    assert.deepEqual(record.votes, [], 'os votos não são revelados');
    assert.equal(record.skipCount, 0);
    assert.ok(!JSON.stringify(host.state.game.voteHistory).includes(c.id), 'nem dá para ver quem estava recebendo votos');
    // e só vale na discussão ou na votação
    assert.equal((await host.request('voting:skip')).code, 'WRONG_PHASE');
  });
});

describe('fim da rodada: outra rodada ou encerrar o jogo', () => {
  test('outra rodada: mesma palavra e mesmo impostor, pistas novas, quantas vezes o host quiser', async () => {
    const { bots: four, host } = await room(4, ['Mais1', 'Mais2', 'Mais3', 'Mais4']);
    const secret = await startAndReveal(four);
    const { impostor } = roles(four);
    // rodada 1: pulam; rodada 2: o host pula a votação; rodada 3: empate
    await playClueRound(four);
    await finishDiscussion(four);
    await voteAndContinue(four, everyoneSkips(four), 'roundEnd');
    await staysIn(host, 'roundEnd', 'a decisão é do host');
    await hostDoes(four, 'round:next', { phase: 'clues' });
    assert.equal(host.state.game.round, 2);

    await playClueRound(four);
    await hostDoes(four, 'voting:skip', { phase: 'roundEnd' });
    await hostDoes(four, 'round:next', { phase: 'clues' });
    assert.equal(host.state.game.round, 3);

    await playClueRound(four);
    await finishDiscussion(four);
    const [a, b, c, d] = four;
    await voteAndContinue(four, {
      [a.nickname]: b.nickname, [b.nickname]: a.nickname, [c.nickname]: a.nickname, [d.nickname]: b.nickname,
    }, 'roundEnd');
    assert.deepEqual([...host.state.game.tiedIds].sort(), [a.id, b.id].sort());

    await everyone(four, (x) => x.waitPhase('roundEnd'));
    assert.equal(roles(four).impostor, impostor, 'o impostor é o mesmo');
    assert.equal(roles(four).innocents[0].card.word, secret, 'a palavra é a mesma');
    assert.equal(host.state.game.clues.length, 12, '3 rodadas de pistas');
    assert.deepEqual(host.state.game.voteHistory.map((v) => v.verdict), ['skipped', 'hostSkipped', 'tie']);
  });

  test('encerrar depois de uma votação: o impostor escapou (+3) e tudo é revelado', async () => {
    const { bots: three, host } = await room(3, ['FimV1', 'FimV2', 'FimV3']);
    const secret = await startAndReveal(three);
    const { impostor, innocents } = roles(three);
    await playClueRound(three);
    await finishDiscussion(three);
    await voteAndContinue(three, everyoneSkips(three), 'roundEnd');
    assert.equal(host.state.game.survivedVote, true, 'a tela avisa que encerrar dá pontos ao impostor');
    assert.equal(host.state.game.result, null, 'nada revelado antes de encerrar');
    await hostDoes(three, 'round:endGame', { phase: 'result' });
    const { result } = host.state.game;
    assert.equal(result.outcome, 'escaped');
    assert.equal(result.reason, 'hostEnded');
    assert.equal(result.eliminatedId, null);
    assert.deepEqual(result.impostorIds, [impostor.id]);
    assert.equal(result.word, secret);
    assert.equal(result.pointsDelta[impostor.id], 3);
    for (const b of innocents) assert.equal(result.pointsDelta[b.id], 0);
    const stats = host.state.players.find((p) => p.id === impostor.id).stats;
    assert.equal(stats.escapes, 1);
    assert.equal(stats.wins, 1);
  });

  test('encerrar sem nenhuma votação: revela tudo, mas ninguém pontua', async () => {
    const { bots: three, host } = await room(3, ['FimS1', 'FimS2', 'FimS3']);
    const secret = await startAndReveal(three);
    const { impostor } = roles(three);
    await playClueRound(three);
    await hostDoes(three, 'voting:skip', { phase: 'roundEnd' });
    assert.equal(host.state.game.survivedVote, false);
    await hostDoes(three, 'round:endGame', { phase: 'result' });
    const { result } = host.state.game;
    assert.equal(result.outcome, 'ended');
    assert.equal(result.winner, null);
    assert.equal(result.word, secret);
    assert.deepEqual(result.impostorIds, [impostor.id]);
    assert.ok(Object.values(result.pointsDelta).every((n) => n === 0));
    assert.ok(host.state.players.every((p) => p.score === 0 && p.stats.wins === 0 && p.stats.rounds === 1));
  });

  test('uma votação encerrada sem nenhum voto não conta como "sobreviveu"', async () => {
    const { bots: three, host } = await room(3, ['Zero1', 'Zero2', 'Zero3']);
    await startAndReveal(three);
    await playClueRound(three);
    await finishDiscussion(three);
    const record = await closeVoting(three);
    assert.equal(record.verdict, 'noVotes');
    await continueAfterVotes(three, 'roundEnd');
    assert.equal(host.state.game.survivedVote, false);
  });

  test('depois do resultado: outra partida (palavra nova) ou encerrar o jogo (lobby)', async () => {
    const { bots: three, host } = await room(3, ['Dps1', 'Dps2', 'Dps3']);
    const secrets = [];
    for (let i = 0; i < 3; i += 1) {
      secrets.push(await startAndReveal(three));
      const { impostor } = roles(three);
      await playClueRound(three);
      await finishDiscussion(three);
      await voteAndContinue(three, everyoneVotes(three, impostor), 'lastChance');
      await hostDoes(three, 'guess:skip', { phase: 'result' });
      await everyone(three, (b) => b.waitPhase('result'));
      await staysIn(host, 'result');
    }
    assert.equal(new Set(secrets).size, 3, 'uma palavra diferente por partida');
    assert.equal(host.state.game.number, 3);
    await hostDoes(three, 'game:toLobby', { phase: 'lobby' });
    await everyone(three, (b) => b.waitPhase('lobby'));
    assert.equal(host.state.players.reduce((n, p) => n + p.score, 0), 12, 'o placar continua (+2 por inocente, 3 partidas)');
  });
});

describe('última chance', () => {
  test('o host encerra se o impostor não quiser (ou não puder) palpitar', async () => {
    const { bots: three, host } = await room(3, ['SemP1', 'SemP2', 'SemP3']);
    await startAndReveal(three);
    const { impostor } = roles(three);
    await playClueRound(three);
    await finishDiscussion(three);
    await voteAndContinue(three, everyoneVotes(three, impostor), 'lastChance');
    await hostDoes(three, 'guess:skip', { phase: 'result' });
    const { result } = host.state.game;
    assert.equal(result.outcome, 'caught');
    assert.equal(result.guess, null);
    assert.equal(result.guessCorrect, false);
  });
});
