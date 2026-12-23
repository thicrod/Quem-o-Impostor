// Máquina de estados de uma sala. É a ÚNICA fonte da verdade do jogo:
// quem é impostor, qual a palavra, de quem é a vez, votos e pontos.
// O cliente só recebe uma "visão" filtrada (viewFor) do que pode saber.
//
// Não existe cronômetro nem avanço automático: toda troca de fase é uma ação do
// host (métodos que começam com requireHost). Os jogadores só fazem a parte deles
// — ver a carta, dar a pista, votar — e o jogo espera o host seguir em frente.
//
// Erros e avisos saem como código + dados; o texto, no idioma de cada jogador,
// é escrito pelo cliente (client/src/i18n).

import { randomBytes, randomInt } from 'node:crypto';
import {
  AVATARS, DEFAULT_SETTINGS, ENV, LIMITS, MAX_CATEGORIES_SELECTED, RANDOM_CATEGORY, SCORING,
  SEAT_COLORS, SEEN_PER_PLAYER, SEEN_PER_ROOM, SETTINGS_OPTIONS, SKIP_VOTE,
} from './config.js';
import { WORD_CODE_LENGTH, WORD_CODE_REGEX } from './wordCode.js';
import {
  isCorrectGuess, nicknameKey, sanitizeText, validateClue, validateNickname, wordShape,
} from './text.js';

/** Ação recusada. `params` completa a frase no cliente (números, nomes, `detail`). */
export class GameError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.code = code;
    this.params = params;
  }
}

export const PHASES = Object.freeze({
  LOBBY: 'lobby',
  REVEAL: 'reveal',
  CLUES: 'clues',
  DISCUSSION: 'discussion',
  VOTING: 'voting',
  VOTE_REVEAL: 'voteReveal',
  ROUND_END: 'roundEnd', // ninguém saiu: o host escolhe outra rodada ou encerrar o jogo
  LAST_CHANCE: 'lastChance',
  RESULT: 'result',
});

const IN_GAME = new Set([
  PHASES.REVEAL, PHASES.CLUES, PHASES.DISCUSSION, PHASES.VOTING,
  PHASES.VOTE_REVEAL, PHASES.ROUND_END, PHASES.LAST_CHANCE,
]);

const newId = () => randomBytes(6).toString('hex');
const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const emptyStats = () => ({
  wins: 0, rounds: 0, timesImpostor: 0, impostorsFound: 0, escapes: 0, steals: 0, matchesWon: 0,
  framed: 0, // inocente eliminado pelo grupo ("bode expiatório")
});

export class Room {
  /**
   * @param {string} code
   * @param {{ wordBank: any, hooks?: { onState?: Function, onEvent?: Function, onEmpty?: Function } }} deps
   */
  constructor(code, { wordBank, hooks = {} }) {
    this.code = code;
    this.wordBank = wordBank;
    this.hooks = hooks;
    this.players = new Map();
    this.hostId = null;
    this.ownerId = null; // de quem é a coroa: quem criou a sala ou a recebeu de propósito (ver returnCrown)
    this.settings = { ...DEFAULT_SETTINGS, categories: wordBank.normalizeKeys(DEFAULT_SETTINGS.categories) };
    this.matchOver = false; // alguém atingiu a pontuação-alvo
    this.phase = PHASES.LOBBY;
    this.game = null;
    this.gameCounter = 0;
    this.joinCounter = 0;
    this.usedWords = new Set();
    this.banned = new Set(); // clientIds removidos pelo host enquanto estavam online (não podem voltar)
    this.seenWords = new Set(); // códigos de palavras que alguém do grupo já viu (ver wordCode.js)
    this.chat = [];
    this.hostTimer = null; // espera o host desconectado voltar (única espera do servidor)
    this.createdAt = Date.now();
    this.lastActivity = Date.now();
    this.closed = false;
    this.broadcastQueued = false;
  }

  // ───────────────────────── utilidades ─────────────────────────

  touch() {
    this.lastActivity = Date.now();
  }

  get size() {
    return this.players.size;
  }

  get inGame() {
    return IN_GAME.has(this.phase);
  }

  orderedPlayers() {
    return [...this.players.values()].sort((a, b) => a.joinOrder - b.joinOrder);
  }

  connectedPlayers() {
    return this.orderedPlayers().filter((p) => p.connected);
  }

  findByClientId(clientId) {
    for (const p of this.players.values()) if (p.clientId === clientId) return p;
    return null;
  }

  requirePlayer(playerId) {
    const p = this.players.get(playerId);
    if (!p) throw new GameError('NOT_IN_ROOM');
    return p;
  }

  requireHost(playerId) {
    this.requirePlayer(playerId);
    if (this.hostId !== playerId) throw new GameError('NOT_HOST');
  }

  requirePhase(...phases) {
    if (!phases.includes(this.phase)) throw new GameError('WRONG_PHASE');
  }

  isParticipant(playerId) {
    return Boolean(this.game?.participants.includes(playerId));
  }

  requireParticipant(playerId) {
    this.requirePlayer(playerId);
    if (!this.isParticipant(playerId)) throw new GameError('SPECTATOR');
  }

