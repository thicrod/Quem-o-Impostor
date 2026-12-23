// Revelação dramática + resultado do jogo + placar.
// Sequência: "O IMPOSTOR ERA..." (suspense) -> nome do impostor -> vitória/derrota -> pontos.
// É só animação deste aparelho: a tela fica aqui até o host escolher novo jogo ou lobby.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { playSound, vibrate } from '../lib/sound.js';
import { shareResultImage } from '../lib/shareImage.js';
import { Avatar, Button, Chip, Panel, cx } from '../components/ui.jsx';
import { Leaderboard, CountUp } from '../components/Leaderboard.jsx';
import { ClueList, hasWrittenClues } from '../components/ClueList.jsx';
import { Confetti } from '../components/Confetti.jsx';
import { ReactionBar } from '../components/Reactions.jsx';
import { BigWord } from '../components/SecretWord.jsx';
import { VoteRecap } from '../components/VoteRecap.jsx';
import { Awards } from '../components/Awards.jsx';
import { BottomBar, WaitingForHost, useHostAction } from '../components/HostBar.jsx';

const OUTCOMES = {
  caught: { titleKey: 'result.caught', textKey: 'result.caughtText', tone: 'good' },
  stolen: { titleKey: 'result.stolen', textKey: 'result.stolenText', tone: 'bad' },
  escaped: { titleKey: 'result.escaped', textKey: 'result.escapedEnded', tone: 'bad' },
  ended: { titleKey: 'result.ended', textKey: 'result.endedText', tone: 'neutral' }, // ninguém venceu
};

const TONES = {
  good: { box: 'border-good-400/70 bg-good-500/12', text: 'text-good-400' },
  bad: { box: 'border-bad-400/70 bg-bad-500/12', text: 'text-bad-400' },
  neutral: { box: 'border-sun-400/60 bg-sun-400/10', text: 'text-sun-400' },
};

function Suspense({ ids, playerInfo }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setIndex((i) => (i + 1) % ids.length), 160);
    return () => clearInterval(id);
  }, [ids.length]);
  const p = playerInfo(ids[index]);
  return (
    <motion.div
      key="suspense"
      className="flex flex-col items-center gap-6 py-10"
      exit={{ opacity: 0, scale: 0.8 }}
    >
      <p className="font-display text-4xl text-white text-outline">{t('result.suspense')}</p>
      <div className="grid size-36 place-items-center rounded-full bg-white/5 ring-4 ring-white/10">
        <Avatar player={p} size="2xl" dim />
      </div>
      <div className="flex gap-2" aria-hidden="true">
        {ids.map((id, i) => (
          <span key={id} className={cx('size-2.5 rounded-full transition-colors', i === index ? 'bg-hot-400' : 'bg-white/15')} />
        ))}
      </div>
    </motion.div>
  );
}

