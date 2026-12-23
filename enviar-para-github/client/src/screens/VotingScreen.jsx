import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Rich, useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { joinNames } from '../lib/format.js';
import { playSound, vibrate } from '../lib/sound.js';
import { Avatar, Button, Chip, cx } from '../components/ui.jsx';
import { DoneRow } from '../components/SeenProgress.jsx';
import { cluesByPlayer } from '../components/ClueList.jsx';
import { BottomBar, ConfirmStep, HostPanel, WaitingForHost, useHostAction } from '../components/HostBar.jsx';
import { SpectatorBanner } from '../components/Shell.jsx';
import { MarkBadge } from '../components/PlayerStrip.jsx';
import { useNotes } from '../lib/notes.js';

const SKIP = 'skip';

/** A votação só termina quando o host revela os votos (ou pula a votação). */
function HostVotingControls({ game, playerInfo }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const [asking, setAsking] = useState(null); // 'close' | 'skip'
  const missing = game.participants.filter((id) => !game.votedIds.includes(id)).map(playerInfo);
  const reveal = () => run('close', actions.closeVoting);
  return (
    <HostPanel note={missing.length ? undefined : t('voting.allVoted')}>
      <div className="grid grid-cols-[3fr_2fr] gap-2">
        <Button
          variant={missing.length ? 'secondary' : 'primary'}
          size="sm"
          className="px-2"
          loading={busy === 'close'}
          disabled={Boolean(busy)}
          onClick={() => (missing.length ? setAsking('close') : reveal())}
        >
          {t('voting.revealVotes', { n: game.votedIds.length, total: game.participants.length })}
        </Button>
        <Button variant="ghost" size="sm" className="px-2" disabled={Boolean(busy)} onClick={() => setAsking('skip')}>
          {t('discussion.skipVoting')}
        </Button>
      </div>
      <ConfirmStep
        open={asking === 'close'}
        title={t('voting.closeTitle')}
        busy={busy === 'close'}
        onConfirm={reveal}
        onClose={() => setAsking(null)}
      >
        <Rich k="voting.closeText" vars={{ names: joinNames(missing) }} />
      </ConfirmStep>
      <ConfirmStep
        open={asking === 'skip'}
        title={t('discussion.skipTitle')}
        confirmLabel={t('discussion.skipVoting')}
        cancelLabel={t('voting.keepVoting')}
        busy={busy === 'skip'}
        onConfirm={() => run('skip', actions.skipVoting)}
        onClose={() => setAsking(null)}
      >
        {t('discussion.skipTextVoting')}
      </ConfirmStep>
    </HostPanel>
  );
}