  connectedParticipants() {
    if (!this.game) return [];
    return this.game.participants.filter((id) => this.players.get(id)?.connected);
  }

  /** Aviso rápido (toast) para a sala toda. O texto de cada `code` está no cliente. */
  notice(kind, code, params = {}) {
    this.hooks.onEvent?.(this, 'notice', { kind, code, params });
  }

  noticeAbout(kind, code, player) {
    this.notice(kind, code, { avatar: player.avatar, name: player.nickname });
  }

  broadcast() {
    if (this.broadcastQueued || this.closed) return;
    this.broadcastQueued = true;
    // Junta várias mudanças do mesmo "tick" em um único envio.
    queueMicrotask(() => {
      this.broadcastQueued = false;
      if (!this.closed) this.hooks.onState?.(this);
    });
  }

  destroy() {
    this.closed = true;
    if (this.hostTimer) clearTimeout(this.hostTimer);
    this.hostTimer = null;
  }

  // ───────────────────────── jogadores ─────────────────────────

  addPlayer({ clientId, nickname, avatar, socketId, lang }) {
    if (this.findByClientId(clientId)) throw new GameError('ALREADY_IN_ROOM');
    if (this.banned.has(clientId)) throw new GameError('KICKED');
    const nick = validateNickname(nickname);
    if (!nick.ok) throw new GameError(nick.code, nick.params);
    if (this.players.size >= LIMITS.MAX_PLAYERS) this.evictStalePlayer();
    if (this.players.size >= LIMITS.MAX_PLAYERS) throw new GameError('ROOM_FULL', { max: LIMITS.MAX_PLAYERS });
    const key = nicknameKey(nick.nickname);
    for (const p of this.players.values()) {
      if (p.nickKey === key) throw new GameError('NICK_TAKEN');
    }
    const takenAvatars = new Set([...this.players.values()].map((p) => p.avatar));
    const chosenAvatar = AVATARS.includes(avatar) && !takenAvatars.has(avatar)
      ? avatar
      : AVATARS.find((a) => !takenAvatars.has(a));
    const takenColors = new Set([...this.players.values()].map((p) => p.color));
    const player = {
      id: newId(),
      clientId,
      nickname: nick.nickname,
      nickKey: key,
      avatar: chosenAvatar,
      color: SEAT_COLORS.find((c) => !takenColors.has(c)) || SEAT_COLORS[0],
      lang: this.wordBank.normalizeLang(lang), // idioma da palavra secreta (só deste jogador)
      connected: true,
      socketId,
      disconnectedAt: null,
      joinOrder: this.joinCounter += 1,
      score: 0,
      stats: emptyStats(),
    };
    this.players.set(player.id, player);
    if (!this.hostId) {
      this.hostId = player.id;
      this.ownerId = player.id;
    }
    this.touch();
    if (this.players.size > 1) this.noticeAbout('join', 'playerJoined', player);
    this.broadcast();
    return player;
  }

  /** Sala cheia? Libera a vaga de quem está desconectado há muito tempo. */
  evictStalePlayer() {
    const now = Date.now();
    const candidates = this.orderedPlayers()
      .filter((p) => !p.connected && now - p.disconnectedAt > LIMITS.STALE_PLAYER_MS)
      .filter((p) => !this.inGame || !this.isParticipant(p.id))
      .sort((a, b) => a.disconnectedAt - b.disconnectedAt);
    if (candidates[0]) this.removePlayer(candidates[0].id, { reason: 'stale' });
  }

  reconnect(player, socketId, lang) {
    player.connected = true;
    player.socketId = socketId;
    player.disconnectedAt = null;
    if (lang) player.lang = this.wordBank.normalizeLang(lang);
    this.touch();
    if (player.id === this.hostId && this.hostTimer) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
    this.noticeAbout('reconnect', 'playerBack', player);
    if (player.id === this.ownerId && player.id !== this.hostId) this.returnCrown(player);
    this.ensureConnectedHost();
    this.broadcast();
  }

  /** Cada jogador escolhe o próprio idioma, a qualquer momento. */
  setLang(playerId, lang) {
    const player = this.requirePlayer(playerId);
    const next = this.wordBank.normalizeLang(lang);
    if (player.lang === next) return;
    player.lang = next;
    this.touch();
    this.broadcast();
  }

  /** Idiomas em uso por estes jogadores (ids). */
  langsOf(playerIds) {
    return [...new Set(playerIds.map((id) => this.players.get(id)?.lang).filter(Boolean))];
  }

  disconnect(playerId) {
    const player = this.players.get(playerId);
    if (!player || !player.connected) return;
    player.connected = false;
    player.socketId = null;
    player.disconnectedAt = Date.now();
    if (playerId === this.hostId) this.scheduleHostTransfer();
    this.noticeAbout('disconnect', 'playerDropped', player);
    this.broadcast();
  }

  leave(playerId) {
    this.requirePlayer(playerId);
    this.touch();
    this.removePlayer(playerId, { reason: 'leave' });
  }

