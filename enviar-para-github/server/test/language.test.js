// Cada jogador escolhe o seu idioma sem mexer no dos outros. O servidor manda
// códigos (nunca frases prontas) e a palavra secreta no idioma de quem recebe.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  Bot, createRoomWith, dealCards, everyone, everyoneVotes, finishDiscussion, hostDoes, playClueRound, roles,
  startAndReveal, startServer, voteAndContinue,
} from './helpers.js';
import { compact, isCorrectGuess, isVariationOf, mainWord } from '../src/text.js';
import { BASE_LANG, WordBank, parseTranslations, parseWordBank, wordBank } from '../src/wordBank.js';

let server;
const bots = [];

before(async () => {
  server = await startServer();
});

after(async () => {
  bots.forEach((b) => b.close());
  await server.close();
});

async function room(names, langs, settings) {
  const r = await createRoomWith(server.url, names.length, { names, langs });
  bots.push(...r.bots);
  if (settings) {
    const res = await r.host.request('settings:update', settings);
    assert.equal(res.ok, true, res.code);
  }
  return r;
}

const gameOf = (code) => server.manager.rooms.get(code).game;

/** Força a palavra da rodada (só nos testes): procura no banco pela palavra em português. */
function forceWord(code, category, word) {
  const entry = wordBank.categories.get(category).words.find((w) => w.word === word);
  assert.ok(entry?.tr.en, `${word} precisa existir em inglês`);
  gameOf(code).entry = entry;
  server.manager.rooms.get(code).broadcast();
  return entry;
}

describe('idioma de cada jogador', () => {
  test('sala misturada: cada um recebe a mesma palavra no seu idioma', async () => {
    const { bots: four, code } = await room(['PtA', 'EnB', 'PtC', 'EnD'], ['pt-BR', 'en', 'pt-BR', 'en']);
    await dealCards(four);
    const { entry } = gameOf(code);
    const { innocents } = roles(four);
    for (const b of innocents) {
      assert.equal(b.card.word, b.lang === 'en' ? entry.tr.en.word : entry.word, b.nickname);
      assert.equal(b.state.you.lang, b.lang);
    }
  });

  test('trocar de idioma no meio da rodada muda só a minha carta', async () => {
    const { bots: three, code } = await room(['Troca1', 'Troca2', 'Troca3'], ['pt-BR', 'pt-BR', 'en']);
    await startAndReveal(three);
    const entry = forceWord(code, 'animais', 'Cachorro');
    const { innocents } = roles(three);
    const [me, other] = innocents;
    const before = other.card.word;
    const next = me.lang === 'en' ? 'pt-BR' : 'en';
    assert.equal((await me.request('player:lang', { lang: next })).ok, true);
    const expected = next === 'en' ? entry.tr.en.word : entry.word;
    await me.waitFor((b) => b.card.word === expected && b.state.you.lang === next, { label: 'carta no idioma novo' });
    assert.ok([before, entry.word, entry.tr.en.word].includes(other.card.word));
    assert.equal(other.state.you.lang, other.lang ?? 'pt-BR', 'o idioma dos outros não muda');
    // o idioma dos outros não é assunto de ninguém: não vai no pacote
    assert.ok(!('lang' in other.state.players[0]));
  });

  test('o idioma continua o mesmo ao reconectar; idioma desconhecido vira português', async () => {
    const { bots: three, code } = await room(['Rec1', 'Rec2', 'Rec3'], ['en', 'xx', undefined]);
    assert.equal(three[0].state.you.lang, 'en');
    assert.equal(three[1].state.you.lang, 'pt-BR');
    assert.equal(three[2].state.you.lang, 'pt-BR');
    three[0].lang = undefined; // cliente que não informa o idioma ao voltar
    await three[0].reconnect();
    assert.equal((await three[0].resume(code)).ok, true);
    await three[0].waitFor((b) => b.state?.you, { label: 'voltou' });
    assert.equal(three[0].state.you.lang, 'en');
    assert.equal((await three[1].request('player:lang', { lang: 42 })).code, 'BAD_REQUEST');
  });

  test('resultado e palavra do impostor também no idioma de cada um', async () => {
    const { bots: four, code } = await room(['ResP', 'ResE', 'ResP2', 'ResE2'], ['pt-BR', 'en', 'pt-BR', 'en'], { impostorMode: 'similar' });
    await startAndReveal(four);
    const { impostor } = roles(four);
    await playClueRound(four);
    await finishDiscussion(four);
    await voteAndContinue(four, everyoneVotes(four, impostor), 'lastChance');
    const { entry } = gameOf(code);
    await hostDoes(four, 'guess:skip', { phase: 'result' });
    await everyone(four, (b) => b.waitPhase('result'));
    for (const b of four) {
      const text = b.lang === 'en' ? entry.tr.en : entry;
      assert.equal(b.state.game.result.word, text.word, b.nickname);
      assert.equal(b.state.game.result.similar, text.similar, b.nickname);
      assert.deepEqual(b.state.game.result.codes, [entry.code, entry.similarCode]);
    }
  });
});

