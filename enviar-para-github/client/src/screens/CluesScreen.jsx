// Pistas. Dois jeitos de jogar (o host escolhe no lobby):
// - modo texto: na sua vez, a pessoa digita uma palavra;
// - "Estamos em chamada": ela fala a pista em voz alta e aperta "Já falei".
// Nos dois, a vez passa na ordem sorteada e o host decide quando seguir em frente.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { errorText } from '../i18n/index.js';
import { Rich, useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { normalize, splitNote } from '../lib/format.js';
import { playSound, vibrate } from '../lib/sound.js';
import { Avatar, Button, Chip, Panel, cx } from '../components/ui.jsx';
import { ClueList } from '../components/ClueList.jsx';
import { BottomBar, ConfirmStep, HostPanel, WaitingForHost, useHostAction } from '../components/HostBar.jsx';
import { SpectatorBanner } from '../components/Shell.jsx';

/**
 * Abertura de cada volta: mostra a ordem sorteada por um instante. É só enfeite
 * deste aparelho (um toque fecha): o jogo já está rolando por trás.
 */
function LapIntro({ game, playerInfo, onDone }) {
  const { t } = useI18n();
  useEffect(() => {
    const id = setTimeout(onDone, 2400);
    return () => clearTimeout(id);
  }, [onDone]);
  return (
    <motion.button
      type="button"
      onClick={onDone}
      aria-label={t('clues.tapToSkip')}
      className="flex flex-1 cursor-pointer flex-col items-center justify-center py-10 text-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
    >
      <motion.span
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 14 }}
        className="font-display text-[2.7rem] leading-none text-white text-outline"
      >
        {t('clues.title')}
      </motion.span>
      <motion.span initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.25 }} className="mt-4">
        <Chip tone="hot" className="px-4 py-1 text-base">{t('common.round', { n: game.round })}</Chip>
        {game.passInRound > 1 && <Chip tone="sky" className="ml-2 px-4 py-1 text-base">{t('clues.lapLabel', { n: game.passInRound })}</Chip>}
      </motion.span>
      {game.passInRound > 1 ? (
        <span className="mt-3 max-w-xs text-sm font-bold text-sky-400">{t('clues.newLap')}</span>
      ) : game.round > 1 && (
        <span className="mt-3 max-w-xs text-sm font-bold text-sun-400">{t('clues.newRound')}</span>
      )}
      <span className="mt-6 text-xs font-extrabold tracking-[0.2em] text-ink-300 uppercase">{t('clues.drawnOrder')}</span>
      <span className="mt-3 flex flex-wrap justify-center gap-3">
        {game.turnOrder.map((id, i) => {
          const p = playerInfo(id);
          return (
            <motion.span
              key={id}
              initial={{ y: 20, opacity: 0, scale: 0.6 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              transition={{ delay: 0.4 + i * 0.12, type: 'spring', stiffness: 300, damping: 18 }}
              className="flex flex-col items-center gap-1"
            >
              <Avatar player={p} size="md" />
              <span className="max-w-16 truncate text-xs font-bold text-ink-200">{i + 1}. {p?.nickname}</span>
            </motion.span>
          );
        })}
      </span>
    </motion.button>
  );
}

