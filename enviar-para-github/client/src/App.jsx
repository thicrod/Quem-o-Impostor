import { useEffect, useRef } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useI18n } from './i18n/react.jsx';
import { RoomScope, useGame, useRoom } from './hooks/useGame.jsx';
import { playSound } from './lib/sound.js';
import { setMusicMood } from './lib/music.js';
import { request } from './lib/socket.js';
import { rememberWords, seenPayload } from './lib/seenWords.js';
import { useWakeLock } from './hooks/useWakeLock.js';
import { ConnectionOverlay, LiveAnnouncer, Logo, Toasts, TopBar } from './components/Shell.jsx';
import { SettingsSheet } from './components/SettingsSheet.jsx';
import { ServerWaking, useSecondsWhile } from './components/ServerWaking.jsx';
import { ReactionLayer } from './components/Reactions.jsx';
import { Onboarding } from './components/Onboarding.jsx';
import { Spinner } from './components/ui.jsx';
import HomeScreen from './screens/HomeScreen.jsx';
import LobbyScreen from './screens/LobbyScreen.jsx';
import RevealScreen from './screens/RevealScreen.jsx';
import CluesScreen from './screens/CluesScreen.jsx';
import DiscussionScreen from './screens/DiscussionScreen.jsx';
import VotingScreen from './screens/VotingScreen.jsx';
import VoteRevealScreen from './screens/VoteRevealScreen.jsx';
import RoundEndScreen from './screens/RoundEndScreen.jsx';
import LastChanceScreen from './screens/LastChanceScreen.jsx';
import ResultScreen from './screens/ResultScreen.jsx';
import ErrorScreen from './screens/ErrorScreen.jsx';

const SCREENS = {
  lobby: LobbyScreen,
  reveal: RevealScreen,
  clues: CluesScreen,
  discussion: DiscussionScreen,
  voting: VotingScreen,
  voteReveal: VoteRevealScreen,
  roundEnd: RoundEndScreen,
  lastChance: LastChanceScreen,
  result: ResultScreen,
};

// Telas que ocupam exatamente a altura da tela (chat com rolagem interna).
const FULL_HEIGHT = new Set(['discussion']);
const WIDE = new Set(['lobby', 'result', 'voting', 'voteReveal']);

function Splash() {
  const { t } = useI18n();
  const { state, actions } = useGame();
  const waiting = useSecondsWhile(state.connection !== 'online');
  return (
    <div className="relative z-10 flex min-h-dvh flex-col items-center justify-center gap-4 px-4" role="status">
      <div className="animate-float"><Logo size="lg" /></div>
      <Spinner className="size-8 text-hot-400" />
      <p className="text-sm font-bold text-ink-300">{t('app.loading')}</p>
      {waiting >= 4 && (
        <ServerWaking
          className="w-full max-w-sm"
          seconds={waiting}
          offline={state.connection === 'offline'}
          onRetry={actions.reconnectNow}
        />
      )}
    </div>
  );
}

/** Efeitos sonoros ligados a mudanças de estado vindas do servidor. */
function useRoomSounds(room) {
  const prev = useRef(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = room;
    if (!room || !before || before.code !== room.code) return;
    if (before.phase !== room.phase) {
      if (room.phase === 'reveal') playSound('start');
      if (room.phase === 'voting' || room.phase === 'discussion') playSound('join');
    }
    if (room.phase === 'lobby' || room.phase === 'result') {
      if (room.players.length > before.players.length) playSound('join');
      if (room.players.length < before.players.length) playSound('leave');
    }
  }, [room]);
}

// Clima da música de fundo (se ligada nos ajustes) para cada fase.
const MUSIC_MOOD = {
  lobby: 'calm',
  reveal: 'tension',
  clues: 'tension',
  discussion: 'tension',
  voting: 'tension',
  voteReveal: 'suspense',
  roundEnd: 'suspense',
  lastChance: 'suspense',
  result: 'calm',
};

/**
 * Palavras sem repetir entre noites: lembra as palavras que este celular viu e,
 * ao entrar (ou reconectar) numa sala, conta para o servidor quais já foram.
 */