describe('pistas e palpites nos dois idiomas', () => {
  test('sala misturada: a palavra secreta é bloqueada em todos os idiomas da rodada', async () => {
    const { bots: three, host, code } = await room(['Blo1', 'Blo2', 'Blo3'], ['pt-BR', 'en', 'pt-BR']);
    await startAndReveal(three);
    forceWord(code, 'animais', 'Cachorro'); // Dog
    let guard = 0;
    while (guard < 3) {
      guard += 1;
      const current = three.find((b) => b.id === host.state.game.currentTurnId);
      if (current.card.role === 'innocent') {
        for (const text of ['cachorro', 'Cachorros', 'dog', 'DOGS']) {
          assert.equal((await current.request('clue:submit', { text })).code, 'CLUE_IS_SECRET', text);
        }
        break;
      }
      // o impostor não é avisado de nada: se fosse, descobriria a palavra
      assert.equal((await current.request('clue:submit', { text: 'dog' })).ok, true);
      await host.waitFor((b) => b.state.game.currentTurnId !== current.id, { label: 'próxima vez' });
    }
  });

  test('sala só em português: palavras em inglês não atrapalham', async () => {
    const { bots: three, host, code } = await room(['SoPt1', 'SoPt2', 'SoPt3'], []);
    await startAndReveal(three);
    forceWord(code, 'animais', 'Cachorro');
    const { innocents } = roles(three);
    await host.waitFor((b) => b.state.game.currentTurnId, { label: 'vez' });
    while (!innocents.some((b) => b.id === host.state.game.currentTurnId)) {
      await hostDoes(three, 'clue:skipTurn', { payload: { playerId: host.state.game.currentTurnId } });
      await host.waitFor((b) => b.state.game.turnIndex > 0, { label: 'próxima' });
    }
    const current = three.find((b) => b.id === host.state.game.currentTurnId);
    assert.equal((await current.request('clue:submit', { text: 'dogs' })).ok, true);
  });

  test('o palpite do impostor vale em qualquer idioma', async () => {
    for (const guess of ['Dog', 'cachorro', 'the dog']) {
      const { bots: three, host, code } = await room([`G1${guess.length}`, `G2${guess.length}`, `G3${guess.length}`], ['pt-BR', 'en', 'en']);
      await startAndReveal(three);
      forceWord(code, 'animais', 'Cachorro');
      const { impostor } = roles(three);
      await playClueRound(three);
      await finishDiscussion(three);
      await voteAndContinue(three, everyoneVotes(three, impostor), 'lastChance');
      await impostor.request('guess:submit', { text: guess });
      await host.waitPhase('result');
      assert.equal(host.state.game.result.outcome, 'stolen', guess);
    }
  });

  test('regras de texto em inglês: plural, -ing, artigo', () => {
    const en = (clue, word) => isVariationOf(clue, word, { lang: 'en' });
    assert.ok(en('dogs', 'Dog'));
    assert.ok(en('cities', 'City'));
    assert.ok(en('knives', 'Knife'));
    assert.ok(en('boxes', 'Box'));
    assert.ok(en('dancing', 'Dance'));
    assert.ok(en('swimming', 'Swim'));
    assert.ok(en('singer', 'Sing'));
    assert.ok(en('lion', 'The Lion King'));
    assert.ok(!en('the', 'The Lion King'));
    assert.ok(!en('ham', 'Hammock'));
    assert.ok(!en('ring', 'King'));
    assert.ok(!en('cheese', 'Pizza'));
    const ok = (g, w) => isCorrectGuess(g, w, { lang: 'en' });
    assert.ok(ok('lion king', 'The Lion King'));
    assert.ok(ok('the lion king', 'The Lion King'));
    assert.ok(ok('A dog', 'Dog'));
    assert.ok(ok('cities', 'City'));
    assert.ok(ok('elefant', 'Elephant'));
    assert.ok(!ok('cat', 'Dog'));
    assert.ok(!ok('the', 'The Lion King'));
    // o idioma do outro só é comparado "ao pé da letra" (sem tolerância a erro de digitação)
    assert.ok(isVariationOf('shoes', 'Shoe', { lang: 'en', strict: true }));
    assert.ok(!isVariationOf('show', 'Shoe', { lang: 'en', strict: true }), '"show" é uma pista normal em português');
  });
});

