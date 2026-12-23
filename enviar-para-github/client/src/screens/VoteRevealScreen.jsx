// O host revelou os votos: todos aparecem ao mesmo tempo e ficam na tela até ele
// continuar. O pequeno atraso do veredito é só animação deste aparelho.

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { joinNames } from '../lib/format.js';
import { playSound, vibrate } from '../lib/sound.js';
import { Avatar, Button, cx } from '../components/ui.jsx';
import { BottomBar, HostPanel, WaitingForHost, useHostAction } from '../components/HostBar.jsx';
import { ReactionBar } from '../components/Reactions.jsx';

const VERDICT_DELAY_MS = 1400;

const VERDICTS = {
  tie: { titleKey: 'votes.tieTitle', textKey: 'votes.tieText' },
  skipped: { titleKey: 'votes.skippedTitle', textKey: 'votes.skippedText' },
  noVotes: { titleKey: 'votes.noVotesTitle', textKey: 'votes.noVotesText' },
};

/** Voto secreto: mostra só que houve um voto, não de quem. */
function SecretVote() {
  return (
    <span
      className="grid size-7 place-items-center rounded-full bg-sky-400/20 font-display text-sm text-sky-400 ring-2 ring-sky-400/60"
      aria-hidden="true"
    >
      ?
    </span>
  );
}

/** Linha do "pular" (ocupa a largura toda, abaixo dos jogadores). */
function SkipTile({ count, voters, anonymous, top, delay, playerInfo }) {
  const { t } = useI18n();
  return (
    <motion.li
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, type: 'spring', stiffness: 220, damping: 18 }}
      className={cx(
        'col-span-3 flex min-h-14 items-center gap-3 rounded-3xl border-[3px] border-dashed px-4 py-2',
        top ? 'border-sun-400 bg-sun-400/12' : 'border-white/10 bg-white/5',
        count === 0 && 'opacity-60',
      )}
    >
      <span className="text-2xl" aria-hidden="true">⏭️</span>
      <span className="font-extrabold text-white">{t('votes.skipRow')}</span>
      <span className={cx('font-display text-2xl leading-none', top ? 'text-sun-400' : 'text-ink-200')}>
        {count} <span className="text-xs">{t('common.votes', { count })}</span>
      </span>
      <span
        className="ml-auto flex flex-wrap justify-end gap-0.5"
        role="img"
        aria-label={anonymous
          ? t('votes.skippedCount', { count })
          : t('votes.skippedBy', { names: joinNames(voters.map(playerInfo)) || t('common.nobody') })}
      >
        {anonymous
          ? Array.from({ length: count }, (_, j) => <SecretVote key={j} />)
          : voters.map((voterId) => <Avatar key={voterId} player={playerInfo(voterId)} size="xs" />)}
      </span>
    </motion.li>
  );
}

/** Cartão de um jogador com os votos que ele recebeu. */
function VoteTile({ player, isMe, index, count, voters, anonymous, top, nobodyOut, stamped, playerInfo }) {
  const { t } = useI18n();
  return (
    <motion.li
      initial={{ rotateY: 90, opacity: 0 }}
      animate={{ rotateY: 0, opacity: 1 }}
      transition={{ delay: index * 0.08, type: 'spring', stiffness: 220, damping: 18 }}
      className={cx(
        'relative flex flex-col items-center gap-1 rounded-3xl border-[3px] px-1.5 py-2.5 text-center',
        top ? (nobodyOut ? 'border-sun-400 bg-sun-400/12' : 'border-bad-400 bg-bad-500/15') : 'border-white/10 bg-white/5',
      )}
    >
      <Avatar player={player} size="md" />
      <span className="w-full truncate text-sm font-extrabold text-white">{isMe ? t('common.you') : player?.nickname}</span>
      <motion.span
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ delay: 0.3 + index * 0.08, type: 'spring', stiffness: 400, damping: 12 }}
        className={cx('font-display text-2xl leading-none', top ? (nobodyOut ? 'text-sun-400' : 'text-bad-400') : 'text-ink-200')}
      >
        {count} <span className="text-xs">{t('common.votes', { count })}</span>
      </motion.span>
      <span
        className="flex min-h-7 flex-wrap justify-center gap-0.5"
        role="img"
        aria-label={anonymous
          ? t('votes.secretCount', { count })
          : t('votes.votedBy', { names: joinNames(voters.map(playerInfo)) || t('common.nobody') })}
      >
        {(anonymous ? Array.from({ length: count }, (_, j) => j) : voters).map((voter, j) => (
          <motion.span
            key={voter}
            initial={{ y: -30, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.5 + index * 0.08 + j * 0.06 }}
          >
            {anonymous ? <SecretVote /> : <Avatar player={playerInfo(voter)} size="xs" />}
          </motion.span>
        ))}
      </span>
      {stamped && (
        <span
          className="stamp pointer-events-none absolute inset-x-[4%] top-7 mx-auto max-w-32 rounded-lg border-[3px] border-bad-400 bg-ink-950/70 py-0.5 font-display text-sm tracking-wider text-bad-400"
          aria-hidden="true"
        >
          {t('votes.eliminatedStamp')}
        </span>
      )}
    </motion.li>
  );
}

