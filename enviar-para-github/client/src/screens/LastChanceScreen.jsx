// O impostor foi pego e ainda pode roubar a vitória acertando a palavra, sem pressa.
// - modo texto: ele digita o palpite (o servidor confere);
// - em chamada: ele fala em voz alta e o host marca se acertou (ou ele digita, se quiser).

import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { errorText } from '../i18n/index.js';
import { Rich, useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { playSound, vibrate } from '../lib/sound.js';
import { Avatar, Button, Panel, cx } from '../components/ui.jsx';
import { ClueList, hasWrittenClues } from '../components/ClueList.jsx';
import { ConfirmStep, HostPanel, WaitingForHost, useHostAction } from '../components/HostBar.jsx';
import { ReactionBar } from '../components/Reactions.jsx';

function GuessForm({ card, inCall, isHost, maxLength, onSubmit }) {
  const { t } = useI18n();
  const [guess, setGuess] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null); // resposta de erro do servidor
  const inputRef = useRef(null);

  useEffect(() => {
    // Em chamada, digitar é opcional: o teclado não abre sozinho por cima do aviso.
    if (!inCall) inputRef.current?.focus();
  }, [inCall]);

  const submit = async (e) => {
    e.preventDefault();
    if (!guess.trim()) return;
    setSending(true);
    const res = await onSubmit(guess.trim());
    setSending(false);
    if (!res.ok) {
      setError(res);
      playSound('error');
    }
  };

  return (
    <Panel strong>
      <form onSubmit={submit} className="grid gap-3" noValidate>
        {inCall && (
          <div className="text-center">
            <p className="font-display text-2xl leading-tight text-sun-400">{t('lastChance.sayIt')}</p>
            <p className="mt-1 text-sm text-ink-200">{t(isHost ? 'lastChance.sayItHelpHost' : 'lastChance.sayItHelp')}</p>
          </div>
        )}
        <label htmlFor="guess-input" className={cx('text-center font-display text-white', inCall ? 'sr-only' : 'text-2xl')}>
          {t('lastChance.question')}
        </label>
        {card?.word && <p className="text-center text-sm text-ink-300">{t('lastChance.similarNote', { word: card.word })}</p>}
        <input
          id="guess-input"
          ref={inputRef}
          className="field min-h-16 text-center text-2xl"
          placeholder={t('lastChance.question')}
          value={guess}
          maxLength={maxLength}
          autoComplete="off"
          autoCorrect="off"
          enterKeyHint="send"
          aria-invalid={Boolean(error)}
          onChange={(e) => {
            setGuess(e.target.value);
            setError(null);
          }}
        />
        {error && <p className="text-center text-sm font-bold text-bad-400" role="alert">⚠️ {errorText(t, error)}</p>}
        <Button type="submit" variant="danger" size={inCall ? 'md' : 'xl'} block loading={sending} disabled={!guess.trim()}>
          {t('lastChance.try')}
        </Button>
        <p className="text-center text-xs text-ink-300">{t('lastChance.oneTry')}</p>
      </form>
    </Panel>
  );
}

/** Em chamada: o host ouviu o palpite e marca se acertou. */
function JudgePanel({ card }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  // Só o host inocente tem a palavra na carta; se ele for o impostor, o grupo é quem diz.
  const word = card?.role === 'innocent' ? card.word : null;
  return (
    <HostPanel note={t('lastChance.judgeTitle')}>
      <p className="px-2 text-center text-sm text-ink-100">
        {word ? <Rich k="lastChance.judgeWord" vars={{ word }} /> : t('lastChance.judgeAsk')}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="success" size="md" loading={busy === 'right'} disabled={Boolean(busy)} onClick={() => run('right', () => actions.judgeGuess(true))}>
          {t('lastChance.right')}
        </Button>
        <Button variant="danger" size="md" loading={busy === 'wrong'} disabled={Boolean(busy)} onClick={() => run('wrong', () => actions.judgeGuess(false))}>
          {t('lastChance.wrong')}
        </Button>
      </div>
    </HostPanel>
  );
}

/** Modo texto: se o impostor sumiu ou não quer palpitar, o host encerra. */
function EndGuessPanel() {
  const { t } = useI18n();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const [confirming, setConfirming] = useState(false);
  return (
    <HostPanel>
      <Button variant="ghost" size="sm" block onClick={() => setConfirming(true)}>{t('lastChance.noGuess')}</Button>
      <ConfirmStep
        open={confirming}
        title={t('lastChance.noGuessTitle')}
        confirmLabel={t('lastChance.noGuess')}
        cancelLabel={t('lastChance.wait')}
        busy={Boolean(busy)}
        onConfirm={() => run('skip', actions.skipGuess)}
        onClose={() => setConfirming(false)}
      >
        {t('lastChance.noGuessText')}
      </ConfirmStep>
    </HostPanel>
  );
}

export default function LastChanceScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { state, actions } = useGame();
  const { game, you, playerInfo } = room;
  const inCall = game.playMode === 'call';
  const impostor = playerInfo(game.lastChanceId);
  const isMe = game.lastChanceId === you.id;

  useEffect(() => {
    playSound('impostor');
    vibrate([100, 50, 100]);
  }, []);

  return (
    <div className="grid gap-5 pb-10">
      <motion.div
        initial={{ scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 250, damping: 14 }}
        className="text-center"
      >
        <motion.p
          animate={{ opacity: [1, 0.55, 1] }}
          transition={{ repeat: Infinity, duration: 1.1 }}
          className="font-display text-5xl text-bad-400"
          style={{ textShadow: '0 0 30px rgb(255 59 82 / 0.6)' }}
        >
          {t('lastChance.title')}
        </motion.p>
        <p className="mt-2 text-lg text-ink-100">{t('lastChance.quote')}</p>
      </motion.div>

      <Panel className="flex items-center gap-4 border-bad-400/50">
        <Avatar player={impostor} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold tracking-widest text-bad-400 uppercase">{t('lastChance.found')}</p>
          <p className="truncate font-display text-3xl text-white">{isMe ? t('common.youCaps') : impostor?.nickname}</p>
        </div>
      </Panel>

      {isMe ? (
        <GuessForm card={you.card} inCall={inCall} isHost={you.isHost} maxLength={state.meta?.limits.guessMax ?? 40} onSubmit={actions.submitGuess} />
      ) : (
        <div className="text-center" role="status">
          <p className="shimmer-text font-display text-2xl">{t(inCall ? 'lastChance.thinkingCall' : 'lastChance.thinking')}</p>
          <p className="mt-1 text-sm text-ink-300">{t('lastChance.ifRight')}</p>
          <ReactionBar className="mt-4" />
        </div>
      )}

      {you.isHost ? (inCall ? <JudgePanel card={you.card} /> : <EndGuessPanel />) : inCall && <WaitingForHost k="lastChance.hostMarks" />}

      {hasWrittenClues(game) && (
        <section aria-label={t('clues.given')}>
          <h2 className="mb-2 font-display text-lg tracking-wide text-ink-200 uppercase">{t('clues.given')}</h2>
          <ClueList game={game} playerInfo={playerInfo} meId={you.id} highlightIds={[game.lastChanceId]} />
        </section>
      )}
    </div>
  );
}