describe('sorteio e banco de palavras em inglês', () => {
  test('com alguém jogando em inglês só saem palavras que existem em inglês', () => {
    const raw = {
      categories: {
        mistura: {
          label: 'Mistura',
          emoji: '🧪',
          words: Array.from({ length: 12 }, (_, i) => ({ word: `Palavra${i}`, similar: `Parecida${i}` })),
        },
        soBrasil: {
          label: 'Só Brasil',
          emoji: '🇧🇷',
          words: Array.from({ length: 12 }, (_, i) => ({ word: `Coisa${i}`, similar: `Trem${i}` })),
        },
      },
    };
    const bank = new WordBank();
    bank.use(parseWordBank(raw).categories, {
      en: { categories: { mistura: { label: 'Mix', words: { Palavra3: ['Word3', 'Alike3'], Palavra7: ['Word7', 'Alike7'] } } } },
    });
    const draw = (langs, cats = ['mistura']) => {
      const used = new Set();
      return Array.from({ length: 12 }, () => bank.pick(cats, used, Math.random, null, langs).entry.word);
    };
    assert.equal(new Set(draw(['pt-BR'])).size, 12, 'só português: usa o banco inteiro');
    assert.deepEqual([...new Set(draw(['pt-BR', 'en']))].sort(), ['Palavra3', 'Palavra7']);
    assert.deepEqual(bank.countFresh(['mistura'], new Set(), null, ['pt-BR', 'en']), { total: 2, fresh: 2 });
    assert.deepEqual(bank.countFresh(['mistura'], new Set(), null, ['pt-BR']), { total: 12, fresh: 12 });
    // tema sem nenhuma tradução junto com outro: nunca cai nele
    assert.ok(draw(['en'], ['mistura', 'soBrasil']).every((w) => w.startsWith('Palavra')));
    // só ele escolhido: melhor uma palavra em português do que travar o jogo
    assert.ok(draw(['en'], ['soBrasil']).every((w) => w.startsWith('Coisa')));
    assert.equal(bank.textFor(bank.categories.get('soBrasil').words[0], 'en').word, 'Coisa0');
  });

  test('traduções inválidas são ignoradas com aviso', () => {
    const { categories } = parseWordBank({
      categories: { boa: { label: 'Boa', emoji: '✅', words: Array.from({ length: 12 }, (_, i) => ({ word: `W${i}`, similar: `S${i}` })) } },
    });
    const { warnings } = parseTranslations('en', {
      categories: {
        boa: { label: 'Good', words: { W0: ['One', 'Two'], W1: ['Same', 'same'], W2: ['Only'], naoExiste: ['A', 'B'] } },
        outra: { label: 'Other', words: {} },
      },
    }, categories);
    const { words, labels } = categories.get('boa');
    assert.deepEqual(words[0].tr.en, { word: 'One', similar: 'Two' });
    assert.equal(words[1].tr.en, undefined);
    assert.equal(words[2].tr.en, undefined);
    assert.equal(labels.en, 'Good');
    assert.equal(warnings.length, 4);
  });

  test('words.en.json: todos os temas traduzidos, pares válidos e palavras de sobra', () => {
    assert.equal(BASE_LANG, 'pt-BR');
    assert.deepEqual(wordBank.languages(), ['pt-BR', 'en']);
    const raw = JSON.parse(readFileSync(new URL('../src/words.en.json', import.meta.url), 'utf8'));
    const fresh = parseWordBank(JSON.parse(readFileSync(new URL('../src/words.json', import.meta.url), 'utf8')));
    const { warnings } = parseTranslations('en', raw, fresh.categories);
    assert.deepEqual(warnings, [], warnings.slice(0, 5).join('; '));
    let translated = 0;
    for (const [key, cat] of fresh.categories) {
      assert.ok(cat.labels.en, `tema ${key} sem nome em inglês`);
      const withEn = cat.words.filter((w) => w.tr.en);
      translated += withEn.length;
      assert.ok(withEn.length >= 40, `${key}: só ${withEn.length} palavras em inglês`);
      const seen = new Map();
      for (const { word, tr: { en } } of withEn) {
        assert.ok(!isCorrectGuess(en.similar, en.word, { lang: 'en', isOtherWord: (c) => c === compact(mainWord(en.similar)) }), `${key}/${word}: "${en.similar}" acertaria "${en.word}"`);
        const k = compact(mainWord(en.word));
        assert.ok(!seen.has(k), `${key}: "${en.word}" traduz ${seen.get(k)} e ${word}`);
        seen.set(k, word);
      }
    }
    assert.ok(translated >= 4500, `só ${translated} palavras em inglês`);
  });
});