function TurnOrderStrip({ game, playerInfo, meId }) {
  const { t } = useI18n();
  return (
    <ol className="-mx-1 flex justify-center gap-1 py-2" aria-label={t('clues.order')}>
      {game.turnOrder.map((id, i) => {
        const p = playerInfo(id);
        const current = id === game.currentTurnId;
        const finished = i < game.turnIndex;
        const offline = p?.connected === false;
        return (
          <li
            key={id}
            className="flex max-w-20 min-w-0 flex-1 flex-col items-center gap-1"
            aria-current={current ? 'step' : undefined}
          >
            <div className={cx('relative transition-opacity', !current && !finished && !offline && 'opacity-60')}>
              <motion.div animate={current ? { scale: [1, 1.08, 1] } : { scale: 1 }} transition={{ repeat: current ? Infinity : 0, duration: 1.2 }}>
                <Avatar player={p} size={current ? 'md' : 'sm'} className={current ? 'ring-4 ring-sun-400/70' : ''} showStatus />
              </motion.div>
              {finished && !offline && (
                <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full bg-good-500 text-[11px] font-black text-ink-950" aria-hidden="true">✓</span>
              )}
            </div>
            <span className={cx('w-full truncate text-center text-[11px] font-bold', current ? 'text-sun-400' : 'text-ink-300')}>
              {id === meId ? t('common.you') : p?.nickname}
            </span>
            <span className="sr-only">{t(finished ? 'clues.orderDone' : current ? 'clues.orderCurrent' : 'clues.orderNext', { n: i + 1 })}{offline && `, ${t('players.statusOffline')}`}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Modo texto: o campo para digitar a pista. */
function ClueInput({ card, onSubmit, maxLength }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [shake, setShake] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: false });
  }, []);

  const localCheck = (value) => {
    const v = value.trim();
    if (!v) return t('clues.typeFirst');
    if (/\s/.test(v)) return t('clues.oneWord');
    if (card?.word && normalize(v) === normalize(splitNote(card.word).word)) return t('clues.notSecret');
    return null;
  };

  const submit = async (e) => {
    e.preventDefault();
    const problem = localCheck(text);
    if (problem) {
      setError(problem);
      setShake((n) => n + 1);
      playSound('error');
      return;
    }
    setSending(true);
    const res = await onSubmit(text.trim());
    setSending(false);
    if (!res.ok) {
      setError(errorText(t, res));
      setShake((n) => n + 1);
      playSound('error');
      inputRef.current?.focus();
    }
  };

  const liveProblem = text.trim().includes(' ') ? t('clues.oneWord') : null;
  const shown = error || liveProblem;

  return (
    <motion.form
      onSubmit={submit}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="grid gap-3"
      noValidate
    >
      <label htmlFor="clue-input" className="sr-only">{t('clues.inputLabel')}</label>
      <motion.input
        key={shake}
        animate={shake ? { x: [0, -8, 8, -5, 5, 0] } : undefined}
        transition={{ duration: 0.35 }}
        id="clue-input"
        ref={inputRef}
        className="field min-h-16 text-center text-2xl"
        placeholder={t('clues.placeholder')}
        value={text}
        maxLength={maxLength}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="send"
        aria-invalid={Boolean(shown)}
        aria-describedby="clue-help"
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
      />
      <p id="clue-help" role={shown ? 'alert' : undefined} className={cx('min-h-5 text-center text-sm font-bold', shown ? 'text-bad-400' : 'text-ink-300')}>
        {shown ? `⚠️ ${shown}` : t(card?.role === 'impostor' ? 'clues.helpImpostor' : 'clues.helpInnocent')}
      </p>
      <Button type="submit" size="xl" block loading={sending} disabled={!text.trim()}>
        {t('clues.send')}
      </Button>
    </motion.form>
  );
}

/** Modo chamada: nada para digitar, só um botão enorme. */
function SpeakPrompt({ card }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const [sending, setSending] = useState(false);
  const done = async () => {
    setSending(true);
    const res = await actions.markSpoken();
    setSending(false);
    if (!res.ok) actions.toastError(res);
  };
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="grid gap-4 text-center">
      <div>
        <p className="font-display text-2xl leading-tight text-white">🎙️ {t('clues.speakNow')}</p>
        <p className="mt-1 text-sm text-ink-200">{t(card?.role === 'impostor' ? 'clues.speakHelpImpostor' : 'clues.speakHelpInnocent')}</p>
      </div>
      <Button variant="success" size="xl" block className="min-h-28" loading={sending} onClick={done}>
        <span className="text-[2rem] leading-none">✋ {t('clues.iveSpoken')}</span>
      </Button>
    </motion.div>
  );
}

/** De quem é a vez (ou "todo mundo já foi"). */
function TurnPanel({ game, current, myTurn }) {
  const { t } = useI18n();
  if (game.cluesDone) {
    return (
      <Panel className="flex items-center justify-center gap-3 border-good-400/50 text-center" aria-live="polite">
        <span className="text-3xl" aria-hidden="true">✅</span>
        <p className="font-display text-2xl leading-tight text-good-400">{t(game.playMode === 'call' ? 'clues.allDoneCall' : 'clues.allDone')}</p>
      </Panel>
    );
  }
  return (
    <Panel
      className={cx('flex items-center gap-4 overflow-hidden', myTurn && 'border-sun-400/70 shadow-[0_0_0_2px_rgb(255_181_71/0.5),0_20px_40px_-16px_rgb(255_181_71/0.5)]')}
      aria-live="polite"
    >
      <AnimatePresence mode="wait">
        <motion.div
          key={`${game.pass}-${game.currentTurnId}`}
          initial={{ x: 40, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: -40, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 26 }}
          className="flex min-w-0 flex-1 items-center gap-3"
        >
          <Avatar player={current} size="lg" showStatus />
          <div className="min-w-0">
            <p className="text-xs font-extrabold tracking-widest text-ink-300 uppercase">{t(myTurn ? 'clues.yourTurn' : 'clues.turnOf')}</p>
            <p className={cx('truncate font-display text-3xl leading-tight', myTurn ? 'text-sun-400' : 'text-white')}>
              {myTurn ? t('common.youCaps') : current?.nickname}
            </p>
            {current && !current.connected && <p className="text-xs font-bold text-sun-400">{t('clues.offline')}</p>}
          </div>
        </motion.div>
      </AnimatePresence>
    </Panel>
  );
}

/** O que o host pode fazer durante as pistas. */
function HostClueControls({ game, current, myTurn }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const [confirming, setConfirming] = useState(false);
  const remaining = game.turnOrder.length - game.turnIndex;
  const toDiscussion = () => run('discussion', actions.startDiscussion);

  if (game.cluesDone) {
    // Falta uma volta das configuradas no lobby? Ela vira a sugestão principal.
    const suggestLap = game.passInRound < game.clueRounds;
    const discussion = (
      <Button key="discussion" variant={suggestLap ? 'ghost' : 'primary'} size={suggestLap ? 'md' : 'lg'} block loading={busy === 'discussion'} disabled={Boolean(busy)} onClick={toDiscussion}>
        {t('clues.toDiscussion')}
      </Button>
    );
    const lap = (
      <Button key="lap" variant={suggestLap ? 'primary' : 'ghost'} size={suggestLap ? 'lg' : 'md'} block loading={busy === 'lap'} disabled={Boolean(busy)} onClick={() => run('lap', actions.anotherLap)}>
        {t('clues.anotherLap')}
      </Button>
    );
    return <BottomBar><HostPanel>{suggestLap ? [lap, discussion] : [discussion, lap]}</HostPanel></BottomBar>;
  }

  return (
    <HostPanel>
      <Button
        variant="ghost"
        size="sm"
        block
        className="normal-case"
        loading={busy === 'skip'}
        disabled={Boolean(busy)}
        onClick={() => run('skip', () => actions.skipTurn(game.currentTurnId))}
      >
        <span className="truncate">{myTurn ? t('clues.skipMine') : t('clues.skipTurn', { name: current?.nickname })}</span>
      </Button>
      <button
        type="button"
        className="min-h-10 text-xs font-bold text-ink-300 underline underline-offset-4 hover:text-white"
        onClick={() => setConfirming(true)}
      >
        {t('clues.endNow')}
      </button>
      <ConfirmStep
        open={confirming}
        title={t('clues.endNowTitle')}
        busy={busy === 'discussion'}
        onConfirm={toDiscussion}
        onClose={() => setConfirming(false)}
      >
        {t('clues.endNowText', { count: remaining })}
      </ConfirmStep>
    </HostPanel>
  );
}

export default function CluesScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { state, actions } = useGame();
  const { game, you, playerInfo } = room;
  const inCall = game.playMode === 'call';
  const current = playerInfo(game.currentTurnId);
  const myTurn = game.currentTurnId === you.id;
  const myPosition = game.turnOrder.indexOf(you.id);
  const alreadyWent = myPosition >= 0 && myPosition < game.turnIndex;
  const wasSkipped = game.clues.some((c) => c.pass === game.pass && c.playerId === you.id && c.skipped);
  const cluesCount = game.clues.length;
  const prevCount = useRef(cluesCount);

  // A abertura aparece uma vez por volta, e só se ninguém deu pista nela ainda.
  const { pass } = game;
  const [introSeen, setIntroSeen] = useState(null);
  const endIntro = useCallback(() => setIntroSeen(pass), [pass]);
  const showIntro = introSeen !== pass && game.turnIndex === 0 && !game.cluesDone;

  useEffect(() => {
    if (cluesCount > prevCount.current) playSound('clue');
    prevCount.current = cluesCount;
  }, [cluesCount]);

  useEffect(() => {
    if (myTurn) {
      playSound('turn');
      vibrate([80, 60, 80]);
    }
  }, [myTurn]);

  return (
    <AnimatePresence mode="wait">
      {showIntro ? (
        <LapIntro key={`intro-${pass}`} game={game} playerInfo={playerInfo} onDone={endIntro} />
      ) : (
        <motion.div key="main" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={cx('grid gap-4', game.cluesDone && you.isHost ? 'pb-52' : 'pb-8')}>
          <div className="flex items-center justify-between">
            <h1 className="font-display text-[1.6rem] leading-tight text-white text-outline sm:text-3xl">{t('clues.title')}</h1>
            <div className="flex flex-col items-end gap-1">
              <Chip tone="hot">{t('common.round', { n: game.round })}</Chip>
              {(game.clueRounds > 1 || game.passInRound > 1) && (
                <Chip tone="sky">{t('common.lap', { n: game.passInRound, total: Math.max(game.clueRounds, game.passInRound) })}</Chip>
              )}
            </div>
          </div>

          {!you.isParticipant && <SpectatorBanner />}

          <TurnPanel game={game} current={current} myTurn={myTurn} />

          <TurnOrderStrip game={game} playerInfo={playerInfo} meId={you.id} />

          {myTurn && (
            <Panel strong>
              {inCall ? (
                <SpeakPrompt key={`${pass}-${game.turnIndex}`} card={you.card} />
              ) : (
                <ClueInput
                  key={`${pass}-${game.turnIndex}`}
                  card={you.card}
                  maxLength={state.meta?.limits.clueMax ?? 24}
                  onSubmit={actions.submitClue}
                />
              )}
            </Panel>
          )}

          {inCall && !myTurn && !game.cluesDone && (
            <p className="rounded-2xl border border-sky-400/40 bg-sky-400/10 px-4 py-3 text-center text-sm font-bold text-sky-400">
              <Rich k="clues.listenTo" vars={{ name: current?.nickname }} />
            </p>
          )}

          {you.isParticipant && !myTurn && !game.cluesDone && (
            <p className="rounded-2xl bg-white/5 px-4 py-3 text-center text-sm font-bold text-ink-200" role="status">
              {alreadyWent
                ? t(wasSkipped ? 'clues.skippedYou' : inCall ? 'clues.spoken' : 'clues.sent')
                : t('clues.waitTurn', { n: myPosition + 1 })}
            </p>
          )}

          {you.isHost
            ? <HostClueControls game={game} current={current} myTurn={myTurn} />
            : game.cluesDone && <WaitingForHost />}

          {!inCall && (
            <section aria-label={t('clues.listTitle')}>
              <h2 className="mb-2 font-display text-lg tracking-wide text-ink-200 uppercase">{t('clues.listTitle')}</h2>
              <ClueList game={game} playerInfo={playerInfo} meId={you.id} emptyText={t('clues.empty')} />
            </section>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
