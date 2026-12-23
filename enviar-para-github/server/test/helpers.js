// Utilitários de teste: sobe um servidor isolado e cria "jogadores" robôs
// usando socket.io-client (exatamente o mesmo protocolo do navegador).

import { randomBytes } from 'node:crypto';
import { io as ioClient } from 'socket.io-client';

export function setTestEnv(overrides = {}) {
  const defaults = {
    HOST_GRACE_MS: '400',
    LOG_LEVEL: 'silent',
    MAX_CONNECTIONS_PER_IP: '1000',
    NODE_ENV: 'test',
    CLIENT_DIST: '/nonexistent',
  };
  for (const [k, v] of Object.entries({ ...defaults, ...overrides })) {
    if (process.env[k] === undefined || overrides[k] !== undefined) process.env[k] = v;
  }
}

// Vale para qualquer teste que importe os helpers (importe-os ANTES de ../src/…: a
// configuração do servidor é lida uma vez só, na primeira importação).
setTestEnv();

export async function startServer(options = {}) {
  const { createGameServer, listen } = await import('../src/app.js');
  const server = createGameServer(options);
  const port = await listen(server, 0);
  return { ...server, url: `http://127.0.0.1:${port}`, port };
}

// Versão do protocolo que os robôs "falam" (a mesma do cliente atual).
export const PROTOCOL = 4;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const newClientId = () => randomBytes(16).toString('base64url');

export class Bot {
  constructor(url, nickname, { clientId = newClientId(), avatar, lang, protocol = PROTOCOL } = {}) {
    this.url = url;
    this.nickname = nickname;
    this.clientId = clientId;
    this.avatar = avatar;
    this.lang = lang; // undefined = o servidor usa português
    this.protocol = protocol;
    this.state = null;
    this.chat = [];
    this.notices = [];
    this.closed = null;
    this.replaced = false;
    this.meta = null;
    this.received = []; // todos os eventos recebidos (para checar vazamentos)
    this.waiters = new Set();
    this.connect().catch(() => {});
  }

  connect() {
    const auth = this.protocol === null ? {} : { protocol: this.protocol };
    this.socket = ioClient(this.url, { transports: ['websocket'], forceNew: true, reconnection: false, auth });
    this.socket.onAny((event, payload) => {
      this.received.push({ event, payload, phase: this.state?.phase });
      queueMicrotask(() => this.flush()); // eventos sem handler próprio (ex.: reações) também liberam esperas
    });
    this.socket.on('server:meta', (m) => { this.meta = m; });
    this.socket.on('room:state', (s) => {
      this.state = s;
      this.flush();
    });
    this.socket.on('chat:message', (m) => {
      this.chat.push(m);
      this.flush();
    });
    this.socket.on('chat:history', (h) => { this.chat = [...h]; });
    this.socket.on('chat:reset', () => { this.chat = []; });
    this.socket.on('notice', (n) => {
      this.notices.push(n);
      this.flush();
    });
    this.socket.on('room:closed', (c) => {
      this.closed = c;
      this.flush();
    });
    this.socket.on('session:replaced', () => {
      this.replaced = true;
      this.flush();
    });
    this.socket.on('disconnect', () => this.flush());
    return new Promise((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
    });
  }

