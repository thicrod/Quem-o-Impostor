#!/usr/bin/env node
// Teste visual/E2E: abre o jogo em 6 navegadores (celulares, tablet e desktop), metade
// em português e metade em inglês, joga partidas inteiras pela interface (modo texto e
// "Estamos em chamada") e tira screenshots de todas as telas.
//
// Também verifica: erros no console, scroll horizontal, alvos de toque pequenos, textos
// no idioma errado, fases que andam sozinhas e — o mais importante — se o tema da
// palavra aparece para quem não devia (na tela e nos pacotes que o navegador recebe).
//
//   npm run visual                 (screenshots em ./screenshots)
//   SWAP_LANGS=1 npm run visual    (troca o idioma de todos os aparelhos)
//   ONLY=cantos npm run visual     (só os cantos difíceis: ~1 min)
//
// Variáveis: CHROMIUM_PATH (executável do Chromium), SHOTS_DIR (pasta de saída).

import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';
import { createTranslator, flatten } from '../client/src/i18n/translate.js';

process.env.LOG_LEVEL ??= 'warn';
process.env.MAX_CONNECTIONS_PER_IP ??= '1000';
const { createGameServer, listen } = await import('../server/src/app.js');
const { wordBank } = await import('../server/src/wordBank.js');
const { isCorrectGuess, validateClue } = await import('../server/src/text.js');

const SWAP = Boolean(process.env.SWAP_LANGS);
const OUT = process.env.SHOTS_DIR || join(process.cwd(), SWAP ? 'screenshots-swap' : 'screenshots');
mkdirSync(OUT, { recursive: true });

// ── Idiomas: o teste procura os botões e textos pelos mesmos arquivos que o jogo usa ──
const messagesOf = (lang) => JSON.parse(readFileSync(new URL(`../client/src/i18n/locales/${lang}.json`, import.meta.url), 'utf8'));
const MESSAGES = { 'pt-BR': messagesOf('pt-BR'), en: messagesOf('en') };
const oneOrMany = (n) => (n === 1 ? 'one' : 'other');
const T = Object.fromEntries(Object.entries(MESSAGES).map(([lang, messages]) => [lang, createTranslator({ lang, messages, plural: oneOrMany })]));
const plain = (text) => text.replace(/<\/?b>/g, '');
const say = (p, key, vars) => plain(T[p.lang](key, vars));

// Pistas e chute fixos usados pelo teste (nenhum parecido com nome de tema).
const CLUES = {
  first: ['forno', 'queijo', 'redonda', 'massa', 'delivery', 'fatia'],
  extra: ['praia', 'ferro', 'nuvem', 'papel', 'festa', 'vidro'],
};
const WRONG_GUESS = 'lasanha';

// Temas usados no teste e as marcas que denunciariam cada um na tela ou na rede.
const SEEN_CATEGORIES = ['comida', 'animais'];
if (!wordBank.categories.size) wordBank.load();
const THEME_LABELS = SEEN_CATEGORIES.flatMap((k) => Object.values(wordBank.categories.get(k).labels));

// Memória de palavras: o aparelho da Maria "já viu" quase todas as palavras de comida e
// animais. Sobram 12 inéditas (escolhidas para não bater com as pistas fixas acima) e o
// sorteio tem que usar só essas.
function seenWordsSeed() {
  const allClues = Object.values(CLUES).flat();
  const texts = (w) => ['pt-BR', 'en'].flatMap((lang) => Object.values(wordBank.textFor(w, lang)));
  const safe = (w) => w.tr.en
    && texts(w).every((s) => !isCorrectGuess(WRONG_GUESS, s) && !THEME_LABELS.some((l) => s.toLowerCase().includes(l.toLowerCase())))
    && allClues.every((c) => validateClue(c, { protectedWords: texts(w).map((text) => ({ text, lang: 'pt-BR' })) }).ok);
  const fresh = SEEN_CATEGORIES.flatMap((k) => wordBank.categories.get(k).words.filter(safe).slice(0, 6));
  const freshCodes = new Set(fresh.map((w) => w.code));
  const seen = [...new Set(SEEN_CATEGORIES.flatMap((k) => wordBank.categories.get(k).words.map((w) => w.code)))]
    .filter((c) => !freshCodes.has(c));
  return { freshCodes, seen };
}
const SEEN_SEED = seenWordsSeed();

// Cada aparelho usa um tema de cores diferente, para conferir todos em todas as telas.
const PT = SWAP ? 'en' : 'pt-BR';
const EN = SWAP ? 'pt-BR' : 'en';
const DEVICES = [
  { key: 'iphone-se', name: 'João', lang: PT, viewport: { width: 375, height: 667 }, mobile: true, scale: 2, theme: 'neon' },
  { key: 'iphone-pro-max', name: 'Emma', lang: EN, viewport: { width: 430, height: 932 }, mobile: true, scale: 3, theme: 'sunset' },
  { key: 'android', name: 'Lucas', lang: PT, viewport: { width: 412, height: 915 }, mobile: true, scale: 2.6, theme: 'ocean' },
  { key: 'tablet', name: 'Noah', lang: EN, viewport: { width: 820, height: 1180 }, mobile: true, scale: 2, theme: 'galaxy' },
  { key: 'desktop', name: 'Maria', lang: EN, viewport: { width: 1440, height: 900 }, mobile: false, scale: 1, theme: 'hacker', seen: SEEN_SEED.seen },
  { key: 'android-small', name: 'Ana Clara', lang: PT, viewport: { width: 360, height: 740 }, mobile: true, scale: 2, theme: 'vampire' },
];

const problems = [];
const shots = [];
const steps = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (text) => {
  steps.push(text);
  console.log(`   ✔ ${text}`);
};

function executablePath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  if (existsSync('/opt/pw-browsers/chromium')) return '/opt/pw-browsers/chromium';
  return undefined; // usa o Chromium do próprio Playwright
}

// ── Verificações feitas em toda screenshot ──

/** Palavras que só existem em um dos idiomas (para achar texto que ficou sem traduzir). */
const WRONG_LANGUAGE = {
  en: /\b(você|não|rodada|sala|jogador(es)?|pistas?|voto(s)?|votar|impostores|vez|palavra|carta|chamada|jogo|placar)\b/i,
  'pt-BR': /\b(you|your|the|round|room|players?|clues?|votes|turn|word|card|call|scoreboard|everyone)\b/i, // "vote" é português também
};