  removePlayer(playerId, { reason }) {
    const player = this.players.get(playerId);
    if (!player) return;
    this.players.delete(playerId);
    if (reason === 'leave') this.noticeAbout('leave', 'playerLeft', player);
    if (reason === 'kick') this.noticeAbout('leave', 'playerKicked', player);
    if (this.players.size === 0) {
      this.hooks.onEmpty?.(this);
      return;
    }
    if (this.hostId === playerId) this.transferHost(playerId, { allowDisconnected: true });
    if (this.ownerId === playerId) this.ownerId = this.hostId; // saiu de vez: a coroa fica com quem está com ela
    this.clampSettings();
    this.handleParticipantExit(playerId);
    this.broadcast();
  }

  setAvatar(playerId, avatar) {
    const player = this.requirePlayer(playerId);
    if (!AVATARS.includes(avatar)) throw new GameError('BAD_AVATAR');
    for (const p of this.players.values()) {
      if (p.id !== playerId && p.avatar === avatar) throw new GameError('AVATAR_TAKEN');
    }
    player.avatar = avatar;
    this.touch();
    this.broadcast();
  }

  /**
   * Cada celular conta quais palavras já viu (códigos de 5 caracteres, nunca as
   * palavras). A sala junta tudo para sortear palavras que ninguém viu ainda.
   */
  addSeenWords(playerId, codes) {
    this.requirePlayer(playerId);
    if (typeof codes !== 'string' || codes.length % WORD_CODE_LENGTH !== 0
      || codes.length > SEEN_PER_PLAYER * WORD_CODE_LENGTH || !WORD_CODE_REGEX.test(codes)) {
      throw new GameError('BAD_REQUEST');
    }
    const before = this.seenWords.size;
    for (let i = 0; i < codes.length; i += WORD_CODE_LENGTH) {
      if (this.seenWords.size >= SEEN_PER_ROOM) break;
      this.seenWords.add(codes.slice(i, i + WORD_CODE_LENGTH));
    }
    if (this.seenWords.size !== before && !this.inGame) this.broadcast(); // atualiza "palavras novas" no lobby
    return { known: this.seenWords.size };
  }

  /** Reação rápida (emoji) que aparece na tela de todos. */
  react(playerId, emoji) {
    this.requirePlayer(playerId);
    this.touch();
    this.hooks.onEvent?.(this, 'reaction', { id: newId(), playerId, emoji });
  }

  // ───────────────────────── host ─────────────────────────