  ready() {
    if (this.socket.connected) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
    });
  }

  flush() {
    for (const w of [...this.waiters]) {
      let ok = false;
      try {
        ok = w.predicate(this);
      } catch {
        ok = false;
      }
      if (ok) {
        this.waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(this.state);
      }
    }
  }

  /** Espera até `predicate(bot)` ser verdadeiro. */
  waitFor(predicate, { timeout = 6000, label = 'condição' } = {}) {
    try {
      if (predicate(this)) return Promise.resolve(this.state);
    } catch {
      /* continua esperando */
    }
    return new Promise((resolve, reject) => {
      const w = { predicate, resolve };
      w.timer = setTimeout(() => {
        this.waiters.delete(w);
        reject(new Error(`[${this.nickname}] timeout esperando ${label} (fase atual: ${this.state?.phase})`));
      }, timeout);
      this.waiters.add(w);
    });
  }

  waitPhase(phase, opts = {}) {
    return this.waitFor((b) => b.state?.phase === phase, { label: `fase ${phase}`, ...opts });
  }

  async request(event, payload) {
    await this.ready();
    const args = payload === undefined ? [event] : [event, payload];
    return this.socket.timeout(4000).emitWithAck(...args);
  }

  create() {
    return this.request('room:create', {
      clientId: this.clientId, nickname: this.nickname, avatar: this.avatar, lang: this.lang,
    });
  }

  join(code, nickname = this.nickname) {
    return this.request('room:join', {
      clientId: this.clientId, code, nickname, avatar: this.avatar, lang: this.lang,
    });
  }

  resume(code) {
    return this.request('room:resume', { clientId: this.clientId, code, lang: this.lang });
  }

  get id() {
    return this.state?.you?.id;
  }

  get card() {
    return this.state?.you?.card;
  }

  disconnect() {
    this.socket.disconnect();
  }

  /** Simula fechar e reabrir o navegador: nova conexão, mesmo clientId. */
  async reconnect() {
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.chat = [];
    await this.connect();
  }

  close() {
    this.socket.removeAllListeners();
    this.socket.disconnect();
    for (const w of this.waiters) clearTimeout(w.timer);
    this.waiters.clear();
  }
}

/** Cria uma sala com N jogadores. `langs` = idioma de cada um. Retorna { host, bots, code }. */
export async function createRoomWith(url, count, { names, langs = [] } = {}) {
  const list = names || Array.from({ length: count }, (_, i) => `Jogador${i + 1}`);
  const bots = list.map((n, i) => new Bot(url, n, { lang: langs[i] }));
  await Promise.all(bots.map((b) => b.ready()));
  const created = await bots[0].create();
  if (!created.ok) throw new Error(`create falhou: ${created.code}`);
  for (const b of bots.slice(1)) {
    const res = await b.join(created.code);
    if (!res.ok) throw new Error(`join falhou (${b.nickname}): ${res.code}`);
  }
  await Promise.all(bots.map((b) => b.waitFor((x) => x.state?.players.length === count, { label: `${count} jogadores` })));
  return { host: bots[0], bots, code: created.code };
}

export const everyone = (bots, fn) => Promise.all(bots.map(fn));

/** Quem é o host agora. */
export const hostOf = (bots) => bots.find((b) => b.state?.you?.isHost && b.socket.connected) || bots[0];

/** Os robôs são mais rápidos que gente: se esbarrarem no limite de ações por segundo, esperam. */
export async function patiently(bot, event, payload) {
  for (;;) {
    const res = await bot.request(event, payload);
    if (res.code !== 'RATE_LIMITED') return res;
    await sleep(250);
  }
}

/** Ação do host que TEM que ser aceita. Espera o host chegar em `phase` (se informada). */
export async function hostDoes(bots, event, { payload, phase } = {}) {
  const host = hostOf(bots);
  const res = await patiently(host, event, payload);
  if (!res.ok) throw new Error(`host não conseguiu ${event}: ${res.code}`);
  if (phase) await host.waitPhase(phase);
  return host;
}

/** Joga UMA volta de pistas (digitada ou falada). Termina com todo mundo tendo tido a vez. */
export async function playLap(bots, { skip = new Set(), clueFor } = {}) {
  const host = hostOf(bots);
  await host.waitPhase('clues');
  const { pass, round } = host.state.game;
  let guard = 0;
  while (host.state.phase === 'clues' && !host.state.game.cluesDone && guard < 20) {
    guard += 1;
    const { currentTurnId: turnId, turnIndex, playMode } = host.state.game;
    const bot = bots.find((b) => b.id === turnId);
    if (!bot || skip.has(bot.nickname)) {
      await hostDoes(bots, 'clue:skipTurn', { payload: { playerId: turnId } });
    } else {
      const res = playMode === 'call'
        ? await patiently(bot, 'clue:spoken')
        : await patiently(bot, 'clue:submit', { text: clueFor ? clueFor(bot, round) : `dica${pass}x${bot.nickname.toLowerCase()}` });
      if (!res.ok) throw new Error(`pista recusada (${bot.nickname}): ${res.code}`);
    }
    await host.waitFor(
      (b) => b.state.phase !== 'clues' || b.state.game.cluesDone || b.state.game.turnIndex !== turnIndex,
      { label: 'próxima vez' },
    );
  }
}