async function inspect(p, label) {
  const report = await p.page.evaluate((deviceWidth) => {
    const doc = document.documentElement;
    // No celular emulado, o navegador "estica" a janela (innerWidth) quando algo
    // estoura a largura — por isso a comparação é com a largura real do aparelho.
    const overflow = doc.scrollWidth > Math.min(window.innerWidth, deviceWidth) + 1;
    const small = [];
    const clipped = [];
    for (const el of document.querySelectorAll('button, input, [role="radio"], a[href]')) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (!r.width || !r.height || style.visibility === 'hidden' || el.closest('[aria-hidden="true"]')) continue;
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      const name = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40);
      if (r.height < 40 || r.width < 40) small.push(`${name} (${Math.round(r.width)}x${Math.round(r.height)})`);
      // Texto maior que o botão (tradução comprida demais). Fora as telas cheias em que tocar em
      // qualquer lugar continua: os raios de luz da vitória são maiores que a tela de propósito.
      const fullScreen = r.width >= window.innerWidth && r.height >= window.innerHeight;
      if (el.tagName === 'BUTTON' && !fullScreen && !/^Avatar /.test(name) && el.scrollWidth > el.clientWidth + 2) clipped.push(`${name} (${el.scrollWidth} > ${el.clientWidth})`);
    }
    // Algo passa da margem da tela? (a página corta a sobra, então não aparece como scroll horizontal)
    const outside = [];
    const lateral = [];
    const label = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
    const clippedBy = (el, root) => {
      for (let a = el.parentElement; a && a !== root; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true;
      return false;
    };
    const main = document.querySelector('main');
    const edge = main ? main.getBoundingClientRect().right + 6 : Infinity;
    for (const el of document.querySelectorAll('button, input, p, h1, h2, h3, section, li, form')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[aria-hidden="true"]')) continue;
      const inMain = main?.contains(el);
      const full = r.width >= window.innerWidth && r.height >= window.innerHeight;
      if (!full && r.right > (inMain ? edge : deviceWidth + 1) && !clippedBy(el, inMain ? main : document.body)) outside.push(`${label(el)} vai até ${Math.round(r.right)}px`);
    }
    // Botão cortado pela borda da própria caixa (faixas que rolam para o lado não contam)
    for (const el of document.querySelectorAll('button, input')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[aria-hidden="true"]')) continue;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const how = getComputedStyle(a).overflowX;
        if (/(auto|scroll)/.test(how)) break;
        if (how !== 'visible' && r.width < window.innerWidth && r.right > a.getBoundingClientRect().right + 1) {
          outside.push(`${label(el)} cortado em ${Math.round(a.getBoundingClientRect().right)}px (vai até ${Math.round(r.right)}px)`);
          break;
        }
      }
    }
    for (const el of document.querySelectorAll('ol, ul, div, section')) {
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowX) && !el.classList.contains('no-scrollbar') && el.scrollWidth > el.clientWidth + 1) lateral.push(`${label(el)} (${el.scrollWidth} > ${el.clientWidth})`);
    }
    // A carta aberta: nada pode vazar para fora dela
    const face = document.querySelector('[data-testid="card-face"]');
    if (face?.closest('[aria-pressed="true"]')) {
      const f = face.getBoundingClientRect();
      for (const el of face.querySelectorAll('p, span')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.left < f.left - 1 || r.right > f.right + 1 || r.top < f.top - 1 || r.bottom > f.bottom + 1)) outside.push(`na carta, ${label(el)} vaza`);
      }
    }
    // Tudo o que dá para ler ou ouvir na página
    const attrs = [...document.querySelectorAll('[aria-label], [title], [placeholder]')]
      .flatMap((el) => ['aria-label', 'title', 'placeholder'].map((a) => el.getAttribute(a)));
    const texts = [document.body.innerText, ...attrs].filter(Boolean);
    return { overflow, width: doc.scrollWidth, small, clipped, outside: outside.slice(0, 3), lateral: lateral.slice(0, 2), texts, lang: doc.lang };
  }, p.device.viewport.width);
  const where = `[${p.device.key} ${p.lang}] ${label}`;
  if (report.overflow) problems.push(`${where}: scroll horizontal (largura ${report.width}px)`);
  if (report.small.length) problems.push(`${where}: alvos de toque < 40px: ${report.small.join(', ')}`);
  if (report.clipped.length) problems.push(`${where}: texto não cabe no botão: ${report.clipped.join(', ')}`);
  if (report.outside.length) problems.push(`${where}: passa da margem: ${report.outside.join(' · ')}`);
  if (report.lateral.length) problems.push(`${where}: rolagem lateral escondida: ${report.lateral.join(' · ')}`);
  if (report.lang !== p.lang) problems.push(`${where}: <html lang="${report.lang}">`);
  // Sobra de outro idioma (tira nomes próprios, a palavra secreta e as pistas, que são livres)
  for (const text of report.texts) {
    const cleaned = (p.ignore ?? []).reduce((s, w) => s.replaceAll(w, ' '), text);
    const hit = cleaned.match(WRONG_LANGUAGE[p.lang]);
    if (hit) problems.push(`${where}: texto em outro idioma: "${hit[0]}" em "${cleaned.slice(Math.max(0, hit.index - 30), hit.index + 40).replace(/\s+/g, ' ')}"`);
  }
  // O tema escolhido só pode aparecer para o host, no lobby
  if (!p.maySeeTheme) {
    const all = report.texts.join('\n').toLowerCase();
    const leak = p.watchTheme && THEME_LABELS.find((l) => new RegExp(`(^|[^\\p{L}])${l.toLowerCase()}([^\\p{L}]|$)`, 'u').test(all));
    if (leak) problems.push(`${where}: o TEMA apareceu na tela: "${leak}"`);
  }
}

async function shot(p, name, { fullPage = false } = {}) {
  const file = join(OUT, `${name}--${p.device.key}-${p.lang}.png`);
  await p.page.screenshot({ path: file, fullPage });
  shots.push(file);
  await inspect(p, name);
}

const shotAll = async (list, name, options) => {
  for (const p of list) await shot(p, name, options);
};

// ── Navegadores ──

function watchPage(p) {
  p.page.on('console', (msg) => {
    if (['error', 'warning'].includes(msg.type())) p.logs.push(`${msg.type()}: ${msg.text()}`);
  });
  p.page.on('pageerror', (err) => p.logs.push(`pageerror: ${err.message}`));
  p.page.on('websocket', (ws) => ws.on('framereceived', (f) => p.frames.push(String(f.payload))));
}

async function openPlayer(browser, device, url, { firstVisit = false } = {}) {
  const context = await browser.newContext({
    viewport: device.viewport,
    deviceScaleFactor: device.scale,
    isMobile: device.mobile,
    hasTouch: device.mobile,
    locale: device.lang === 'en' ? 'en-US' : 'pt-BR',
    reducedMotion: 'no-preference',
  });
  // Primeira visita = nada salvo (o idioma vem do navegador). Senão, preferências prontas.
  if (!firstVisit) {
    await context.addInitScript((value) => {
      if (!localStorage.getItem('impostor:prefs')) localStorage.setItem('impostor:prefs', value);
    }, JSON.stringify({ theme: device.theme || 'neon', onboarded: true, lang: device.lang }));
  }
  if (device.seen) {
    await context.addInitScript((value) => {
      if (!localStorage.getItem('impostor:seenWords')) localStorage.setItem('impostor:seenWords', value);
    }, JSON.stringify(device.seen));
  }
  const p = { device, lang: device.lang, context, page: await context.newPage(), logs: [], frames: [] };
  watchPage(p);
  await p.page.goto(url);
  return p;
}

const button = (p, key, vars) => p.page.getByRole('button', { name: say(p, key, vars) });
const radio = (p, key, vars) => p.page.getByRole('radio', { name: say(p, key, vars) });
const dialog = (p, key, vars) => p.page.getByRole('dialog', { name: say(p, key, vars) });
const see = (p, key, vars, timeout = 15000) => p.page.getByText(say(p, key, vars), { exact: false }).filter({ visible: true }).first().waitFor({ timeout });
const seeText = (p, text, timeout = 15000) => p.page.getByText(text, { exact: false }).filter({ visible: true }).first().waitFor({ timeout });
const gone = (locator, timeout = 8000) => locator.waitFor({ state: 'detached', timeout });

/** Serve só o front (dist) — o Socket.IO não responde, como um servidor acordando. */
function staticOnlyServer() {
  const dist = join(process.cwd(), 'client/dist');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
  const srv = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.startsWith('/socket.io')) {
      res.writeHead(503);
      res.end();
      return;
    }
    const file = join(dist, path === '/' ? 'index.html' : path);
    const target = file.startsWith(dist) && existsSync(file) && extname(file) ? file : join(dist, 'index.html');
    res.writeHead(200, { 'Content-Type': types[extname(target)] || 'application/octet-stream' });
    res.end(readFileSync(target));
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv)));
}