function useWordMemory(room, online) {
  const cardCode = room?.you?.card?.code ?? null;
  const resultCodes = room?.game?.result?.codes?.join(' ') ?? null;
  useEffect(() => {
    if (cardCode) rememberWords([cardCode]);
  }, [cardCode]);
  useEffect(() => {
    if (resultCodes) rememberWords(resultCodes.split(' '));
  }, [resultCodes]);
  const code = room?.code ?? null;
  useEffect(() => {
    if (!code || !online) return;
    const codes = seenPayload();
    if (codes) request('words:seen', { codes });
  }, [code, online]);
}

/** Texto para a região aria-live (leitores de tela). */
function announcementFor(room, t) {
  if (!room) return '';
  if (room.phase === 'clues') {
    const turnId = room.game.currentTurnId;
    if (room.game.cluesDone) return t('announce.cluesDone');
    if (turnId === room.you.id) return t('announce.yourTurn');
    if (turnId) return t('announce.turnOf', { name: room.byId[turnId]?.nickname ?? t('common.someone') });
  }
  return t.has(`announce.${room.phase}`) ? t(`announce.${room.phase}`) : '';
}

export default function App() {
  const { t } = useI18n();
  const { state } = useGame();
  const room = useRoom();
  useRoomSounds(room);
  useWordMemory(room, state.connection === 'online');
  const announce = announcementFor(room, t);
  const phase = room?.phase ?? null;
  // Tela sempre acesa enquanto estiver numa sala (o celular não apaga no meio da rodada).
  useWakeLock(Boolean(room));
  useEffect(() => {
    setMusicMood(phase ? MUSIC_MOOD[phase] ?? 'calm' : 'calm');
  }, [phase]);
  // Cada fase (e cada volta de pistas) começa do topo, mesmo que a anterior estivesse rolada.
  const stage = room ? `${room.phase}-${room.game?.number ?? 0}-${room.game?.pass ?? 0}` : null;
  useEffect(() => {
    if (stage) window.scrollTo(0, 0);
  }, [stage]);

  let content;
  let key;
  if (!state.clientId || (state.resuming && !state.room)) {
    content = <Splash />;
    key = 'splash';
  } else if (state.fatal) {
    content = <ErrorScreen />;
    key = 'fatal';
  } else if (!room) {
    content = <HomeScreen />;
    key = 'home';
  } else {
    const Screen = SCREENS[room.phase] || LobbyScreen;
    const full = FULL_HEIGHT.has(room.phase);
    const wide = WIDE.has(room.phase);
    key = 'room';
    content = (
      <RoomScope room={state.room}>
        <div
          className={[
            'relative z-10 mx-auto flex w-full flex-col px-4',
            full ? 'h-dvh overflow-hidden safe-bottom short:h-auto short:min-h-dvh short:overflow-visible' : 'min-h-dvh',
            wide ? 'max-w-5xl' : 'max-w-xl',
          ].join(' ')}
        >
          <TopBar />
          {/* popLayout: a tela nova entra na hora, sem esperar a antiga sair
              (antes, com "wait", a troca podia travar com a aba em segundo plano). */}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.main
              key={`${room.phase}-${room.game?.number ?? 0}`}
              className={['flex flex-col', full ? 'min-h-0 flex-1' : 'flex-1'].join(' ')}
              initial={{ opacity: 0, y: 16, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.14, ease: 'easeIn' } }}
              transition={{ type: 'spring', stiffness: 420, damping: 36, mass: 0.8 }}
            >
              {/* Cada tela recebe a "sua" sala congelada (ver RoomScope). */}
              <RoomScope room={state.room}>
                <Screen />
              </RoomScope>
            </motion.main>
          </AnimatePresence>
        </div>
      </RoomScope>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="app-bg" aria-hidden="true" />
      {/* overflow-x-clip: a tela entra 2% maior e, sem isto, a página rolaria para o lado por um instante. */}
      <div className="relative overflow-x-clip">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={key}
            initial={{ opacity: 0, scale: 1.02 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.14 } }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
          >
            {content}
          </motion.div>
        </AnimatePresence>
      </div>
      <ReactionLayer />
      <Toasts />
      <SettingsSheet />
      <Onboarding />
      <ConnectionOverlay />
      <LiveAnnouncer message={announce} />
    </MotionConfig>
  );
}