/** Joga todas as voltas de pistas configuradas e o host abre a discussão. */
export async function playClueRound(bots, options = {}) {
  const host = hostOf(bots);
  await playLap(bots, options);
  while (host.state.game.passInRound < host.state.game.clueRounds) {
    const { pass } = host.state.game;
    await hostDoes(bots, 'clues:anotherLap');
    await host.waitFor((b) => b.state.game.pass === pass + 1, { label: 'outra volta' });
    await playLap(bots, options);
  }
  await hostDoes(bots, 'clues:startDiscussion', { phase: 'discussion' });
}

/** Todos marcam "pronto" e o host abre a votação. */
export async function finishDiscussion(bots) {
  await everyone(bots, (b) => b.waitPhase('discussion'));
  for (const b of bots) await patiently(b, 'discussion:ready');
  await hostDoes(bots, 'discussion:startVoting', { phase: 'voting' });
}

/** Alvo especial para `vote()`: o jogador pula o voto. */
export const SKIP = Symbol('pular');

/** Vota conforme `plan` (nickname -> nickname alvo ou SKIP). `pool` = onde procurar os alvos. */
export async function vote(bots, plan, pool = bots) {
  await everyone(bots, (b) => b.waitPhase('voting'));
  const byNick = Object.fromEntries([...pool, ...bots].map((b) => [b.nickname, b]));
  for (const voter of Reflect.ownKeys(plan)) {
    const target = plan[voter];
    const res = target === SKIP
      ? await patiently(byNick[voter], 'vote:skip')
      : await patiently(byNick[voter], 'vote:cast', { targetId: byNick[target].id });
    if (!res.ok) throw new Error(`voto recusado (${voter}->${String(target)}): ${res.code}`);
  }
}

/** O host encerra a votação e os votos aparecem. Retorna o registro da votação. */
export async function closeVoting(bots) {
  const host = await hostDoes(bots, 'voting:close', { phase: 'voteReveal' });
  return host.state.game.voteHistory.at(-1);
}

/** O host segue em frente depois dos votos (última chance, resultado ou fim de rodada). */
export async function continueAfterVotes(bots, phase) {
  await hostDoes(bots, 'voteReveal:continue', { phase });
}

/** Votação completa: todos votam, o host revela e segue em frente. */
export async function voteAndContinue(bots, plan, phase) {
  await vote(bots, plan);
  const record = await closeVoting(bots);
  await continueAfterVotes(bots, phase);
  return record;
}

/** Plano de votos: todo mundo vota no alvo; o alvo vota em outra pessoa. */
export function everyoneVotes(bots, target) {
  const other = bots.find((b) => b !== target);
  return Object.fromEntries(bots.map((b) => [b.nickname, b === target ? other.nickname : target.nickname]));
}

export function roles(bots) {
  const impostors = bots.filter((b) => b.card?.role === 'impostor');
  const innocents = bots.filter((b) => b.card?.role === 'innocent');
  return { impostors, innocents, impostor: impostors[0] };
}

/** Começa a partida e distribui as cartas (fica na fase "reveal"). Retorna a palavra secreta. */
export async function dealCards(bots) {
  const host = hostOf(bots);
  if (host.state.phase === 'lobby' || host.state.phase === 'result') {
    const res = await patiently(host, 'game:start');
    if (!res.ok) throw new Error(`start falhou: ${res.code}`);
  }
  await everyone(bots, (b) => b.waitFor((x) => x.state?.phase === 'reveal' && x.state.you.card, { label: 'carta' }));
  return bots.find((b) => b.card.role === 'innocent').card.word;
}

/** Cartas distribuídas, todos viram e o host começa as pistas. Retorna a palavra secreta. */
export async function startAndReveal(bots) {
  const secret = await dealCards(bots);
  for (const b of bots) await patiently(b, 'card:seen');
  await hostDoes(bots, 'reveal:startClues');
  await everyone(bots, (b) => b.waitPhase('clues'));
  return secret;
}