// ── Cantos difíceis: telas e situações em que o layout já quebrou uma vez ──
// Celular minúsculo, celular deitado, apelido de 16 letras, palavra que não quebra, "KKKK…" no chat.
const CORNERS = [
  { key: 'retrato', name: 'Joe', lang: PT, viewport: { width: 393, height: 852 }, mobile: true, scale: 2 },
  { key: 'estreito', name: 'Maximiliano José', lang: PT, viewport: { width: 360, height: 740 }, mobile: true, scale: 2 },
  { key: 'minusculo', name: 'Bia', lang: PT, viewport: { width: 320, height: 568 }, mobile: true, scale: 2 },
  { key: 'deitado', name: 'Zoe', lang: EN, viewport: { width: 844, height: 390 }, mobile: true, scale: 2 },
  { key: 'notebook', name: 'Constantino Noah', lang: EN, viewport: { width: 1366, height: 768 }, mobile: false, scale: 1 },
];
const LONG_WORDS = ['Superaquecimento', 'Confraternização', 'Retroescavadeira'];
const LAUGH = 'K'.repeat(70);

async function hardCorners() {
  const server = createGameServer();
  const url = `http://127.0.0.1:${await listen(server, 0)}`;
  const browser = await chromium.launch({ executablePath: executablePath() });
  const expect = (ok, text) => { if (!ok) problems.push(`[cantos] ${text}`); };
  const everything = [...wordBank.categories.values()].flatMap((c) => c.words);
  const longest = LONG_WORDS.map((w) => everything.find((e) => e.word === w)).filter(Boolean);
  const widest = (lang) => everything.filter((e) => e.tr[lang] || lang === 'pt-BR')
    .sort((a, b) => wordBank.textFor(b, lang).word.length - wordBank.textFor(a, lang).word.length)[0];
  try {
    const all = [];
    for (const device of CORNERS) {
      const p = await openPlayer(browser, device, all.length ? `${url}/?sala=${all.code}` : url);
      await p.page.getByLabel(say(p, 'home.nickname')).fill(device.name);
      await (all.length ? p.page.getByRole('button', { name: say(p, 'home.join'), exact: true }) : button(p, 'home.create')).click();
      await see(p, 'lobby.code');
      if (!all.length) all.code = (await p.page.getByTitle(say(p, 'topbar.codeTitle')).textContent()).match(/[A-Z2-9]{6}/)[0];
      all.push(p);
    }
    const [host, narrow, , sideways, laptop] = all;
    const room = server.manager.get(all.code);
    const ignore = [...CORNERS.flatMap((d) => [d.name, d.name.toUpperCase()]), LAUGH];
    all.forEach((p) => { p.ignore = ignore; });
    const impostorIs = (p) => { room.game.impostorIds = new Set([[...room.players.values()].find((x) => x.nickname === p.device.name).id]); };
    const wordIs = (entry) => {
      room.game.entry = entry;
      room.broadcast();
      all.forEach((p) => { p.ignore = [...ignore, ...['pt-BR', 'en'].flatMap((lang) => Object.values(wordBank.textFor(entry, lang)))]; });
    };
    await sleep(3500);
    await shotAll(all, '90-lobby');

    // Cartas: as palavras mais largas (e a frase mais comprida) do banco cabem em qualquer aparelho
    await button(host, 'lobby.start').click();
    for (const p of all) await button(p, 'card.reveal').waitFor();
    impostorIs(host);
    room.broadcast();
    await sleep(700);
    await shotAll(all, '91-carta-fechada');
    for (const p of all) await button(p, 'card.reveal').click();
    for (const [i, entry] of [...longest, widest('pt-BR'), widest('en')].entries()) {
      wordIs(entry);
      await sleep(i ? 250 : 900);
      await shotAll(all, `92-carta-comprida-${i + 1}`);
    }
    // Guardou a carta? A tela promete que o 🃏 do topo mostra de novo
    for (const p of all) await button(p, 'card.seen').click();
    await see(host, 'card.waitingAll');
    await sleep(500);
    await shotAll(all, '93-carta-guardada');
    for (const p of all) {
      const peek = button(p, 'topbar.myCard');
      if (!(await peek.count())) { expect(false, `[${p.device.key}] a carta guardada fala do 🃏, mas ele não está na tela`); continue; }
      await peek.click();
      await dialog(p, 'topbar.myCardTitle').waitFor();
      await sleep(450);
      await shot(p, '93-espiar-de-novo');
      await button(p, 'topbar.hide').click();
      await gone(p.page.getByRole('dialog'));
    }

    // Quem cai aparece como desconectado para os outros nas pistas e na discussão
    await button(host, 'card.startClues').click();
    for (const p of all) await see(p, 'clues.title');
    await sleep(2900);
    await shotAll(all, '94-pistas');
    // Vez pulada pelo host: a pessoa não pode ler "sua pista foi enviada"
    const first = all.find((p) => p.device.name === room.players.get(room.game.turnOrder[0]).nickname);
    await button(host, first === host ? 'clues.skipMine' : 'clues.skipTurn', { name: first.device.name }).click();
    await sleep(500);
    expect(!(await first.page.getByText(say(first, 'clues.sent')).count()), `[${first.device.key}] teve a vez pulada, mas a tela diz que a pista foi enviada`);
    await see(first, 'clues.skippedYou');
    await shot(first, '94-vez-pulada');
    const asleep = (p) => p.page.getByText('💤').filter({ visible: true }).count();
    await laptop.context.close();
    all.pop();
    await sleep(700);
    for (const p of all) expect(await asleep(p), `[${p.device.key}] pistas: quem caiu não aparece com 💤`);
    await button(host, 'clues.endNow').click();
    await button(host, 'host.goAnyway').click();
    for (const p of all) await see(p, 'discussion.title');
    await sleep(500);
    for (const p of all) expect(await asleep(p), `[${p.device.key}] discussão: quem caiu não aparece com 💤`);
    for (const p of [narrow, sideways, host]) {
      const input = p.page.getByRole('textbox', { name: say(p, 'chat.label') });
      await input.fill(LAUGH);
      await input.press('Enter');
    }
    for (const p of all) await p.page.getByText(LAUGH).nth(2).waitFor({ state: 'attached' });
    await sleep(500);
    await shotAll(all, '95-chat');
    for (const p of all) {
      const box = await p.page.getByRole('list', { name: say(p, 'chat.messages') }).boundingBox();
      expect(box && box.height >= 100, `[${p.device.key}] o chat ficou com ${Math.round(box?.height ?? 0)}px de altura`);
    }

    // Votação e resultado, com apelido e palavra compridos
    await button(host, 'discussion.openVoting').click();
    for (const p of all) await see(p, 'voting.title');
    await sleep(600);
    await shotAll(all, '96-votacao');
    for (const p of [host, sideways]) {
      await p.page.getByRole('radio', { name: narrow.device.name }).click();
      await sleep(200);
      await shot(p, '96-votar-em-apelido-comprido');
    }
    await sideways.page.getByRole('button', { name: say(sideways, 'voting.voteFor', { name: narrow.device.name }) }).click();
    await button(host, 'voting.revealVotes', { n: 1, total: 5 }).click();
    await button(host, 'host.goAnyway').click();
    await sleep(3500);
    await shotAll(all, '97-votos');
    // O host cai: em vez de "Joe decide quando avançar", os outros leem por que nada anda
    await host.context.setOffline(true);
    for (const p of all.slice(1)) await see(p, 'host.offline', { name: host.device.name });
    await sleep(3400);
    await shotAll(all.slice(1), '97-host-sem-conexao');
    await host.context.setOffline(false);
    for (const p of all.slice(1)) await see(p, 'host.decides', { name: host.device.name });
    await gone(host.page.getByRole('alertdialog'), 20000);
    wordIs(longest[0]);
    await button(host, 'votes.continue').click();
    for (const p of all) await button(p, 'result.skipAnimation').click();
    await sleep(4500);
    for (const p of all) await p.page.mouse.click(5, 300).catch(() => {});
    await sleep(700);
    await shotAll(all, '98-resultado', { fullPage: true });
    step('cantos difíceis: telas de 320px a 1366px (e deitada), apelido, palavra e risada compridos');
  } catch (err) {
    if (problems.length) console.error(`Problemas antes da falha:\n  ${problems.join('\n  ')}`);
    throw err;
  } finally {
    await browser.close();
    await server.close();
  }
}