  /**
   * Host remove um jogador (só no lobby/resultado). Ele não consegue voltar, a não ser que
   * já estivesse desconectado: aí é só para liberar a vaga (acabou a bateria, por exemplo).
   */
  kick(hostId, targetId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.LOBBY, PHASES.RESULT);
    if (targetId === hostId) throw new GameError('BAD_TARGET', { detail: 'self' });
    const target = this.players.get(targetId);
    if (!target) throw new GameError('BAD_TARGET', { detail: 'notInRoom' });
    if (target.connected) this.banned.add(target.clientId);
    this.touch();
    this.removePlayer(targetId, { reason: 'kick' });
    return target;
  }

  /** Host passa a coroa para outro jogador conectado. */
  makeHost(hostId, targetId) {
    this.requireHost(hostId);
    const target = this.players.get(targetId);
    if (!target || targetId === hostId) throw new GameError('BAD_TARGET', { detail: 'pickAnother' });
    if (!target.connected) throw new GameError('BAD_TARGET', { detail: 'offline' });
    this.hostId = targetId;
    this.ownerId = targetId;
    if (this.hostTimer) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
    this.touch();
    this.noticeAbout('host', 'newHost', target);
    this.broadcast();
  }

  scheduleHostTransfer() {
    if (this.hostTimer) clearTimeout(this.hostTimer);
    this.hostTimer = setTimeout(() => {
      this.hostTimer = null;
      if (this.closed) return;
      const host = this.players.get(this.hostId);
      if (host && !host.connected && this.transferHost(this.hostId)) this.broadcast();
    }, ENV.HOST_GRACE_MS);
  }

  /**
   * Passa o cargo para o próximo jogador conectado (ordem de entrada).
   * `allowDisconnected` só é usado quando o host SAIU de vez e não há ninguém online.
   */
  transferHost(fromId, { allowDisconnected = false } = {}) {
    const next = this.connectedPlayers().find((p) => p.id !== fromId)
      || (allowDisconnected ? this.orderedPlayers().find((p) => p.id !== fromId) : null);
    if (!next) return false;
    this.hostId = next.id;
    if (this.hostTimer && next.connected) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
    this.noticeAbout('host', 'newHost', next);
    return true;
  }

  /**
   * O host caiu (ou só passou um tempo em outro app, como o Discord) e voltou: a coroa que
   * tinha passado adiante sozinha volta para ele. Coroa dada de propósito não volta.
   */
  returnCrown(owner) {
    this.hostId = owner.id;
    if (this.hostTimer) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
    this.noticeAbout('host', 'newHost', owner);
  }

  /** Host desconectado e alguém volta: se o prazo já passou, transfere. */
  ensureConnectedHost() {
    const host = this.players.get(this.hostId);
    if (!host) {
      this.transferHost(null, { allowDisconnected: true });
      return;
    }
    if (!host.connected && !this.hostTimer) this.transferHost(host.id);
  }

  // ───────────────────────── configurações ─────────────────────────

  updateSettings(playerId, patch) {
    this.requireHost(playerId);
    this.requirePhase(PHASES.LOBBY, PHASES.RESULT);
    const next = { ...this.settings };
    // Compatibilidade: `category` (uma chave ou "aleatoria" = todas).
    if (patch.category !== undefined) {
      if (!this.wordBank.has(patch.category)) throw new GameError('BAD_SETTING', { detail: 'categories' });
      next.categories = patch.category === RANDOM_CATEGORY ? this.wordBank.keys() : [patch.category];
    }
    if (patch.categories !== undefined) {
      const keys = [...new Set(patch.categories)];
      if (keys.length === 0 || keys.length > MAX_CATEGORIES_SELECTED || !keys.every((k) => this.wordBank.categories.has(k))) {
        throw new GameError('BAD_SETTING', { detail: 'categories' });
      }
      next.categories = keys;
    }
    for (const field of Object.keys(SETTINGS_OPTIONS)) {
      if (patch[field] === undefined) continue;
      if (!SETTINGS_OPTIONS[field].includes(patch[field])) throw new GameError('BAD_SETTING');
      next[field] = patch[field];
    }
    if (next.impostorCount === 2 && this.players.size < LIMITS.MAX_PLAYERS) {
      throw new GameError('BAD_SETTING', { detail: 'twoImpostors', max: LIMITS.MAX_PLAYERS });
    }
    this.settings = next;
    this.touch();
    this.broadcast();
  }

  clampSettings() {
    if (this.settings.impostorCount === 2 && this.players.size < LIMITS.MAX_PLAYERS) {
      this.settings = { ...this.settings, impostorCount: 1 };
    }
  }

  // ───────────────────────── fluxo do jogo ─────────────────────────
  // lobby → reveal → clues → discussion → voting → voteReveal
  //   → roundEnd (ninguém saiu) → clues… ou result
  //   → lastChance (impostor pego) → result
  // Cada seta é uma ação do host. Como cada ação só vale em uma fase, um toque
  // duplo (ou dois hosts na troca de cargo) nunca pula duas fases.

  startGame(playerId) {
    this.requireHost(playerId);
    this.requirePhase(PHASES.LOBBY, PHASES.RESULT);
    const participants = this.connectedPlayers();
    if (participants.length < LIMITS.MIN_PLAYERS) {
      throw new GameError('NOT_ENOUGH_PLAYERS', { min: LIMITS.MIN_PLAYERS, count: LIMITS.MIN_PLAYERS - participants.length });
    }
    // Nova partida depois de um campeão: zera o placar (as estatísticas continuam).
    if (this.matchOver) this.resetScores();
    const s = this.settings;
    const ids = participants.map((p) => p.id);
    const impostorCount = s.impostorCount === 2 && participants.length >= LIMITS.MAX_PLAYERS ? 2 : 1;
    const { category, entry } = this.wordBank.pick(
      s.categories, this.usedWords, secureRandom, this.seenWords, this.langsOf(ids),
    );
    this.seenWords.add(entry.code); // a mesma palavra também não volta por outra categoria
    this.gameCounter += 1;
    this.game = {
      number: this.gameCounter,
      category, // só para o servidor: nunca vai para o cliente
      entry, // palavra e parecida, em todos os idiomas
      mode: s.impostorMode,
      impostorHint: s.impostorHint,
      anonymousVotes: s.anonymousVotes,
      clueRounds: s.clueRounds,
      playMode: s.playMode,
      discussionMode: s.playMode === 'call' ? 'call' : s.discussionMode,
      pass: 0, // voltas de pistas na partida toda
      passInRound: 0, // voltas de pistas nesta rodada
      impostorIds: new Set(shuffle(ids).slice(0, impostorCount)),
      participants: ids,
      roster: Object.fromEntries(participants.map((p) => [p.id, {
        nickname: p.nickname, avatar: p.avatar, color: p.color,
      }])),
      seen: new Set(),
      round: 1,
      turnOrder: [],
      turnIndex: 0,
      clues: [],
      ready: new Set(),
      votes: new Map(),
      voteHistory: [],
      tiedIds: [],
      lastChanceId: null,
      guess: null,
      guessSpoken: false,
      result: null,
    };
    this.chat = [];
    this.hooks.onEvent?.(this, 'chat:reset', {});
    this.goTo(PHASES.REVEAL);
  }

  goTo(phase) {
    this.phase = phase;
    this.touch();
    this.broadcast();
  }

  /** O jogador avisa que viu a carta (informação para o host; não avança nada). */
  markSeen(playerId) {
    this.requirePhase(PHASES.REVEAL);
    this.requireParticipant(playerId);
    this.game.seen.add(playerId);
    this.touch();
    this.broadcast();
  }

  // ── pistas ──

  startClues(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.REVEAL);
    this.startLap();
  }

  /** Uma volta: cada participante tem a vez uma vez, em ordem sorteada. */
  startLap() {
    const g = this.game;
    g.pass += 1;
    g.passInRound += 1;
    g.turnOrder = shuffle(g.participants);
    g.turnIndex = 0;
    this.goTo(PHASES.CLUES);
  }

  get cluesDone() {
    return this.phase === PHASES.CLUES && this.game.turnIndex >= this.game.turnOrder.length;
  }

  get currentTurnId() {
    return this.phase === PHASES.CLUES ? this.game.turnOrder[this.game.turnIndex] ?? null : null;
  }

  requireTurn(playerId) {
    this.requirePhase(PHASES.CLUES);
    this.requireParticipant(playerId);
    if (this.currentTurnId !== playerId) throw new GameError('NOT_YOUR_TURN');
  }

  /** Registra a pista de quem está na vez e passa para o próximo (se houver). */
  addClue(playerId, { text = null, spoken = false, skipped = false }) {
    const g = this.game;
    g.clues.push({ round: g.round, pass: g.pass, playerId, text, spoken, skipped });
    g.turnIndex += 1;
    this.touch();
    this.broadcast();
  }

  /** Modo texto: a pista digitada. */
  submitClue(playerId, rawText) {
    const g = this.game;
    if (this.phase === PHASES.CLUES && g.playMode === 'call') throw new GameError('CLUE_SPOKEN_MODE');
    this.requireTurn(playerId);
    const usedClues = g.clues.filter((c) => c.round === g.round && c.text).map((c) => c.text);
    const check = validateClue(rawText, { protectedWords: this.protectedWordsFor(playerId), usedClues });
    if (!check.ok) throw new GameError(check.code, check.params);
    this.addClue(playerId, { text: check.clue });
  }

  /** Modo chamada: o jogador falou a pista em voz alta e apertou "Já falei". */
  markSpoken(playerId) {
    if (this.phase === PHASES.CLUES && this.game.playMode !== 'call') throw new GameError('CLUE_TYPED_MODE');
    this.requireTurn(playerId);
    this.addClue(playerId, { spoken: true });
  }

  /**
   * O host passa a vez de quem travou, caiu ou esqueceu de apertar o botão.
   * `targetId` = de quem é a vez NA TELA do host: se a vez mudou nesse meio-tempo,
   * recusa em vez de pular a pessoa errada.
   */
  skipTurn(hostId, targetId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.CLUES);
    if (!targetId || this.currentTurnId !== targetId) throw new GameError('TURN_CHANGED');
    this.addClue(targetId, { skipped: true });
  }

  /** Mais uma volta de pistas antes da discussão (quantas o host quiser). */
  anotherLap(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.CLUES);
    if (!this.cluesDone) throw new GameError('CLUES_NOT_DONE');
    this.startLap();
  }

  /**
   * Palavras que este jogador não pode dar como pista: a da própria carta, no idioma
   * dele e (só plural/singular) nos idiomas dos outros. A pista do impostor NUNCA é
   * comparada com a palavra secreta: a recusa contaria para ele qual é.
   */
  protectedWordsFor(playerId) {
    const g = this.game;
    const isImpostor = g.impostorIds.has(playerId);
    if (isImpostor && g.mode !== 'similar') return [];
    const mine = this.players.get(playerId).lang;
    return this.langsOf(g.participants).map((lang) => {
      const { word, similar } = this.wordBank.textFor(g.entry, lang);
      return { text: isImpostor ? similar : word, lang, strict: lang !== mine };
    });
  }

  // ── discussão ──

  startDiscussion(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.CLUES);
    this.game.ready = new Set();
    this.goTo(PHASES.DISCUSSION);
  }

  /** "Pronto para votar": só avisa o host, nunca abre a votação sozinho. */
  toggleReady(playerId) {
    this.requirePhase(PHASES.DISCUSSION);
    this.requireParticipant(playerId);
    const { ready } = this.game;
    if (ready.has(playerId)) ready.delete(playerId);
    else ready.add(playerId);
    this.touch();
    this.broadcast();
  }

  sendChat(playerId, rawText) {
    this.requirePhase(PHASES.DISCUSSION);
    this.requireParticipant(playerId);
    if (this.game.discussionMode !== 'chat') throw new GameError('CHAT_OFF');
    const text = sanitizeText(rawText, LIMITS.CHAT_MAX);
    if (!text) throw new GameError('CHAT_EMPTY');
    const message = { id: newId(), playerId, text, at: Date.now() };
    this.chat.push(message);
    if (this.chat.length > LIMITS.CHAT_HISTORY) this.chat.splice(0, this.chat.length - LIMITS.CHAT_HISTORY);
    this.touch();
    this.hooks.onEvent?.(this, 'chat:message', message);
    return message;
  }

  // ── votação ──

  startVoting(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.DISCUSSION);
    this.game.votes = new Map();
    this.goTo(PHASES.VOTING);
  }

  castVote(playerId, targetId) {
    this.requirePhase(PHASES.VOTING);
    this.requireParticipant(playerId);
    const g = this.game;
    if (g.votes.has(playerId)) throw new GameError('ALREADY_VOTED');
    if (targetId !== SKIP_VOTE) {
      if (targetId === playerId) throw new GameError('SELF_VOTE');
      if (!g.participants.includes(targetId) || !this.players.has(targetId)) {
        throw new GameError('BAD_TARGET', { detail: 'notInRound' });
      }
    }
    g.votes.set(playerId, targetId);
    this.touch();
    this.broadcast();
  }

  /**
   * O host pula a votação inteira (da discussão ou no meio dela). Votos já dados são
   * descartados sem serem revelados, e a rodada termina sem ninguém sair.
   */
  skipVoting(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.DISCUSSION, PHASES.VOTING);
    const g = this.game;
    g.votes = new Map();
    g.voteHistory.push({
      round: g.round, votes: [], skips: [], skipCount: 0, tallies: {}, eliminatedId: null, verdict: 'hostSkipped', tiedIds: [],
    });
    this.endRound();
  }

  /**
   * O host encerra a votação e os votos aparecem (regra "Among Us"):
   * - um jogador com mais votos que todos (e que o "pular") é eliminado;
   * - "pular" com mais votos, empate no topo (inclusive com o "pular") ou
   *   nenhum voto => ninguém sai.
   */
  closeVoting(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.VOTING);
    const g = this.game;
    const tallies = Object.fromEntries(g.participants.map((id) => [id, 0]));
    const votes = [];
    const skips = [];
    for (const [voterId, targetId] of g.votes) {
      if (targetId === SKIP_VOTE) {
        skips.push(voterId);
      } else if (tallies[targetId] !== undefined) {
        tallies[targetId] += 1;
        votes.push({ voterId, targetId });
      }
    }
    const skipCount = skips.length;
    const max = Math.max(skipCount, ...Object.values(tallies));
    const leaders = max > 0 ? Object.keys(tallies).filter((id) => tallies[id] === max) : [];
    const skipLeads = max > 0 && skipCount === max;
    const eliminatedId = leaders.length === 1 && !skipLeads ? leaders[0] : null;
    let verdict = 'eliminated';
    if (!eliminatedId) {
      if (max === 0) verdict = 'noVotes';
      else if (skipLeads && leaders.length === 0) verdict = 'skipped';
      else verdict = 'tie';
    }
    g.voteHistory.push({
      round: g.round, votes, skips, skipCount, tallies, eliminatedId, verdict, tiedIds: verdict === 'tie' ? leaders : [],
    });
    this.goTo(PHASES.VOTE_REVEAL);
  }

  /** O host segue em frente depois que todo mundo viu os votos. */
  continueAfterVotes(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.VOTE_REVEAL);
    const g = this.game;
    const { eliminatedId } = g.voteHistory.at(-1);
    if (!eliminatedId) this.endRound();
    else if (!g.impostorIds.has(eliminatedId)) this.finish('escaped', 'wrongVote');
    else if (!this.players.has(eliminatedId)) this.finish('caught', 'vote'); // saiu da sala antes do palpite
    else {
      g.lastChanceId = eliminatedId;
      this.goTo(PHASES.LAST_CHANCE);
    }
  }

  // ── fim da rodada (ninguém saiu): o host decide ──

  endRound() {
    this.game.tiedIds = this.game.voteHistory.at(-1).tiedIds;
    this.goTo(PHASES.ROUND_END);
  }

  /** Outra rodada: mesma palavra e mesmo impostor, pistas novas. Sem limite. */
  nextRound(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.ROUND_END);
    this.game.round += 1;
    this.game.passInRound = 0;
    this.startLap();
  }

  /**
   * O host encerra o jogo sem ninguém eliminado: revela o impostor e a palavra.
   * Se o impostor passou por pelo menos uma votação, ele escapou (+3). Se nunca
   * houve votação de verdade, não há vencedor.
   */
  endGame(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.ROUND_END);
    this.finish(this.survivedVote ? 'escaped' : 'ended', 'hostEnded');
  }

  /** O impostor já sobreviveu a uma votação com pelo menos um voto? */
  get survivedVote() {
    return this.game.voteHistory.some((v) => !v.eliminatedId && v.votes.length + v.skipCount > 0);
  }

  // ── última chance do impostor ──

  submitGuess(playerId, rawText) {
    this.requirePhase(PHASES.LAST_CHANCE);
    const g = this.game;
    if (g.lastChanceId !== playerId) throw new GameError('NOT_YOUR_TURN', { detail: 'guess' });
    const guess = sanitizeText(rawText, LIMITS.GUESS_MAX);
    if (!guess) throw new GameError('GUESS_EMPTY');
    g.guess = guess;
    // Erro de digitação vale, mas outra palavra do jogo não ("Cabra" não acerta "Cobra").
    const isOtherWord = (c) => this.wordBank.isKnownWord(c);
    const hit = this.wordBank.languages().some((lang) => (
      isCorrectGuess(guess, this.wordBank.textFor(g.entry, lang).word, { isOtherWord, lang })
    ));
    this.finish(hit ? 'stolen' : 'caught', 'vote');
  }

  /** O impostor não quis (ou não pode) palpitar: o host encerra. */
  skipGuess(hostId) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.LAST_CHANCE);
    this.finish('caught', 'vote');
  }

  /** Modo chamada: o palpite foi falado e o host diz se acertou. */
  judgeGuess(hostId, correct) {
    this.requireHost(hostId);
    this.requirePhase(PHASES.LAST_CHANCE);
    if (this.game.playMode !== 'call') throw new GameError('GUESS_TYPED_MODE');
    this.game.guessSpoken = true;
    this.finish(correct ? 'stolen' : 'caught', 'vote');
  }

  // ── resultado ──

  /**
   * Encerra a partida, distribui pontos e atualiza estatísticas.
   * `outcome`: caught (grupo venceu) · stolen (impostor adivinhou) · escaped
   * (impostor escapou) · ended (o host encerrou sem votação: ninguém vence).
   */
  finish(outcome, reason) {
    const g = this.game;
    const winner = { caught: 'group', stolen: 'impostors', escaped: 'impostors' }[outcome] ?? null;
    const pointsDelta = {};
    const last = g.voteHistory.at(-1);
    const finalVotes = new Map(last?.votes.map((v) => [v.voterId, v.targetId]) ?? []);
    const eliminatedId = last?.eliminatedId ?? null;
    for (const id of g.participants) {
      const p = this.players.get(id);
      if (!p) continue;
      const isImpostor = g.impostorIds.has(id);
      let points = 0;
      if (outcome === 'caught' && !isImpostor) points = SCORING.GROUP_CATCHES;
      if (outcome === 'escaped' && isImpostor) points = SCORING.IMPOSTOR_ESCAPES;
      if (outcome === 'stolen' && isImpostor) points = SCORING.IMPOSTOR_STEALS;
      p.score += points;
      pointsDelta[id] = points;
      p.stats.rounds += 1;
      if (isImpostor) {
        p.stats.timesImpostor += 1;
        if (outcome === 'escaped') p.stats.escapes += 1;
        if (outcome === 'stolen') p.stats.steals += 1;
      } else if (g.impostorIds.has(finalVotes.get(id))) {
        p.stats.impostorsFound += 1;
      }
      if (!isImpostor && id === eliminatedId) p.stats.framed += 1;
      if (winner === (isImpostor ? 'impostors' : 'group')) p.stats.wins += 1;
    }
    // Pontuação-alvo: quem chegar primeiro vence a partida (empate = todos vencem).
    let champions = [];
    const target = this.settings.targetScore;
    if (target > 0) {
      const top = Math.max(0, ...[...this.players.values()].map((p) => p.score));
      if (top >= target) {
        champions = [...this.players.values()].filter((p) => p.score === top).map((p) => p.id);
        champions.forEach((id) => { this.players.get(id).stats.matchesWon += 1; });
        this.matchOver = true;
      }
    }
    g.result = {
      matchOver: champions.length > 0,
      champions,
      targetScore: target,
      outcome,
      reason,
      winner,
      impostorIds: [...g.impostorIds],
      eliminatedId,
      guess: g.guess,
      guessSpoken: g.guessSpoken,
      guessCorrect: outcome === 'stolen',
      pointsDelta,
    };
    this.goTo(PHASES.RESULT);
  }

  resetScores() {
    for (const p of this.players.values()) p.score = 0;
    this.matchOver = false;
  }

  /** Outra partida com os mesmos jogadores: palavra e impostor novos. */
  playAgain(playerId) {
    this.requirePhase(PHASES.RESULT);
    this.startGame(playerId);
  }

  /** O host encerra o jogo: todos voltam ao lobby (o placar da sala continua). */
  backToLobby(playerId) {
    this.requireHost(playerId);
    this.requirePhase(PHASES.RESULT);
    this.game = null;
    if (this.matchOver) this.resetScores();
    this.goTo(PHASES.LOBBY);
  }

  /** Host cancela a partida em andamento (sem pontos, sem revelar nada). */
  cancelGame(playerId) {
    this.requireHost(playerId);
    if (!this.inGame) throw new GameError('WRONG_PHASE');
    this.abortGame('hostCancelled', this.players.get(playerId));
  }

  abortGame(code, player = null) {
    this.game = null;
    if (player) this.noticeAbout('abort', code, player);
    else this.notice('abort', code);
    this.goTo(PHASES.LOBBY);
  }

  /** Alguém saiu no meio da partida: mantém o jogo em um estado válido. */
  handleParticipantExit(playerId) {
    const g = this.game;
    if (!g || !g.participants.includes(playerId)) return;
    g.participants = g.participants.filter((id) => id !== playerId);
    if (this.phase === PHASES.RESULT) return;
    if (g.impostorIds.has(playerId)) {
      // Já foi eliminado e os votos estão na tela: o grupo venceu quando o host continuar.
      if (this.phase === PHASES.VOTE_REVEAL && g.voteHistory.at(-1).eliminatedId === playerId) return;
      if (this.phase === PHASES.LAST_CHANCE && g.lastChanceId === playerId) this.finish('caught', 'vote');
      else this.abortGame('impostorLeft');
      return;
    }
    if (g.participants.length < LIMITS.MIN_PLAYERS) {
      this.abortGame('tooFewPlayers');
      return;
    }
    // Sai da ordem das pistas. Se era a vez dele, quem vinha depois assume o lugar.
    const turn = g.turnOrder.indexOf(playerId);
    if (turn !== -1) {
      g.turnOrder.splice(turn, 1);
      if (turn < g.turnIndex) g.turnIndex -= 1;
    }
    g.votes.delete(playerId);
    for (const [voter, target] of g.votes) if (target === playerId) g.votes.delete(voter);
    g.ready.delete(playerId);
    g.seen.delete(playerId);
  }

  /**
   * Partida rolando com alguém conectado: a sala não conta como inativa, demore o
   * quanto demorar (o grupo pode estar conversando na chamada).
   */
  isBeingPlayed() {
    return this.inGame && this.connectedParticipants().length > 0;
  }

  // ───────────────────────── visões (o que cada um pode ver) ─────────────────────────

  /** A carta deste jogador, no idioma dele. O impostor nunca recebe nada da palavra secreta. */
  cardFor(playerId) {
    const g = this.game;
    if (!g || !g.participants.includes(playerId)) return null;
    const { word, similar } = this.wordBank.textFor(g.entry, this.players.get(playerId)?.lang);
    if (!g.impostorIds.has(playerId)) return { role: 'innocent', word, code: g.entry.code };
    if (g.mode === 'similar') return { role: 'impostor', word: similar, code: g.entry.similarCode, shape: null };
    return { role: 'impostor', word: null, code: null, shape: g.impostorHint === 'letters' ? wordShape(word) : null };
  }

  /**
   * As configurações que este jogador pode ver. O tema da palavra entrega o jogo
   * para o impostor, então `categories` só vai para o host, e só no lobby (durante
   * a partida o host também pode ser o impostor).
   */
  settingsFor(playerId) {
    const { categories, ...shared } = this.settings;
    return this.canSeeThemes(playerId) ? { ...shared, categories: [...categories] } : shared;
  }

  canSeeThemes(playerId) {
    return this.phase === PHASES.LOBBY && playerId === this.hostId;
  }

  publicPlayer(p) {
    return {
      id: p.id,
      nickname: p.nickname,
      avatar: p.avatar,
      color: p.color,
      connected: p.connected,
      isHost: p.id === this.hostId,
      score: p.score,
      stats: { ...p.stats },
    };
  }

  /** Resultado com a palavra no idioma de quem vê (+ códigos para o celular lembrar dela). */
  resultFor(playerId) {
    const g = this.game;
    const { word, similar } = this.wordBank.textFor(g.entry, this.players.get(playerId)?.lang);
    const showSimilar = g.mode === 'similar';
    return {
      ...g.result,
      word,
      similar: showSimilar ? similar : null,
      codes: showSimilar ? [g.entry.code, g.entry.similarCode] : [g.entry.code],
    };
  }

  publicGame(viewerId) {
    const g = this.game;
    if (!g) return null;
    return {
      number: g.number,
      mode: g.mode,
      impostorHint: g.impostorHint,
      anonymousVotes: g.anonymousVotes,
      playMode: g.playMode,
      discussionMode: g.discussionMode,
      clueRounds: g.clueRounds,
      pass: g.pass,
      passInRound: g.passInRound,
      impostorCount: g.impostorIds.size,
      round: g.round,
      participants: [...g.participants],
      roster: g.roster,
      seenIds: [...g.seen],
      turnOrder: [...g.turnOrder],
      turnIndex: g.turnIndex,
      currentTurnId: this.currentTurnId,
      cluesDone: this.cluesDone,
      clues: g.clues.map((c) => ({ ...c })),
      readyIds: [...g.ready],
      votedIds: this.phase === PHASES.VOTING ? [...g.votes.keys()] : [],
      // Votos individuais só aparecem depois de revelados (fase voteReveal em diante)
      // e nunca aparecem com "votos anônimos" (só a contagem).
      voteHistory: g.voteHistory.map((v) => ({
        ...v,
        votes: g.anonymousVotes ? [] : [...v.votes],
        skips: g.anonymousVotes ? [] : [...v.skips],
        tallies: { ...v.tallies },
      })),
      survivedVote: this.survivedVote,
      tiedIds: [...g.tiedIds],
      lastChanceId: g.lastChanceId,
      result: this.phase === PHASES.RESULT ? this.resultFor(viewerId) : null,
    };
  }

  viewFor(playerId) {
    const me = this.players.get(playerId);
    const g = this.game;
    return {
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      settings: this.settingsFor(playerId),
      players: this.orderedPlayers().map((p) => this.publicPlayer(p)),
      game: this.publicGame(playerId),
      // Quantas palavras dos temas escolhidos ninguém do grupo viu ainda (só para o
      // host, no lobby: a quantidade também denunciaria o tema).
      words: this.canSeeThemes(playerId)
        ? this.wordBank.countFresh(
          this.settings.categories, this.usedWords, this.seenWords, this.langsOf(this.connectedPlayers().map((p) => p.id)),
        )
        : null,
      you: me ? {
        id: me.id,
        lang: me.lang,
        isHost: me.id === this.hostId,
        isParticipant: this.isParticipant(me.id),
        card: this.cardFor(me.id),
        votedFor: this.phase === PHASES.VOTING ? g?.votes.get(me.id) ?? null : null,
        ready: Boolean(g?.ready.has(me.id)),
        seen: Boolean(g?.seen.has(me.id)),
      } : null,
    };
  }
}