/** Tela cheia rápida de VITÓRIA/DERROTA (toque para pular). */
function OutcomeSplash({ show, win, champion, text, onDone }) {
  const { t } = useI18n();
  useEffect(() => {
    if (!show) return undefined;
    vibrate(win ? [40, 60, 40, 60, 120] : [200]);
    const id = setTimeout(onDone, 2200);
    return () => clearTimeout(id);
  }, [show, win, onDone]);
  return (
    <AnimatePresence>
      {show && (
        <motion.button
          type="button"
          aria-label={t('result.continue')}
          onClick={onDone}
          className="fixed inset-0 z-40 grid cursor-pointer place-items-center overflow-hidden bg-ink-950/85 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.25 } }}
        >
          {win ? (
            <div className="rays absolute top-1/2 left-1/2 size-[170vmax] -translate-x-1/2 -translate-y-1/2" aria-hidden="true" />
          ) : (
            <div
              className="absolute inset-0"
              style={{ background: 'radial-gradient(circle, transparent 25%, color-mix(in srgb, var(--color-bad-500) 40%, transparent))' }}
              aria-hidden="true"
            />
          )}
          <motion.div
            className="relative flex flex-col items-center px-6 text-center"
            initial={{ scale: 0.2, rotate: win ? -12 : 0 }}
            animate={win ? { scale: 1, rotate: 0 } : { scale: 1, x: [0, -16, 16, -10, 10, -4, 0] }}
            transition={win ? { type: 'spring', stiffness: 260, damping: 11 } : { duration: 0.6 }}
          >
            <motion.span
              className="text-[7rem] leading-none"
              animate={win ? { y: [0, -14, 0] } : { rotate: [0, -8, 8, 0] }}
              transition={{ repeat: Infinity, duration: win ? 1.1 : 1.6 }}
              aria-hidden="true"
            >
              {champion ? '👑' : win ? '🏆' : '💀'}
            </motion.span>
            <p
              className={cx('mt-2 font-display text-[3.6rem] leading-none text-outline', win ? 'text-sun-400' : 'text-bad-400')}
            >
              {t(champion ? 'result.champion' : win ? 'result.win' : 'result.lose')}
            </p>
            <p className="mt-3 max-w-xs font-display text-xl text-white">{text}</p>
            <p className="mt-6 text-xs font-bold text-ink-300">{t('result.tapToContinue')}</p>
          </motion.div>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

/** Fim de partida (pontuação-alvo atingida). */
function ChampionBanner({ champions, target, meId }) {
  const { t } = useI18n();
  return (
    <motion.div
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 220, damping: 14 }}
      className="relative overflow-hidden rounded-3xl border-2 border-sun-400/80 bg-sun-400/10 px-4 py-5 text-center"
      role="status"
    >
      <div className="rays absolute top-1/2 left-1/2 size-[600px] -translate-x-1/2 -translate-y-1/2 opacity-70" aria-hidden="true" />
      <div className="relative">
        <p className="text-xs font-extrabold tracking-[0.25em] text-sun-400 uppercase">{t('result.matchOver', { points: target })}</p>
        <p className="mt-1 font-display text-4xl text-white text-outline">
          {t(champions.length > 1 ? 'result.championMany' : 'result.championOne')}
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-4">
          {champions.map((p) => (
            <div key={p.id} className="flex flex-col items-center gap-1">
              <Avatar player={p} size="lg" className="ring-4 ring-sun-400" />
              <span className="font-display text-xl text-sun-400">{p.id === meId ? t('common.youCaps') : p.nickname}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-sm text-ink-200">{t('result.scoresReset')}</p>
      </div>
    </motion.div>
  );
}

/** Como foi o palpite final do impostor (digitado ou falado na chamada). */
function GuessLine({ result }) {
  const { t } = useI18n();
  let text = null;
  if (result.guess) text = t(result.guessCorrect ? 'result.guessRight' : 'result.guessWrong', { guess: result.guess });
  else if (result.guessSpoken) text = t(result.guessCorrect ? 'result.spokenRight' : 'result.spokenWrong');
  else if (result.outcome === 'caught') text = t('result.noGuess');
  if (!text) return null;
  const guessed = result.guess || result.guessSpoken;
  return (
    <p className={cx('mt-3 text-sm font-bold', !guessed ? 'text-ink-300' : result.guessCorrect ? 'text-good-400' : 'text-bad-400')}>
      {text}
    </p>
  );
}

export default function ResultScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const { game, you, playerInfo } = room;
  const result = game.result;
  const [stage, setStage] = useState(0); // 0 suspense, 1 revelado, 2 detalhes
  const [skipped, setSkipped] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [sharing, setSharing] = useState(false);

  const impostors = result.impostorIds.map(playerInfo).filter(Boolean);
  const outcome = OUTCOMES[result.outcome];
  const tone = TONES[outcome.tone];
  const decided = Boolean(result.winner); // o host encerrou sem votação: ninguém ganha nem perde
  const iWasImpostor = result.impostorIds.includes(you.id);
  const participated = game.participants.includes(you.id) || result.pointsDelta[you.id] !== undefined;
  const iWon = participated && decided && (result.winner === 'impostors') === iWasImpostor;
  const eliminated = playerInfo(result.eliminatedId);
  const champions = (result.champions || []).map(playerInfo).filter(Boolean);
  const iAmChampion = champions.some((p) => p.id === you.id);
  const showSplash = stage === 2 && participated && decided && !skipped && !splashDone;
  const endSplash = useCallback(() => setSplashDone(true), []);

  const share = async () => {
    setSharing(true);
    try {
      const r = await shareResultImage({ result, players: room.players, playerInfo, t });
      if (r === 'downloaded') actions.toast(t('result.shareSaved'), 'join');
    } catch {
      actions.toast(t('result.shareFailed'), 'error');
    }
    setSharing(false);
  };

  const reason = result.reason === 'wrongVote'
    ? t('result.escapedVote', { name: eliminated?.nickname ?? t('result.innocentPlayer') })
    : t(outcome.textKey);

  const suspenseIds = useMemo(() => {
    const ids = [...game.participants];
    for (const id of result.impostorIds) if (!ids.includes(id)) ids.push(id);
    return ids;
  }, [game.participants, result.impostorIds]);

  // A tela é remontada a cada jogo (key inclui o número do jogo).
  useEffect(() => {
    playSound('drumroll');
    const t1 = setTimeout(() => {
      setStage((s) => Math.max(s, 1));
      playSound('impostor');
    }, 2300);
    const t2 = setTimeout(() => setStage(2), 3500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  useEffect(() => {
    if (stage === 2 && participated) playSound(!decided ? 'tie' : iWon ? 'win' : 'lose');
  }, [stage, iWon, participated, decided]);

  const roundPlayers = Object.keys(result.pointsDelta).map((id) => ({ id, info: playerInfo(id), points: result.pointsDelta[id] }));

  return (
    <div className="grid gap-4 pb-44">
      <Confetti fire={stage === 2 && (iWon || iAmChampion) && !showSplash} />
      <OutcomeSplash
        show={showSplash}
        win={iWon || iAmChampion}
        champion={iAmChampion}
        text={t(outcome.titleKey).replace(/^\S+\s/, '')}
        onDone={endSplash}
      />
      {stage < 2 && (
        <button
          type="button"
          onClick={() => { setSkipped(true); setStage(2); }}
          className="min-h-11 justify-self-end rounded-full px-4 text-sm font-bold text-ink-300 hover:text-white"
        >
          {t('result.skipAnimation')}
        </button>
      )}
      <AnimatePresence mode="wait">
        {stage === 0 ? (
          <Suspense ids={suspenseIds} playerInfo={playerInfo} />
        ) : (
          <motion.div key="reveal" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center gap-2 pt-4 text-center">
            <p className="text-sm font-extrabold tracking-[0.25em] text-ink-300 uppercase">
              {t(impostors.length > 1 ? 'result.were' : 'result.was')}
            </p>
            <div className="flex flex-wrap justify-center gap-6">
              {impostors.map((p, i) => (
                <motion.div
                  key={p.id}
                  initial={{ scale: 0, rotate: -20 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ delay: i * 0.15, type: 'spring', stiffness: 260, damping: 13 }}
                  className="flex max-w-full flex-col items-center gap-2"
                >
                  <div className="rounded-full p-1 shadow-glow-bad ring-4 ring-bad-400">
                    <Avatar player={p} size="2xl" />
                  </div>
                  <p className={cx('max-w-full font-display wrap-anywhere text-bad-400', p.nickname.length > 11 ? 'text-3xl' : 'text-4xl')} style={{ textShadow: '0 0 24px rgb(255 59 82 / 0.5)' }}>
                    🔴 {p.id === you.id ? t('common.youCaps') : p.nickname.toUpperCase()}
                  </p>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {stage === 2 && (
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="grid gap-4">
          <div
            className={cx('rounded-3xl border-2 px-4 py-4 text-center', tone.box)}
            role="status"
          >
            <p className={cx('font-display text-3xl leading-tight', tone.text)}>{t(outcome.titleKey)}</p>
            <p className="mt-1 text-sm text-ink-200">{reason}</p>
            {participated && decided && (
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 0.3, type: 'spring', stiffness: 300, damping: 12 }}
                className="mt-3"
              >
                <Chip tone={iWon ? 'good' : 'bad'} className="px-4 py-1.5 text-lg">
                  {t(iWon ? 'result.winChip' : 'result.loseChip')}
                </Chip>
              </motion.div>
            )}
            <button
              type="button"
              onClick={share}
              disabled={sharing}
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-white/20 bg-white/8 px-4 text-sm font-extrabold text-white transition-colors hover:bg-white/15 disabled:opacity-50"
            >
              <span aria-hidden="true">📸</span> {t(sharing ? 'result.sharing' : 'result.share')}
            </button>
          </div>

          <ReactionBar />

          {result.matchOver && champions.length > 0 && (
            <ChampionBanner champions={champions} target={result.targetScore} meId={you.id} />
          )}

          <Panel className="text-center">
            <p className="text-xs font-extrabold tracking-[0.25em] text-ink-300 uppercase">{t('result.wordWas')}</p>
            <BigWord text={result.word} max={3} />
            {result.similar && (
              <p className="mt-2">
                <Chip tone="bad" className="whitespace-normal normal-case">{t('result.impostorWord', { word: result.similar })}</Chip>
              </p>
            )}
            <GuessLine result={result} />
          </Panel>

          <Panel>
            <h2 className="mb-3 font-display text-xl tracking-wide text-white uppercase">{t('result.points')}</h2>
            <ul className="grid gap-2">
              {roundPlayers.map(({ id, info, points }, i) => {
                const imp = result.impostorIds.includes(id);
                return (
                  <motion.li
                    key={id}
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.1 + i * 0.06 }}
                    className="flex items-center gap-3 rounded-2xl bg-white/5 px-3 py-2"
                  >
                    <span aria-hidden="true">{imp ? '🔴' : '🟢'}</span>
                    <Avatar player={info} size="sm" />
                    <span className="flex min-w-0 flex-1 items-baseline gap-2">
                      <span className="truncate font-extrabold text-white">{id === you.id ? t('common.you') : info?.nickname}</span>
                      <span className="shrink-0 text-xs font-bold text-ink-300">{t(imp ? 'result.roleImpostor' : 'result.roleInnocent')}</span>
                    </span>
                    <span className={cx('font-display text-2xl', points > 0 ? 'text-good-400' : 'text-ink-300')}>
                      +<CountUp from={0} to={points} delay={0.3 + i * 0.06} duration={0.6} />
                    </span>
                  </motion.li>
                );
              })}
            </ul>
          </Panel>

          <Panel>
            <Leaderboard players={room.players} meId={you.id} gained={result.pointsDelta} title={t('result.total')} delay={0.2} />
            {!result.matchOver && result.targetScore > 0 && (
              <p className="mt-3 text-center text-sm font-bold text-sun-400">{t('result.matchTo', { points: result.targetScore })}</p>
            )}
          </Panel>

          <Panel>
            <Awards players={room.players} meId={you.id} />
          </Panel>

          {game.voteHistory.length > 0 && (
            <Panel>
              <VoteRecap game={game} playerInfo={playerInfo} meId={you.id} />
            </Panel>
          )}

          {hasWrittenClues(game) && (
            <Panel>
              <h2 className="mb-3 font-display text-lg tracking-wide text-ink-200 uppercase">{t('clues.all')}</h2>
              <ClueList game={game} playerInfo={playerInfo} meId={you.id} highlightIds={result.impostorIds} />
            </Panel>
          )}
        </motion.div>
      )}

      {stage === 2 && (
        <BottomBar>
          {you.isHost ? (
            <Button size="xl" block onClick={() => run('again', actions.playAgain)} loading={busy === 'again'} disabled={Boolean(busy)}>
              <span className="grid gap-0.5">
                <span>{t(result.matchOver ? 'result.newMatch' : 'result.newGame')}</span>
                <span className="font-sans text-xs font-bold tracking-normal normal-case opacity-85">{t('result.newGameHelp')}</span>
              </span>
            </Button>
          ) : <WaitingForHost k="result.waiting" />}
          <div className={cx('grid gap-2', you.isHost && 'grid-cols-2')}>
            {you.isHost && (
              <Button variant="ghost" size="md" className="px-2 text-sm" onClick={() => run('lobby', actions.toLobby)} loading={busy === 'lobby'} disabled={Boolean(busy)}>
                {t('result.toLobby')}
              </Button>
            )}
            <Button variant="ghost" size="md" block className="px-2 text-sm" onClick={actions.leaveRoom}>{t('result.leave')}</Button>
          </div>
        </BottomBar>
      )}
    </div>
  );
}