export default function VotingScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const { game, you, playerInfo } = room;
  const [selected, setSelected] = useState(null);
  const { marks } = useNotes(room);
  const [sending, setSending] = useState(false);
  const voted = you.votedFor;
  const clues = cluesByPlayer(game);
  const tied = new Set(game.tiedIds);
  const target = selected && selected !== SKIP ? playerInfo(selected) : null;
  const skipped = voted === SKIP;
  const skipChosen = (voted || selected) === SKIP;
  const tiedNames = [...tied].map((id) => playerInfo(id)?.nickname).filter(Boolean);
  const canVote = you.isParticipant && !voted;

  const confirm = async () => {
    if (!selected) return;
    setSending(true);
    const res = selected === SKIP ? await actions.skipVote() : await actions.castVote(selected);
    setSending(false);
    if (res.ok) {
      playSound('vote');
      vibrate(40);
    } else {
      playSound('error');
      actions.toastError(res);
    }
  };

  const optionLabel = (id) => {
    const name = id === you.id ? t('voting.optionMe', { name: playerInfo(id)?.nickname }) : playerInfo(id)?.nickname;
    if (game.playMode === 'call') return t('voting.optionPlain', { name });
    return t('voting.option', { name, clues: (clues[id] || []).join(', ') || t('voting.noClues') });
  };

  return (
    <div className={cx('grid gap-4', you.isHost ? (canVote ? 'pb-60' : 'pb-44') : 'pb-36')}>
      <div>
        <p className="text-xs font-extrabold tracking-[0.25em] text-hot-400 uppercase">
          {t('voting.kicker', { n: game.round })}
          {game.anonymousVotes && <span className="ml-2 text-sky-400">· {t('voting.secret')}</span>}
        </p>
        <h1 className="font-display text-[2.1rem] leading-none text-white text-outline sm:text-5xl">{t('voting.title')}</h1>
      </div>

      {!you.isParticipant && <SpectatorBanner />}

      {tiedNames.length > 0 && (
        <p className="rounded-2xl border border-sun-400/40 bg-sun-400/10 px-4 py-2.5 text-sm font-bold text-sun-400">
          {tiedNames.length === 1
            ? t('voting.tiedWithSkip', { name: tiedNames[0] })
            : t('voting.tiedBefore', { names: tiedNames.join(', ') })}
        </p>
      )}

      <AnimatePresence mode="wait">
        {voted ? (
          <motion.div
            key="done"
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="rounded-3xl border-2 border-good-400/60 bg-good-500/12 px-4 py-3 text-center"
            role="status"
          >
            <p className="font-display text-2xl text-good-400">{t('voting.confirmed')}</p>
            <p className="text-sm text-ink-200">
              {skipped ? <Rich k="voting.youSkipped" /> : <Rich k="voting.youVoted" vars={{ name: playerInfo(voted)?.nickname }} />}{' '}
              {t(game.anonymousVotes ? 'voting.revealSecret' : 'voting.revealLater')}
            </p>
          </motion.div>
        ) : you.isParticipant ? (
          <motion.p key="choose" className="text-center font-display text-xl text-ink-200" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {t('voting.choose')}
          </motion.p>
        ) : null}
      </AnimatePresence>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t('voting.listLabel')}>
        {game.participants.map((id, i) => {
          const p = playerInfo(id);
          const isMe = id === you.id;
          const chosen = (voted || selected) === id;
          const disabled = isMe || !canVote;
          return (
            <motion.li
              key={id}
              role="presentation"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
            >
              <motion.button
                type="button"
                role="radio"
                aria-checked={chosen}
                aria-label={optionLabel(id)}
                disabled={disabled}
                whileTap={disabled ? undefined : { scale: 0.95 }}
                onClick={() => {
                  setSelected(id);
                  playSound('click');
                }}
                className={cx(
                  'relative flex h-full w-full flex-col items-center gap-1.5 rounded-3xl border-[3px] px-2 pt-4 pb-3 text-center transition-colors',
                  chosen
                    ? 'border-hot-400 bg-hot-500/20 shadow-glow-hot'
                    : 'border-white/10 bg-white/5 enabled:hover:border-white/30',
                  isMe && 'opacity-50',
                  tied.has(id) && !chosen && 'border-sun-400/60',
                )}
              >
                {chosen && (
                  <motion.span
                    layoutId="vote-mark"
                    className="absolute -top-3 right-3 rounded-full bg-hot-500 px-2.5 py-0.5 text-xs font-black text-white"
                  >
                    {t(voted ? 'voting.yourVote' : 'voting.chosen')}
                  </motion.span>
                )}
                <MarkBadge mark={marks[id]} className="absolute top-2 left-2" />
                <Avatar player={p} size="lg" showStatus />
                <span className="w-full truncate text-lg font-extrabold text-white">{p?.nickname}</span>
                {isMe && <Chip tone="hot">{t('common.you')}</Chip>}
                <span className="flex flex-wrap justify-center gap-1">
                  {(clues[id] || []).map((c, idx) => (
                    <span key={idx} className="rounded-lg bg-ink-950/60 px-2 py-0.5 text-xs font-bold text-ink-100">{c}</span>
                  ))}
                </span>
              </motion.button>
            </motion.li>
          );
        })}
        {/* Pular: se o "pular" vencer ou empatar no topo, ninguém sai */}
        <motion.li
          role="presentation"
          className="col-span-2 sm:col-span-3"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: game.participants.length * 0.05 }}
        >
          <motion.button
            type="button"
            role="radio"
            aria-checked={skipChosen}
            aria-label={t('voting.skipLabel')}
            disabled={!canVote}
            whileTap={canVote ? { scale: 0.97 } : undefined}
            onClick={() => {
              setSelected(SKIP);
              playSound('click');
            }}
            className={cx(
              'relative flex min-h-16 w-full items-center gap-3 rounded-3xl border-[3px] border-dashed px-4 py-2.5 text-left transition-colors',
              skipChosen ? 'border-sky-400 bg-sky-400/15 shadow-glow-sky' : 'border-white/15 bg-white/4 enabled:hover:border-white/30',
            )}
          >
            {skipChosen && (
              <motion.span
                layoutId="vote-mark"
                className="absolute -top-3 right-3 rounded-full bg-sky-400 px-2.5 py-0.5 text-xs font-black text-ink-950"
              >
                {t(voted ? 'voting.yourVote' : 'voting.chosen')}
              </motion.span>
            )}
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white/8 text-2xl" aria-hidden="true">⏭️</span>
            <span className="min-w-0">
              <span className="block font-display text-xl text-white">{t('voting.skip')}</span>
              <span className="block text-xs text-ink-300">{t('voting.skipHelp')}</span>
            </span>
          </motion.button>
        </motion.li>
      </ul>

      <div className="glass rounded-3xl p-4">
        <DoneRow ids={game.participants} doneIds={game.votedIds} playerInfo={playerInfo} label={t('voting.voted')} />
      </div>

      <BottomBar>
        {canVote && (
          <Button size={you.isHost ? 'lg' : 'xl'} block disabled={!selected} loading={sending} onClick={confirm}>
            <span className="truncate">
              {target ? t('voting.voteFor', { name: target.nickname }) : t(selected === SKIP ? 'voting.confirmSkip' : 'voting.pickFirst')}
            </span>
          </Button>
        )}
        {you.isHost ? <HostVotingControls game={game} playerInfo={playerInfo} /> : !canVote && <WaitingForHost />}
      </BottomBar>
    </div>
  );
}
