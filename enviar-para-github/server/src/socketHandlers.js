// Camada Socket.IO: valida cada evento, aplica rate limit, liga sockets a
// jogadores e repassa as ações para a sala. Nenhuma regra de jogo mora aqui.

import {
  AVATARS, ENV, LIMITS, MAX_ABUSE_STRIKES, MAX_CATEGORIES_SELECTED, PROTOCOL_VERSION, REACTIONS, SCORING,
  SEEN_PER_PLAYER, SETTINGS_OPTIONS, SKIP_VOTE,
} from './config.js';
import { WORD_CODE_LENGTH } from './wordCode.js';
import { GameError } from './room.js';
import { RateLimiter } from './rateLimiter.js';
import { t, validate, ValidationError } from './validation.js';
import { validateNickname } from './text.js';
import { logger } from './logger.js';

const roomKey = (code) => `room:${code}`;

// Única frase pronta do servidor: é para quem ainda está com um app antigo guardado
// no celular, que mostra este texto direto na tela (o atual traduz pelo código).
const OUTDATED_MESSAGE = 'O jogo foi atualizado! Recarregue a página para jogar. · The game was updated! Reload the page to play.';

export function buildMeta(wordBank) {
  return {
    protocol: PROTOCOL_VERSION,
    avatars: AVATARS,
    reactions: REACTIONS,
    categories: wordBank.publicList(), // catálogo de temas (o tema escolhido só vai para o host)
    settingsOptions: SETTINGS_OPTIONS,
    limits: {
      minPlayers: LIMITS.MIN_PLAYERS,
      maxPlayers: LIMITS.MAX_PLAYERS,
      nickMin: LIMITS.NICK_MIN,
      nickMax: LIMITS.NICK_MAX,
      clueMax: LIMITS.CLUE_MAX,
      chatMax: LIMITS.CHAT_MAX,
      guessMax: LIMITS.GUESS_MAX,
      codeLength: LIMITS.CODE_LENGTH,
    },
    scoring: SCORING,
  };
}

function clientIp(socket) {
  if (ENV.TRUST_PROXY) {
    const fwd = socket.handshake.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
  }
  return socket.handshake.address || 'unknown';
}

// Schemas dos eventos (cliente -> servidor)
const optionalLang = t.string(12, { optional: true }); // idioma desconhecido vira o padrão (WordBank)
const S = {
  create: {
    clientId: t.clientId(), nickname: t.string(LIMITS.NICK_MAX), avatar: t.string(16, { optional: true }), lang: optionalLang,
  },
  join: {
    clientId: t.clientId(), code: t.code(), nickname: t.string(LIMITS.NICK_MAX),
    avatar: t.string(16, { optional: true }), lang: optionalLang,
  },
  resume: { clientId: t.clientId(), code: t.code(), lang: optionalLang },
  lang: { lang: t.string(12) },
  avatar: { avatar: t.string(16) },
  settings: {
    category: t.string(40, { optional: true }),
    categories: t.stringList(MAX_CATEGORIES_SELECTED, 40, { optional: true }),
    ...Object.fromEntries(Object.entries(SETTINGS_OPTIONS).map(([k, v]) => [k, t.enumOf(v, { optional: true })])),
  },
  text: (max) => ({ text: t.string(max) }),
  vote: { targetId: t.id() },
  target: { targetId: t.id() },
  turn: { playerId: t.id() },
  judge: { correct: t.bool() },
  reaction: { emoji: t.enumOf(REACTIONS) },
  seen: { codes: t.string(Math.ceil((SEEN_PER_PLAYER * WORD_CODE_LENGTH) / 4) + 1) },
};