describe('o servidor não manda frases prontas', () => {
  test('erros e avisos chegam como código + dados, sem texto', async () => {
    const { bots: three, host, code } = await room(['Cod1', 'Cod2', 'Cod3'], []);
    const extra = new Bot(server.url, 'Cod2');
    bots.push(extra);
    await extra.ready();
    const taken = await extra.join(code);
    assert.deepEqual(taken, { ok: false, code: 'NICK_TAKEN', params: {} });
    const short = await extra.join(code, 'X');
    assert.deepEqual(short, { ok: false, code: 'NICK_SHORT', params: { min: 2 } });
    const two = await host.request('settings:update', { impostorCount: 2 });
    assert.deepEqual(two, { ok: false, code: 'BAD_SETTING', params: { detail: 'twoImpostors', max: 6 } });

    three[2].disconnect();
    await host.waitFor((b) => b.notices.some((n) => n.kind === 'disconnect'), { label: 'aviso' });
    const notice = host.notices.find((n) => n.kind === 'disconnect');
    assert.equal(notice.code, 'playerDropped');
    assert.equal(notice.params.name, 'Cod3');
    assert.equal(notice.text, undefined);
  });
});

describe('cliente antigo guardado no celular', () => {
  test('recebe um aviso para recarregar em vez de entrar numa sala que não entende', async () => {
    const old = new Bot(server.url, 'Velho', { protocol: null });
    bots.push(old);
    await old.ready();
    const res = await old.create();
    assert.equal(res.ok, false);
    assert.equal(res.code, 'OUTDATED_CLIENT');
    // o app antigo mostra `message` direto na tela: aqui (e só aqui) vai uma frase pronta, nos dois idiomas
    assert.match(res.message, /Recarregue a página/);
    assert.match(res.message, /Reload the page/);
    const current = new Bot(server.url, 'Novo');
    bots.push(current);
    await current.ready();
    assert.equal(current.meta.protocol, 4);
    assert.equal((await current.create()).ok, true);
  });
});