export default function VoteRevealScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const { game, playerInfo, you } = room;
  const record = game.voteHistory.at(-1);
  const nobodyOut = !record?.eliminatedId;
  const [showVerdict, setShowVerdict] = useState(false);

  useEffect(() => {
    playSound('go');
    vibrate(50);
    const id = setTimeout(() => {
      setShowVerdict(true);
      playSound(nobodyOut ? 'tie' : 'vote');
    }, VERDICT_DELAY_MS);
    return () => clearTimeout(id);
  }, [nobodyOut]);

  if (!record) return null;
  const byTarget = {};
  record.votes.forEach((v) => (byTarget[v.targetId] ||= []).push(v.voterId));
  const ordered = [...game.participants].sort((a, b) => (record.tallies[b] || 0) - (record.tallies[a] || 0));
  const skipCount = record.skipCount || 0;
  const max = Math.max(0, skipCount, ...Object.values(record.tallies));
  const eliminated = playerInfo(record.eliminatedId);
  const anonymous = Boolean(game.anonymousVotes);
  const skipTop = skipCount > 0 && skipCount === max;
  const verdict = VERDICTS[record.verdict] || VERDICTS.tie;
  const tieWithSkip = record.verdict === 'tie' && skipTop;

  return (
    <div className="flex flex-1 flex-col pb-44">
      <h1 className="text-center font-display text-4xl text-white text-outline">{t('votes.title')}</h1>
      {anonymous && <p className="text-center text-xs font-extrabold tracking-widest text-sky-400 uppercase">{t('votes.secretNote')}</p>}

      <div className="mt-3 grid gap-3">
        {/* Veredito no topo: visível sem rolar, mesmo em celulares pequenos */}
        <div className="min-h-[104px]">
          <AnimatePresence>
            {showVerdict && (
              <motion.div
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 260, damping: 16 }}
                className={cx(
                  'rounded-3xl border-2 px-4 py-3 text-center',
                  nobodyOut ? 'border-sun-400/70 bg-sun-400/12' : 'border-bad-400/70 bg-bad-500/12',
                )}
                role="status"
              >
                {nobodyOut ? (
                  <>
                    <p className="font-display text-4xl leading-tight text-sun-400">{t(verdict.titleKey)}</p>
                    <p className="text-sm text-ink-200">{t(tieWithSkip ? 'votes.tieSkipText' : verdict.textKey)}</p>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-extrabold tracking-[0.25em] text-ink-300 uppercase">{t('votes.eliminated')}</p>
                    <div className="mt-1 flex items-center justify-center gap-3">
                      <Avatar player={eliminated} size="md" />
                      <p className={cx('truncate font-display text-white', eliminated?.nickname.length > 11 ? 'text-2xl' : 'text-4xl')}>{eliminated?.nickname}</p>
                    </div>
                    <p className="mt-0.5 text-sm text-ink-200">{t('votes.wasIt')}</p>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <ul className="grid grid-cols-3 gap-2 sm:gap-3">
          {ordered.map((id, i) => {
            const count = record.tallies[id] || 0;
            return (
              <VoteTile
                key={id}
                player={playerInfo(id)}
                isMe={id === you.id}
                index={i}
                count={count}
                voters={byTarget[id] || []}
                anonymous={anonymous}
                top={count === max && max > 0}
                nobodyOut={nobodyOut}
                stamped={showVerdict && id === record.eliminatedId}
                playerInfo={playerInfo}
              />
            );
          })}
          <SkipTile
            count={skipCount}
            voters={record.skips || []}
            anonymous={anonymous}
            top={skipTop}
            delay={ordered.length * 0.08}
            playerInfo={playerInfo}
          />
        </ul>
        <ReactionBar className="mt-1" />
      </div>

      <BottomBar>
        {you.isHost ? (
          <HostPanel>
            <Button size="lg" block loading={Boolean(busy)} onClick={() => run('continue', actions.continueAfterVotes)}>
              {t('votes.continue')}
            </Button>
          </HostPanel>
        ) : <WaitingForHost />}
      </BottomBar>
    </div>
  );
}