export function attachSocketHandlers(io, manager, wordBank) {
  const meta = buildMeta(wordBank);
  const connectionsPerIp = new Map();
  const clientRooms = new Map(); // clientId -> código da sala (1 sala por identidade)

  // ── hooks chamados pelas salas ──
  manager.hooks.onState = (room) => {
    for (const p of room.players.values()) {
      if (p.socketId) io.to(p.socketId).emit('room:state', room.viewFor(p.id));
    }
  };
  manager.hooks.onEvent = (room, event, payload) => {
    io.to(roomKey(room.code)).emit(event, payload);
  };
  manager.hooks.onClosed = (room, reason) => {
    if (reason !== 'empty') io.to(roomKey(room.code)).emit('room:closed', { reason });
    // Remove também identidades que já tinham saído/sido removidas desta sala.
    for (const [clientId, code] of clientRooms) {
      if (code === room.code) clientRooms.delete(clientId);
    }
    for (const s of io.sockets.sockets.values()) {
      if (s.data.code === room.code) {
        s.data.code = null;
        s.data.playerId = null;
      }
    }
    io.socketsLeave(roomKey(room.code));
  };

  // ── limite de conexões por IP ──
  io.use((socket, next) => {
    const ip = clientIp(socket);
    const count = connectionsPerIp.get(ip) || 0;
    if (count >= LIMITS.MAX_CONNECTIONS_PER_IP) {
      const err = new Error('TOO_MANY_CONNECTIONS');
      err.data = { code: 'TOO_MANY_CONNECTIONS' };
      next(err);
      return;
    }
    connectionsPerIp.set(ip, count + 1);
    socket.data.ip = ip;
    next();
  });

  io.on('connection', (socket) => {
    const limiter = new RateLimiter();
    const outdated = socket.handshake.auth?.protocol !== PROTOCOL_VERSION;
    socket.data.strikes = 0;
    socket.data.code = null;
    socket.data.playerId = null;
    socket.emit('server:meta', meta);

    const strike = (weight = 1) => {
      socket.data.strikes += weight;
      if (socket.data.strikes >= MAX_ABUSE_STRIKES) {
        logger.warn(`Socket ${socket.id} (${socket.data.ip}) desconectado por abuso`);
        socket.emit('notice', { kind: 'error', code: 'tooManyRequests', params: {} });
        socket.disconnect(true);
      }
    };

    const currentRoom = () => (socket.data.code ? manager.get(socket.data.code) : null);
    const currentPlayerId = () => socket.data.playerId;

    /** Ação que exige estar em uma sala. */
    const inRoom = (fn) => () => {
      const room = currentRoom();
      if (!room || !room.players.has(currentPlayerId())) {
        throw new GameError('NOT_IN_ROOM');
      }
      return fn(room, currentPlayerId());
    };

    const KNOWN_EVENTS = new Set();
    /**
     * Registra um handler com validação + rate limit + tratamento de erro.
     * `soft`: estourar o limite só recusa (sem contar como abuso) — ex.: reações.
     */
    const on = (event, schema, handler, bucket = 'default', { soft = false } = {}) => {
      KNOWN_EVENTS.add(event);
      socket.on(event, (payload, ack) => {
        let reply = ack;
        let data = payload;
        if (typeof payload === 'function' && ack === undefined) {
          reply = payload;
          data = undefined;
        }
        const respond = typeof reply === 'function' ? reply : () => {};
        const refuse = (code, params = {}) => respond({ ok: false, code, params });
        if (!limiter.consume(bucket)) {
          if (!soft) strike();
          refuse('RATE_LIMITED');
          return;
        }
        if (outdated) {
          respond({ ok: false, code: 'OUTDATED_CLIENT', params: {}, message: OUTDATED_MESSAGE });
          return;
        }
        try {
          const clean = validate(schema, data);
          const result = handler(clean) || {};
          respond({ ok: true, ...result });
        } catch (err) {
          if (err instanceof ValidationError) {
            strike();
            refuse(err.code);
          } else if (err instanceof GameError) {
            refuse(err.code, err.params);
          } else {
            logger.error(`Erro no evento ${event}:`, err);
            refuse('SERVER_ERROR');
          }
        }
      });
    };

    socket.onAny((event) => {
      if (!KNOWN_EVENTS.has(event)) strike(2);
    });

    /** Sai da sala atual (intencionalmente) antes de entrar em outra. */
    const detach = ({ leave }) => {
      const room = currentRoom();
      const player = room?.players.get(currentPlayerId());
      if (player && leave) {
        clientRooms.delete(player.clientId);
        room.leave(player.id);
      } else if (player && player.socketId === socket.id) {
        room.disconnect(player.id);
      }
      if (socket.data.code) socket.leave(roomKey(socket.data.code));
      socket.data.code = null;
      socket.data.playerId = null;
    };

    /** A mesma identidade estava em outra sala? Sai de lá (evita jogador fantasma). */
    const leaveOtherRoom = (clientId, exceptCode) => {
      const otherCode = clientRooms.get(clientId);
      if (!otherCode || otherCode === exceptCode) return;
      const other = manager.get(otherCode);
      const ghost = other?.findByClientId(clientId);
      if (ghost) {
        if (ghost.socketId && ghost.socketId !== socket.id) {
          const old = io.sockets.sockets.get(ghost.socketId);
          if (old) {
            old.leave(roomKey(otherCode));
            old.data.code = null;
            old.data.playerId = null;
            old.emit('session:replaced');
          }
        }
        other.leave(ghost.id);
      }
      clientRooms.delete(clientId);
    };

    const bind = (room, player) => {
      socket.join(roomKey(room.code));
      socket.data.code = room.code;
      socket.data.playerId = player.id;
      clientRooms.set(player.clientId, room.code);
      if (room.chat.length) socket.emit('chat:history', room.chat);
      return { code: room.code, playerId: player.id };
    };

    /** Reconecta (ou "assume" a sessão de outra aba) mantendo o mesmo jogador. */
    const takeOver = (room, player, lang) => {
      if (socket.data.playerId === player.id && player.socketId === socket.id && player.connected) {
        if (lang) room.setLang(player.id, lang);
        room.broadcast();
        return bind(room, player);
      }
      if (socket.data.code && socket.data.code !== room.code) detach({ leave: false });
      if (player.socketId && player.socketId !== socket.id) {
        const old = io.sockets.sockets.get(player.socketId);
        if (old) {
          old.leave(roomKey(room.code));
          old.data.code = null;
          old.data.playerId = null;
          old.emit('session:replaced');
        }
      }
      room.reconnect(player, socket.id, lang);
      return bind(room, player);
    };

    on('room:create', S.create, ({ clientId, nickname, avatar, lang }) => {
      const nick = validateNickname(nickname);
      if (!nick.ok) throw new GameError(nick.code, nick.params);
      detach({ leave: true });
      leaveOtherRoom(clientId, null);
      const room = manager.create();
      try {
        const player = room.addPlayer({ clientId, nickname: nick.nickname, avatar, socketId: socket.id, lang });
        return bind(room, player);
      } catch (err) {
        manager.remove(room.code, 'empty');
        throw err;
      }
    }, 'create');

    on('room:join', S.join, ({ clientId, code, nickname, avatar, lang }) => {
      const room = manager.require(code);
      const existing = room.findByClientId(clientId);
      if (existing) return takeOver(room, existing, lang);
      // valida antes de sair da sala atual, para não perder o lugar à toa
      const nick = validateNickname(nickname);
      if (!nick.ok) throw new GameError(nick.code, nick.params);
      const player = room.addPlayer({ clientId, nickname: nick.nickname, avatar, socketId: socket.id, lang });
      if (socket.data.code && socket.data.code !== code) detach({ leave: true });
      leaveOtherRoom(clientId, code);
      return bind(room, player);
    }, 'join');

    on('room:resume', S.resume, ({ clientId, code, lang }) => {
      const room = manager.require(code);
      const player = room.findByClientId(clientId);
      if (!player) throw new GameError('SESSION_GONE');
      return takeOver(room, player, lang);
    }, 'join');

    on('room:leave', null, () => {
      detach({ leave: true });
    });

    on('player:avatar', S.avatar, ({ avatar }) => inRoom((room, id) => room.setAvatar(id, avatar))());
    on('player:lang', S.lang, ({ lang }) => inRoom((room, id) => room.setLang(id, lang))());
    on('settings:update', S.settings, (patch) => inRoom((room, id) => {
      if (Object.keys(patch).length === 0) throw new GameError('BAD_SETTING');
      room.updateSettings(id, patch);
    })());

    // ── o que cada jogador faz (não avança o jogo) ──
    on('card:seen', null, inRoom((room, id) => room.markSeen(id)));
    on('clue:submit', S.text(LIMITS.CLUE_MAX), ({ text }) => inRoom((room, id) => room.submitClue(id, text))());
    on('clue:spoken', null, inRoom((room, id) => room.markSpoken(id)));
    on('chat:send', S.text(LIMITS.CHAT_MAX), ({ text }) => inRoom((room, id) => {
      room.sendChat(id, text);
    })(), 'chat');
    on('discussion:ready', null, inRoom((room, id) => room.toggleReady(id)));
    on('vote:cast', S.vote, ({ targetId }) => inRoom((room, id) => room.castVote(id, targetId))());
    on('vote:skip', null, inRoom((room, id) => room.castVote(id, SKIP_VOTE)));
    on('guess:submit', S.text(LIMITS.GUESS_MAX), ({ text }) => inRoom((room, id) => room.submitGuess(id, text))());

    // ── o ritmo do jogo: só o host (a sala confere o cargo e a fase em cada uma) ──
    on('game:start', null, inRoom((room, id) => room.startGame(id)));
    on('reveal:startClues', null, inRoom((room, id) => room.startClues(id)));
    on('clue:skipTurn', S.turn, ({ playerId }) => inRoom((room, id) => room.skipTurn(id, playerId))());
    on('clues:anotherLap', null, inRoom((room, id) => room.anotherLap(id)));
    on('clues:startDiscussion', null, inRoom((room, id) => room.startDiscussion(id)));
    on('discussion:startVoting', null, inRoom((room, id) => room.startVoting(id)));
    on('voting:skip', null, inRoom((room, id) => room.skipVoting(id)));
    on('voting:close', null, inRoom((room, id) => room.closeVoting(id)));
    on('voteReveal:continue', null, inRoom((room, id) => room.continueAfterVotes(id)));
    on('round:next', null, inRoom((room, id) => room.nextRound(id)));
    on('round:endGame', null, inRoom((room, id) => room.endGame(id)));
    on('guess:skip', null, inRoom((room, id) => room.skipGuess(id)));
    on('guess:judge', S.judge, ({ correct }) => inRoom((room, id) => room.judgeGuess(id, correct))());
    on('game:playAgain', null, inRoom((room, id) => room.playAgain(id)));
    on('game:toLobby', null, inRoom((room, id) => room.backToLobby(id)));
    on('game:end', null, inRoom((room, id) => room.cancelGame(id)));

    // ── social e host ──
    on('reaction:send', S.reaction, ({ emoji }) => inRoom((room, id) => room.react(id, emoji))(), 'reaction', { soft: true });
    on('host:transfer', S.target, ({ targetId }) => inRoom((room, id) => room.makeHost(id, targetId))());
    on('words:seen', S.seen, ({ codes }) => inRoom((room, id) => room.addSeenWords(id, codes))());
    on('player:kick', S.target, ({ targetId }) => inRoom((room, id) => {
      const target = room.kick(id, targetId);
      clientRooms.delete(target.clientId);
      const kicked = target.socketId && io.sockets.sockets.get(target.socketId);
      if (kicked) {
        kicked.leave(roomKey(room.code));
        kicked.data.code = null;
        kicked.data.playerId = null;
        kicked.emit('room:kicked');
      }
    })());

    socket.on('disconnect', () => {
      const ip = socket.data.ip;
      const count = (connectionsPerIp.get(ip) || 1) - 1;
      if (count <= 0) connectionsPerIp.delete(ip);
      else connectionsPerIp.set(ip, count);
      const room = currentRoom();
      const player = room?.players.get(currentPlayerId());
      if (player && player.socketId === socket.id) room.disconnect(player.id);
    });
  });

  return { clientRooms, connectionsPerIp };
}