async function main() {
  if (process.env.ONLY === 'cantos') {
    await hardCorners();
    report();
    return;
  }
  const server = createGameServer();
  const port = await listen(server, 0);
  const url = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ executablePath: executablePath() });
  const players = [];
  let code = null;
  const roomNow = () => server.manager.get(code);

  /** Nada anda sozinho: espera um pouco e confere que a fase (e a vez) continuam iguais. */
  const nothingMoves = async (label, ms = 2500) => {
    const snapshot = () => { const r = roomNow(); return `${r.phase}/${r.game?.round}/${r.game?.pass}/${r.game?.turnIndex}`; };
    const before = snapshot();
    await sleep(ms);
    if (snapshot() !== before) problems.push(`${label}: andou sozinho de ${before} para ${snapshot()}`);
  };

  /** Escolhe quem é o impostor (só no teste, mexendo direto no servidor). */
  const setImpostor = (p) => {
    const room = roomNow();
    const target = [...room.players.values()].find((x) => x.nickname === p.device.name);
    room.game.impostorIds = new Set([target.id]);
    room.broadcast();
  };

  try {
    // ── Servidor "dormindo" (plano grátis): aviso amigável enquanto acorda ──
    const sleepy = await staticOnlyServer();
    for (const device of [DEVICES[0], DEVICES[1]]) {
      const napper = await openPlayer(browser, device, `http://127.0.0.1:${sleepy.address().port}`);
      await napper.page.getByText(say(napper, 'connection.wakingTitle', { seconds: '' }).split('…')[0]).waitFor({ timeout: 15000 });
      await sleep(1200);
      await shot(napper, '00-servidor-acordando');
      await napper.context.close();
    }
    sleepy.close();

    // ── Primeira visita: o idioma vem do navegador e dá para trocar no tutorial ──
    for (const device of [DEVICES[1], DEVICES[5]]) {
      const newbie = await openPlayer(browser, device, url, { firstVisit: true });
      await dialog(newbie, 'tutorial.label').waitFor();
      await see(newbie, 'tutorial.welcomeTitle');
      await sleep(500);
      await shot(newbie, '01-tutorial');
      const other = newbie.lang === 'en' ? 'pt-BR' : 'en';
      await newbie.page.getByRole('dialog').getByRole('radio', { name: other === 'en' ? 'English' : 'Português' }).click();
      newbie.lang = other;
      await see(newbie, 'tutorial.welcomeTitle');
      for (let i = 0; i < 4; i += 1) {
        await button(newbie, 'tutorial.next').click();
        await sleep(350);
        await shot(newbie, `01-tutorial-${i + 2}`);
      }
      await button(newbie, 'tutorial.done').click();
      await gone(dialog(newbie, 'tutorial.label'));
      await newbie.page.reload();
      await button(newbie, 'home.create').waitFor();
      await sleep(400);
      await shot(newbie, '01-idioma-lembrado');
      await newbie.context.close();
    }
    step('primeira visita no idioma do navegador; troca no tutorial e lembra depois de recarregar');

    // ── Home, ajustes e criação da sala ──
    const host = await openPlayer(browser, DEVICES[0], url);
    players.push(host);
    await button(host, 'home.create').waitFor();
    await sleep(700);
    await shot(host, '02-home');
    // troca de idioma na própria home, ida e volta
    const original = host.lang;
    for (const lang of [original === 'en' ? 'pt-BR' : 'en', original]) {
      await host.page.getByRole('radio', { name: lang === 'en' ? 'English' : 'Português' }).click();
      host.lang = lang;
      await button(host, 'home.create').waitFor();
      await sleep(150);
      await shot(host, '02-home-idioma');
    }
    await button(host, 'prefs.title').click();
    await dialog(host, 'prefs.title').waitFor();
    await sleep(500);
    await shot(host, '03-ajustes');
    await button(host, 'prefs.close').click();
    await gone(dialog(host, 'prefs.title'));
    await button(host, 'home.create').click();
    await see(host, 'home.nicknameMin', { min: 2 });
    await shot(host, '04-home-erro-apelido');
    // o erro na tela acompanha a troca de idioma
    await host.page.getByLabel(say(host, 'home.nickname')).fill(host.device.name);
    await button(host, 'home.create').click();
    await see(host, 'lobby.code');
    await sleep(900);
    code = (await host.page.getByTitle(say(host, 'topbar.codeTitle')).textContent()).match(/[A-Z2-9]{6}/)[0];
    host.maySeeTheme = true;
    await shot(host, '05-lobby-host-sozinho');

    // ── Erros ao entrar, nos dois idiomas ──
    for (const device of [DEVICES[5], DEVICES[1]]) {
      const stranger = await openPlayer(browser, device, url);
      await button(stranger, 'home.joinOpen').click();
      await stranger.page.getByLabel(say(stranger, 'home.nickname')).fill('Visitante');
      await stranger.page.getByLabel(say(stranger, 'home.code')).fill('ZZZZZZ');
      await stranger.page.getByRole('button', { name: say(stranger, 'home.join'), exact: true }).click();
      await see(stranger, 'errors.ROOM_NOT_FOUND');
      await shot(stranger, '06-entrar-sala-inexistente');
      await stranger.page.getByLabel(say(stranger, 'home.code')).fill('AB0');
      await see(stranger, 'home.codeChars');
      await shot(stranger, '06-entrar-codigo-invalido');
      // entra na sala de verdade… e o host remove
      stranger.ignore = ['Visitante', host.device.name];
      await stranger.page.getByLabel(say(stranger, 'home.code')).fill(code);
      await stranger.page.getByRole('button', { name: say(stranger, 'home.join'), exact: true }).click();
      await see(stranger, 'rules.title');
      await seeText(host, 'Visitante');
      await button(host, 'players.options', { name: 'Visitante' }).click();
      await host.page.getByRole('dialog').waitFor();
      await sleep(400);
      host.ignore = ['Visitante'];
      await shot(host, '07-host-opcoes-jogador');
      await button(host, 'lobby.remove').click();
      await see(host, 'lobby.removeText');
      await sleep(200);
      await shot(host, '07-host-remover');
      await button(host, 'lobby.remove').click();
      await see(stranger, 'fatal.KICKED.title');
      await sleep(500);
      await shot(stranger, '08-removido-pelo-host');
      await stranger.context.close();
      await gone(host.page.getByRole('dialog'));
    }
    step('erros de entrada e remoção de jogador nos dois idiomas');

    // QR code do convite
    await button(host, 'lobby.qrShow').click();
    await host.page.getByRole('img', { name: say(host, 'lobby.qrImage') }).waitFor();
    await sleep(400);
    await shot(host, '09-qr-code');
    await button(host, 'common.close').click();
    await gone(host.page.getByRole('dialog'));

    // ── Outros jogadores entram pelo link de convite ──
    for (const device of DEVICES.slice(1)) {
      const p = await openPlayer(browser, device, `${url}/?sala=${code}`);
      p.ignore = DEVICES.map((d) => d.name);
      players.push(p);
      await p.page.getByLabel(say(p, 'home.code')).waitFor();
      const enter = p.page.getByRole('button', { name: say(p, 'home.join'), exact: true });
      if (['android-small', 'iphone-pro-max'].includes(device.key)) {
        // tenta um apelido repetido primeiro (acentos/maiúsculas não enganam)
        await p.page.getByLabel(say(p, 'home.nickname')).fill('JOAO');
        await enter.click();
        await see(p, 'errors.NICK_TAKEN');
        await shot(p, '10-entrar-apelido-duplicado');
      }
      await p.page.getByLabel(say(p, 'home.nickname')).fill(device.name);
      await enter.click();
      await see(p, 'rules.title');
    }
    host.ignore = DEVICES.map((d) => d.name);
    await seeText(host, 'Ana Clara');
    await sleep(3500); // espera os avisos de entrada sumirem
    await shotAll(players, '11-lobby', { fullPage: true });
    // Quem não é host vê só o resumo das regras: o lobby não pode virar uma rolagem sem fim.
    for (const p of players.slice(1)) {
      const screens = await p.page.evaluate(() => document.documentElement.scrollHeight / window.innerHeight);
      if (p.device.mobile && p.device.viewport.width < 600 && screens > 2.8) {
        problems.push(`[${p.device.key}] lobby de quem não é host comprido demais: ${screens.toFixed(1)} telas`);
      }
    }
    const [joao, emma, lucas, noah, maria, ana] = players;

    // ── Host passa a coroa para a Emma, que devolve ──
    await button(host, 'players.options', { name: 'Emma' }).click();
    await button(host, 'lobby.makeHost').click();
    await button(emma, 'lobby.start').waitFor();
    emma.maySeeTheme = true;
    await sleep(3500);
    await shot(emma, '12-emma-virou-host', { fullPage: true });
    await button(emma, 'players.options', { name: 'João' }).click();
    await button(emma, 'lobby.makeHost').click();
    await button(host, 'lobby.start').waitFor();
    emma.maySeeTheme = false;
    step('a coroa passa e volta; quem recebe vê o lobby de host no próprio idioma');

    // ── Host muda configurações (temas só dele) ──
    await host.page.getByRole('button', { name: say(host, 'themes.button', { title: '§' }).split('§')[0] }).click();
    await see(host, 'themes.pickText');
    await button(host, 'themes.clear').click();
    for (const key of SEEN_CATEGORIES) {
      await host.page.getByRole('checkbox', { name: wordBank.categories.get(key).labels[host.lang] }).click();
    }
    await sleep(400);
    await shot(host, '13-lobby-temas');
    await button(host, 'themes.save', { n: 2 }).click();
    // a Maria já viu quase tudo de comida e animais: o lobby do host avisa
    await see(host, 'themes.freshFew', { count: 12 });
    players.forEach((p) => { p.watchTheme = true; });
    await radio(host, 'setup.modeSimilar').click();
    for (const p of players.slice(1)) await see(p, 'rules.similar');
    await sleep(500);
    await shotAll([emma, maria, ana], '14-lobby-regras', { fullPage: true });
    await shot(host, '14-lobby-host-config', { fullPage: true });

    // ═════════════ Jogo 1: modo texto, palavra parecida ═════════════
    await button(host, 'lobby.start').click();
    host.maySeeTheme = false;
    for (const p of players) await button(p, 'card.reveal').waitFor();
    setImpostor(lucas);
    await sleep(900);
    await shotAll([joao, emma], '20-carta-fechada');
    const openCards = async (impostor) => {
      for (const p of players) {
        await button(p, 'card.reveal').click();
        p.impostor = (await p.page.getByTestId('card-face').getAttribute('data-role')) === 'impostor';
        p.word = p.impostor ? null : (await p.page.getByTestId('card-word').textContent()).trim();
      }
      if (players.filter((p) => p.impostor).length !== 1 || !impostor.impostor) problems.push('o impostor não é quem o servidor definiu');
      const { entry } = roomNow().game;
      for (const p of players.filter((x) => !x.impostor)) {
        const expected = wordBank.textFor(entry, p.lang).word;
        if (p.word !== expected) problems.push(`[${p.device.key} ${p.lang}] carta "${p.word}", esperado "${expected}"`);
      }
      // a palavra aparece na tela e pode ter qualquer coisa: não conta como "outro idioma"
      const words = ['pt-BR', 'en'].flatMap((lang) => Object.values(wordBank.textFor(entry, lang)));
      players.forEach((p) => { p.ignore = [...DEVICES.map((d) => d.name), ...DEVICES.map((d) => d.name.toUpperCase()), ...words, ...Object.values(CLUES).flat()]; });
      if (!SEEN_SEED.freshCodes.has(entry.code)) problems.push(`sorteio usou uma palavra já vista: ${entry.word}`);
      return entry;
    };
    const usedCodes = new Set();
    const first = await openCards(lucas);
    usedCodes.add(first.code);
    await sleep(1100);
    await shotAll([joao, emma], '21-carta-inocente');
    await shot(lucas, '22-carta-impostor-parecida');
    step(`cada um vê a carta no próprio idioma ("${joao.word}" / "${emma.word}")`);
    // quatro confirmam; o host tenta começar mesmo assim
    for (const p of [joao, emma, lucas, noah]) await button(p, 'card.seen').click();
    await see(joao, 'card.waitingAll');
    await nothingMoves('cartas');
    await shotAll([joao, emma], '23-carta-aguardando');
    await button(host, 'card.startClues').click();
    await see(host, 'card.startAnywayTitle');
    await sleep(350);
    await shot(host, '24-comecar-mesmo-assim');
    await button(host, 'host.wait').click();
    await gone(host.page.getByRole('dialog'));
    for (const p of [maria, ana]) await button(p, 'card.seen').click();
    await host.page.getByText('6/6').waitFor();
    await nothingMoves('todos viram a carta');
    await button(host, 'card.startClues').click();

    // ── Pistas digitadas ──
    await see(host, 'clues.drawnOrder');
    await sleep(500);
    await shotAll([joao, emma], '25-pistas-abertura');
    const whoseTurn = () => {
      const room = roomNow();
      const id = room.currentTurnId;
      return id ? players.find((p) => p.device.name === room.players.get(id).nickname) : null;
    };
    for (let turn = 0; turn < 6; turn += 1) {
      const current = whoseTurn();
      const input = current.page.locator('#clue-input');
      await input.waitFor({ timeout: 8000 });
      if (turn === 0) {
        await nothingMoves('vez de quem dá a primeira pista', 3500);
        if (!current.impostor) {
          await input.fill(current.word.replace(/\s+/g, '').toLowerCase());
          await button(current, 'clues.send').click();
          await current.page.getByRole('alert').waitFor();
          await shot(current, '26-pista-bloqueada');
        }
      }
      if (turn === 2) {
        const byLang = (lang) => players.find((p) => p !== current && p.lang === lang);
        await shot(current, '27-pistas-minha-vez');
        await shotAll([byLang('pt-BR'), byLang('en')], '28-pistas-aguardando');
        if (current !== host) await shot(host, '28-pistas-host');
      }
      if (turn === 4) {
        // o host passa a vez de alguém (sem relógio, é a saída para quem travou)
        await host.page.getByRole('button', { name: current === host ? say(host, 'clues.skipMine') : say(host, 'clues.skipTurn', { name: current.device.name }) }).click();
      } else {
        await input.fill(CLUES.first[turn]);
        await button(current, 'clues.send').click();
      }
      await gone(input);
      await sleep(250);
    }
    await see(host, 'clues.allDone');
    await nothingMoves('fim das pistas');
    await shotAll([joao, emma, maria], '29-pistas-todas');
    step('pistas digitadas; o host passou uma vez; nada anda sozinho no fim');
    // mais uma volta, encerrada no meio pelo host
    await button(host, 'clues.anotherLap').click();
    await see(emma, 'clues.newLap');
    await sleep(400);
    await shot(emma, '30-outra-volta');
    await whoseTurn().page.locator('#clue-input').waitFor({ timeout: 8000 });
    await button(host, 'clues.endNow').click();
    await see(host, 'clues.endNowTitle');
    await sleep(350);
    await shot(host, '31-encerrar-pistas');
    await button(host, 'host.goAnyway').click();

    // ── Discussão no chat ──
    await see(host, 'discussion.title');
    const lines = ['🤔', 'delivery???', 'hahaha', '👀'];
    for (const [i, text] of lines.entries()) {
      const p = players[i];
      await p.page.getByRole('textbox', { name: say(p, 'chat.label') }).fill(text);
      await button(p, 'chat.send').click();
      await sleep(250);
    }
    await sleep(500);
    await shotAll([joao, emma, maria, ana], '32-discussao');

    // Reconexão: fecha a aba do Lucas e abre de novo (mesmo navegador/localStorage)
    await lucas.page.close();
    await seeText(host, say(host, 'notices.playerDropped', { avatar: '', name: 'Lucas' }).trim());
    lucas.page = await lucas.context.newPage();
    watchPage(lucas);
    await lucas.page.goto(url);
    await see(lucas, 'discussion.title');
    await sleep(600);
    await shot(lucas, '33-reconectou-na-discussao');
    // "Reconectando…" (Noah fica offline por um instante)
    await noah.context.setOffline(true);
    await see(noah, 'connection.reconnecting', {}, 25000);
    await shot(noah, '34-reconectando');
    await noah.context.setOffline(false);
    await noah.page.getByText(say(noah, 'connection.reconnecting')).waitFor({ state: 'hidden', timeout: 25000 });
    step('quem cai volta para a mesma fase');

    // Todo mundo pronto NÃO abre a votação: só o host abre
    for (const p of players.slice(1)) await button(p, 'discussion.ready').click();
    await see(host, 'discussion.allReady');
    await see(emma, 'discussion.readyCount', { n: 5, total: 5 });
    await nothingMoves('todos prontos na discussão');
    if (await emma.page.getByRole('button', { name: say(emma, 'discussion.openVoting') }).count()) problems.push('quem não é host vê o botão de abrir a votação');
    await shotAll([joao, emma], '35-discussao-prontos');
    await button(host, 'discussion.openVoting').click();

    // ── Votação ──
    const voteFor = async (voter, target) => {
      if (target === 'skip') await radio(voter, 'voting.skipLabel').click();
      else await voter.page.getByRole('radio', { name: new RegExp(`^${target.device.name}`) }).click();
      await voter.page.getByRole('button', { name: target === 'skip' ? say(voter, 'voting.confirmSkip') : say(voter, 'voting.voteFor', { name: target.device.name }), exact: target === 'skip' }).click();
      await see(voter, 'voting.confirmed');
    };
    await see(host, 'voting.title');
    await sleep(600);
    await shotAll([joao, emma, maria], '36-votacao');
    await joao.page.getByRole('radio', { name: /^Lucas/ }).click();
    await sleep(200);
    await shot(joao, '37-votacao-escolhido');
    await voteFor(joao, lucas);
    await shot(joao, '38-voto-confirmado');
    await voteFor(emma, lucas);
    await shot(emma, '38-voto-confirmado');
    // o host tenta revelar com gente faltando
    await host.page.getByRole('button', { name: say(host, 'voting.revealVotes', { n: 2, total: 6 }) }).click();
    await see(host, 'voting.closeTitle');
    await sleep(350);
    await shot(host, '39-revelar-faltando');
    await button(host, 'host.wait').click();
    await gone(host.page.getByRole('dialog'));
    await voteFor(lucas, joao);
    for (const p of [noah, maria, ana]) await voteFor(p, lucas);
    await see(host, 'voting.allVoted');
    await nothingMoves('todos votaram');
    await shot(host, '40-todos-votaram');
    step('6 de 6 votos e nada acontece até o host revelar');
    await host.page.getByRole('button', { name: say(host, 'voting.revealVotes', { n: 6, total: 6 }) }).click();
    await see(host, 'votes.wasIt');
    await sleep(700);
    await shotAll([joao, emma, maria], '41-votos-revelados');
    await nothingMoves('votos na tela', 4500);
    await button(host, 'votes.continue').click();

    // ── Última chance (modo texto) ──
    await see(lucas, 'lastChance.question');
    await sleep(500);
    await nothingMoves('última chance');
    await shot(lucas, '42-ultima-chance-impostor');
    await shotAll([joao, emma], '43-ultima-chance-grupo');
    await button(host, 'lastChance.noGuess').click();
    await see(host, 'lastChance.noGuessTitle');
    await sleep(350);
    await shot(host, '44-encerrar-sem-palpite');
    await button(host, 'lastChance.wait').click();
    await gone(host.page.getByRole('dialog'));
    await lucas.page.locator('#guess-input').fill(WRONG_GUESS);
    await button(lucas, 'lastChance.try').click();

    // ── Resultado ──
    players.forEach((p) => p.ignore.push(WRONG_GUESS));
    await see(host, 'result.suspense');
    // A tela cheia de VITÓRIA/DERROTA some sozinha em ~2 s: fotografa assim que aparece.
    const catchSplash = async (p, name) => {
      await p.page.getByRole('button', { name: say(p, 'result.continue'), exact: true }).waitFor({ timeout: 15000 });
      await sleep(350);
      await shot(p, name);
    };
    const splash = Promise.all([catchSplash(lucas, '46-splash-derrota'), catchSplash(emma, '46-splash-vitoria')]);
    await sleep(600);
    await shot(host, '45-resultado-suspense');
    await splash;
    await see(host, 'result.total', {}, 8000);
    for (const p of players) await gone(p.page.getByRole('button', { name: say(p, 'result.continue'), exact: true }));
    await sleep(1200);
    await shotAll([joao, emma, lucas, maria], '47-resultado', { fullPage: true });
    // imagem para compartilhar (no desktop vira download)
    const [download] = await Promise.all([
      maria.page.waitForEvent('download', { timeout: 10000 }),
      button(maria, 'result.share').click(),
    ]);
    const shareFile = join(OUT, `48-imagem-compartilhar-${maria.lang}.png`);
    await download.saveAs(shareFile);
    shots.push(shareFile);
    await nothingMoves('resultado', 3000);
    step('grupo pega o impostor, palpite errado, resultado nos dois idiomas');

    // ═════════════ Lobby → "Estamos em chamada" ═════════════
    await button(host, 'result.toLobby').click();
    await see(host, 'setup.title');
    host.maySeeTheme = true;
    await see(host, 'themes.freshFew', { count: 11 }); // a palavra do jogo 1 já conta como vista
    // Ajustes: o aparelho lembra as palavras que viu
    await button(host, 'prefs.title').click();
    await dialog(host, 'prefs.title').waitFor();
    await sleep(500);
    await shot(host, '49-ajustes-palavras');
    await button(host, 'prefs.close').click();
    await gone(dialog(host, 'prefs.title'));
    await radio(host, 'setup.playCall').click();
    await radio(host, 'setup.modeNoWord').click();
    await radio(host, 'setup.hintLetters').click();
    await button(host, 'setup.more').click();
    await radio(host, 'setup.votesSecret').click();
    await host.page.getByRole('radio', { name: say(host, 'setup.matchPoints', { points: 10 }), exact: true }).click();
    for (const p of players.slice(1)) {
      await see(p, 'rules.call');
      await see(p, 'rules.match', { points: 10 });
      await see(p, 'rules.letters');
    }
    await sleep(700);
    await shot(host, '50-lobby-chamada-host', { fullPage: true });
    await shotAll([emma, maria, ana], '50-lobby-chamada-regras', { fullPage: true });

    // ═════════════ Jogo 2: em chamada, votos secretos ═════════════
    const startGame = async (impostor, from) => {
      await button(host, from).click();
      host.maySeeTheme = false;
      for (const p of players) await button(p, 'card.reveal').waitFor();
      setImpostor(impostor);
      await sleep(700);
      const entry = await openCards(impostor);
      if (usedCodes.has(entry.code)) problems.push(`palavra repetida: ${entry.word}`);
      usedCodes.add(entry.code);
      await sleep(700);
    };
    const callLap = async ({ onTurn } = {}) => {
      for (let turn = 0; turn < 6; turn += 1) {
        const current = whoseTurn();
        const spoken = button(current, 'clues.iveSpoken');
        await spoken.waitFor({ timeout: 8000 });
        for (const p of players) {
          if (await p.page.locator('#clue-input').count()) problems.push(`[${p.device.key}] campo de texto no modo chamada`);
          if (p !== current && await button(p, 'clues.iveSpoken').count()) problems.push(`[${p.device.key}] botão "Já falei" fora da vez`);
        }
        await onTurn?.(current, turn);
        await spoken.click();
        await gone(spoken);
        await sleep(150);
      }
      await see(host, 'clues.allDoneCall');
    };
    await startGame(emma, 'lobby.start');
    await shot(emma, '51-carta-impostor-letras');
    await shot(ana, '51-carta-inocente');
    for (const p of players) await button(p, 'card.seen').click();
    await button(host, 'card.startClues').click();
    await callLap({
      onTurn: async (current, turn) => {
        await sleep(300);
        await shot(current, '52-chamada-minha-vez');
        if (turn === 1) {
          await nothingMoves('chamada: vez de alguém', 3000);
          await shotAll(players.filter((p) => p !== current).slice(0, 3), '53-chamada-ouvindo');
          if (current !== host) await shot(host, '53-chamada-host');
        }
      },
    });
    await nothingMoves('chamada: todos falaram');
    await shotAll([joao, emma, ana], '54-chamada-todos-falaram');
    step('modo chamada: só o botão "Já falei", na vez certa, sem campo de texto');
    // troca de idioma no meio do jogo: só o aparelho de quem trocou muda (carta inclusive)
    const wasLang = ana.lang;
    const newLang = wasLang === 'en' ? 'pt-BR' : 'en';
    await button(ana, 'prefs.title').click();
    await ana.page.getByRole('dialog').getByRole('radio', { name: newLang === 'en' ? 'English' : 'Português' }).click();
    ana.lang = newLang;
    await sleep(400);
    await shot(ana, '55-troca-idioma-no-jogo');
    await button(ana, 'prefs.close').click();
    await button(ana, 'topbar.myCard').click();
    await seeText(ana, wordBank.textFor(roomNow().game.entry, newLang).word);
    await sleep(300);
    await shot(ana, '55-carta-no-novo-idioma');
    await button(ana, 'topbar.hide').click();
    await see(joao, 'clues.allDoneCall');
    await button(ana, 'prefs.title').click();
    await ana.page.getByRole('dialog').getByRole('radio', { name: wasLang === 'en' ? 'English' : 'Português' }).click();
    ana.lang = wasLang;
    await button(ana, 'prefs.close').click();
    await gone(ana.page.getByRole('dialog'));
    step('trocar o idioma no meio do jogo muda só aquele aparelho, com a palavra junto');

    await button(host, 'clues.toDiscussion').click();
    await see(host, 'discussion.callTitle');
    await joao.page.getByRole('button', { name: say(joao, 'discussion.playerLabelTap', { name: 'Emma', status: say(joao, 'discussion.statusTalking') }) }).click();
    for (const [p, emoji] of [[emma, '😂'], [lucas, '🤨'], [noah, '😱'], [ana, '🤡']]) await button(p, 'reactions.with', { emoji }).click();
    await sleep(700);
    await shotAll([joao, emma, maria, ana], '56-chamada-discussao');

    // O host pula a votação inteira
    await button(host, 'discussion.skipVoting').click();
    await see(host, 'discussion.skipTitle');
    await sleep(350);
    await shot(host, '57-pular-votacao');
    await dialog(host, 'discussion.skipTitle').getByRole('button', { name: say(host, 'discussion.skipVoting') }).click();
    for (const p of players) await see(p, 'roundEnd.hostSkipped');
    await sleep(900);
    await shotAll([joao, emma, maria, ana], '58-fim-de-rodada-sem-votacao');
    await nothingMoves('fim da rodada', 4000);
    if (await button(emma, 'roundEnd.another').count()) problems.push('quem não é host vê os botões de fim de rodada');
    await button(host, 'roundEnd.another').click();
    step('host pula a votação → fim da rodada → só ele escolhe outra rodada');

    // Rodada 2: "pular" vence na votação secreta
    await see(emma, 'clues.newRound');
    await sleep(300);
    await shotAll([joao, emma], '59-rodada-2-abertura');
    await callLap();
    await button(host, 'clues.toDiscussion').click();
    await button(host, 'discussion.openVoting').click();
    await see(host, 'voting.title');
    await radio(emma, 'voting.skipLabel').click();
    await sleep(300);
    await shot(emma, '60-chamada-votacao');
    await shot(joao, '60-chamada-votacao');
    for (const [voter, target] of [[joao, 'skip'], [emma, 'skip'], [lucas, 'skip'], [noah, joao], [maria, emma], [ana, 'skip']]) await voteFor(voter, target);
    await host.page.getByRole('button', { name: say(host, 'voting.revealVotes', { n: 6, total: 6 }) }).click();
    await see(host, 'votes.skippedText');
    await sleep(900);
    await shotAll([joao, emma], '61-votos-secretos-pularam');
    await button(host, 'votes.continue').click();
    await see(host, 'roundEnd.skipped');
    await sleep(900);
    await shotAll([joao, emma], '62-ninguem-saiu');
    await button(host, 'roundEnd.another').click();

    // Rodada 3: empate com o "pular"; o host pula a votação no meio na rodada 4 e encerra o jogo
    await callLap();
    await button(host, 'clues.toDiscussion').click();
    await button(host, 'discussion.openVoting').click();
    for (const [voter, target] of [[joao, 'skip'], [emma, joao], [lucas, joao], [noah, joao], [maria, 'skip'], [ana, 'skip']]) await voteFor(voter, target);
    await host.page.getByRole('button', { name: say(host, 'voting.revealVotes', { n: 6, total: 6 }) }).click();
    await see(host, 'votes.tieSkipText');
    await button(host, 'votes.continue').click();
    await see(host, 'roundEnd.tie');
    await sleep(900);
    await shotAll([joao, emma], '63-empate-com-pular');
    await button(host, 'roundEnd.another').click();
    await callLap();
    await button(host, 'clues.toDiscussion').click();
    await button(host, 'discussion.openVoting').click();
    await voteFor(noah, emma);
    await button(host, 'discussion.skipVoting').click();
    await see(host, 'discussion.skipTextVoting');
    await dialog(host, 'discussion.skipTitle').getByRole('button', { name: say(host, 'discussion.skipVoting') }).click();
    await see(host, 'roundEnd.endHelpEscaped');
    await button(host, 'roundEnd.end').click();
    await see(emma, 'result.escapedEnded', {}, 12000);
    for (const p of players) await gone(p.page.getByRole('button', { name: say(p, 'result.continue'), exact: true }), 12000);
    await sleep(900);
    await shotAll([joao, emma], '64-jogo-encerrado-escapou', { fullPage: true });
    step('4 rodadas com a mesma palavra; host encerra e o impostor que passou por votação escapa');

    // ═════════════ Jogo 3: ninguém votou → sem vencedor ═════════════
    await startGame(maria, 'result.newGame');
    await button(host, 'card.seen').click();
    await button(host, 'card.startClues').click();
    await button(host, 'host.goAnyway').click();
    await whoseTurn().page.getByRole('button', { name: say(whoseTurn(), 'clues.iveSpoken') }).waitFor({ timeout: 8000 });
    await button(host, 'clues.endNow').click();
    await button(host, 'host.goAnyway').click();
    await button(host, 'discussion.skipVoting').click();
    await dialog(host, 'discussion.skipTitle').getByRole('button', { name: say(host, 'discussion.skipVoting') }).click();
    await see(host, 'roundEnd.endHelpNoPoints');
    await button(host, 'roundEnd.end').click();
    await see(host, 'result.endedText', {}, 12000);
    await sleep(900);
    await shotAll([joao, emma, maria], '65-jogo-encerrado-sem-votacao', { fullPage: true });
    step('host encerra sem nenhuma votação: ninguém pontua');

    // ═════════════ Jogo 4: palpite falado na chamada, o host marca ═════════════
    await startGame(noah, 'result.newGame');
    await button(host, 'card.seen').click();
    await button(host, 'card.startClues').click();
    await button(host, 'host.goAnyway').click();
    await callLap();
    await button(host, 'clues.toDiscussion').click();
    await button(host, 'discussion.openVoting').click();
    for (const p of players) await voteFor(p, p === noah ? ana : noah);
    await host.page.getByRole('button', { name: say(host, 'voting.revealVotes', { n: 6, total: 6 }) }).click();
    await see(host, 'votes.wasIt');
    await sleep(700);
    await shotAll([joao, emma], '66-votos-secretos-eliminado');
    await button(host, 'votes.continue').click();
    await see(noah, 'lastChance.sayIt');
    await sleep(600);
    await shotAll([noah, joao, emma], '67-palpite-na-chamada');
    await nothingMoves('palpite falado');
    await button(host, 'lastChance.right').click();
    await see(host, 'result.spokenRight', {}, 12000);
    for (const p of players) await gone(p.page.getByRole('button', { name: say(p, 'result.continue'), exact: true }), 12000);
    await sleep(900);
    await shotAll([joao, noah], '68-palpite-certo', { fullPage: true });
    step('em chamada o impostor fala o palpite e o host marca');

    // ═════════════ Jogo 5: host impostor, passar a coroa e cancelar ═════════════
    await startGame(joao, 'result.newGame');
    for (const p of [joao, emma]) await button(p, 'card.seen').click();
    await sleep(700);
    await shot(joao, '69-host-impostor');
    await button(host, 'topbar.leave').click();
    await sleep(400);
    await shot(host, '70-cancelar-ou-sair');
    await button(host, 'topbar.passHost').click();
    await see(host, 'topbar.passHostText');
    await sleep(400);
    await shot(host, '71-passar-a-coroa');
    await dialog(host, 'topbar.passHostTitle').getByRole('button', { name: 'Emma' }).click();
    await button(emma, 'card.startClues').waitFor();
    await sleep(500);
    await shot(emma, '72-novo-host-no-jogo');
    await button(emma, 'topbar.leave').click();
    await button(emma, 'topbar.cancelGame').click();
    await see(emma, 'setup.title');
    await seeText(joao, say(joao, 'notices.hostCancelled', { avatar: '', name: 'Emma' }).trim());
    await shot(joao, '73-jogo-cancelado');
    step('host passa a coroa no meio do jogo e a nova host cancela');

    // ── Pacotes de rede: o tema nunca chega a quem não é host (nem ao host durante o jogo) ──
    for (const p of players) {
      const themed = p.frames.filter((f) => !f.startsWith('42["server:meta"') && SEEN_CATEGORIES.some((k) => f.includes(`"${k}"`)));
      const outside = themed.filter((f) => !(f.includes('"phase":"lobby"') && f.includes('"isHost":true')));
      if (outside.length) problems.push(`[${p.device.key}] ${outside.length} pacote(s) com o tema fora do lobby do host: ${outside[0].slice(0, 160)}`);
      if (![joao, emma].includes(p) && themed.length) problems.push(`[${p.device.key}] recebeu o tema sem nunca ser host`);
      if (p.frames.some((f) => /"category"|"emoji"/.test(f) && !f.startsWith('42["server:meta"') && !f.includes('"reaction'))) problems.push(`[${p.device.key}] pacote com campo de categoria`);
    }
    step(`tema conferido em ${players.reduce((n, p) => n + p.frames.length, 0)} pacotes de rede`);

    // ── Console ──
    for (const p of players) {
      const relevant = p.logs.filter((l) => !/ERR_INTERNET_DISCONNECTED|net::ERR|WebSocket connection|Failed to load resource/.test(l));
      if (relevant.length) problems.push(`[${p.device.key}] console: ${relevant.join(' | ')}`);
    }
  } catch (err) {
    // Em caso de falha, salva o que cada jogador estava vendo para facilitar o diagnóstico.
    for (const p of players) {
      await p.page.screenshot({ path: join(OUT, `FALHA--${p.device.key}.png`) }).catch(() => {});
      if (p.logs.length) console.error(`[${p.device.key}] console:\n  ${p.logs.slice(-8).join('\n  ')}`);
    }
    if (problems.length) console.error(`Problemas antes da falha:\n  ${problems.join('\n  ')}`);
    throw err;
  } finally {
    await browser.close();
    await server.close();
  }

  // ── Sessão expirada (servidor com TTL curtíssimo) ──
  const shortServer = createGameServer({ ttlMs: 1500 });
  const shortPort = await listen(shortServer, 0);
  const browser2 = await chromium.launch({ executablePath: executablePath() });
  try {
    for (const device of [DEVICES[0], DEVICES[1]]) {
      const p = await openPlayer(browser2, device, `http://127.0.0.1:${shortPort}`);
      await p.page.getByLabel(say(p, 'home.nickname')).fill('Zzz');
      await button(p, 'home.create').click();
      await see(p, 'lobby.code');
      await see(p, 'fatal.ROOM_EXPIRED.title', {}, 15000);
      await sleep(500);
      await shot(p, '80-sessao-expirada');
    }
  } finally {
    await browser2.close();
    await shortServer.close();
  }

  await hardCorners();
  report();
}

function report() {
  console.log(`\n📸 ${shots.length} screenshots em ${OUT}`);
  if (problems.length) {
    console.log(`\n⚠️  ${problems.length} problema(s) encontrados:`);
    problems.forEach((p) => console.log(`  - ${p}`));
    process.exitCode = 1;
  } else {
    console.log(`✅ ${steps.length} etapas OK: sem erro de console, scroll horizontal, alvo pequeno, texto no idioma errado, fase andando sozinha ou tema à mostra.`);
  }
}

main().catch((err) => {
  console.error('❌ Teste visual falhou:', err);
  process.exit(1);
});
