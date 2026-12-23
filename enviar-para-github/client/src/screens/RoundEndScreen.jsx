// Fim da rodada sem ninguém eliminado (empate, "pular" venceu, ninguém votou ou o
// host pulou a votação). Nada recomeça sozinho: o host escolhe outra rodada — mesma
// palavra, pistas novas — ou encerrar o jogo.

import { useEffect } from 'react';
import { motion } from 'motion/react';
import { useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { playSound } from '../lib/sound.js';
import { Avatar, Button, Chip } from '../components/ui.jsx';
import { BottomBar, HostPanel, WaitingForHost, useHostAction } from '../components/HostBar.jsx';
import { ReactionBar } from '../components/Reactions.jsx';

const VERDICTS = {
  tie: { titleKey: 'roundEnd.tie', quoteKey: 'roundEnd.quoteTie' },
  skipped: { titleKey: 'roundEnd.skipped', quoteKey: 'roundEnd.quoteSkipped' },
  noVotes: { titleKey: 'roundEnd.noVotes', quoteKey: 'roundEnd.quoteNoVotes' },
  hostSkipped: { titleKey: 'roundEnd.hostSkipped', quoteKey: 'roundEnd.quoteHostSkipped' },
};

function SkipBadge() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="grid size-22 place-items-center rounded-full border-[3px] border-dashed border-white/30 bg-white/6 text-5xl" aria-hidden="true">
        ⏭️
      </span>
      <span className="font-extrabold text-white">{t('votes.skipRow')}</span>
    </div>
  );
}

/** Botão grande de decisão, com uma linha dizendo o que acontece. */
function Choice({ label, help, ...props }) {
  return (
    <Button size="lg" block className="min-h-18 py-2" {...props}>
      <span className="grid gap-0.5">
        <span>{label}</span>
        <span className="font-sans text-xs font-bold tracking-normal normal-case opacity-85">{help}</span>
      </span>
    </Button>
  );
}

export default function RoundEndScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const { game, playerInfo, you } = room;
  const last = game.voteHistory.at(-1);
  const verdict = VERDICTS[last?.verdict] ? last.verdict : 'tie';
  const tied = verdict === 'tie' ? game.tiedIds.map(playerInfo).filter(Boolean) : [];
  // Empate de um jogador com o "pular" (ex.: 2 votos em Ana x 2 pulos)
  const withSkip = tied.length === 1;

  useEffect(() => {
    playSound('tie');
  }, []);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 pt-6 pb-64 text-center">
      <div>
        <Chip tone="hot" className="px-4 py-1 text-base">{t('roundEnd.kicker', { n: game.round })}</Chip>
        <motion.h1
          initial={{ scale: 0.3, rotate: -8, opacity: 0 }}
          animate={{ scale: [0.3, 1.15, 1], rotate: [-8, 4, 0], opacity: 1 }}
          transition={{ duration: 0.6 }}
          className="mt-3 font-display text-[3.2rem] leading-none text-sun-400 sm:text-7xl"
          style={{ textShadow: '0 0 30px rgb(255 181 71 / 0.6), 0 4px 0 rgb(0 0 0 / 0.4)' }}
        >
          {t(VERDICTS[verdict].titleKey)}
        </motion.h1>
      </div>

      {tied.length > 0 && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 }} className="flex flex-wrap items-center justify-center gap-4">
          {tied.map((p, i) => (
            <div key={p.id} className="flex items-center gap-4">
              {i > 0 && <span className="font-display text-2xl text-ink-300">{t('roundEnd.vs')}</span>}
              <motion.div
                initial={{ x: i % 2 ? 60 : -60, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                transition={{ delay: 0.5 + i * 0.1, type: 'spring', stiffness: 250, damping: 16 }}
                className="flex flex-col items-center gap-2"
              >
                <Avatar player={p} size="xl" />
                <span className="font-extrabold text-white">{p.nickname}</span>
              </motion.div>
            </div>
          ))}
          {withSkip && (
            <div className="flex items-center gap-4">
              <span className="font-display text-2xl text-ink-300">{t('roundEnd.vs')}</span>
              <motion.div
                initial={{ x: 60, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                transition={{ delay: 0.6, type: 'spring', stiffness: 250, damping: 16 }}
              >
                <SkipBadge />
              </motion.div>
            </div>
          )}
        </motion.div>
      )}
      {verdict === 'skipped' && (
        <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.4, type: 'spring', stiffness: 260, damping: 14 }}>
          <SkipBadge />
          <p className="mt-2 text-sm font-bold text-ink-200">{t('roundEnd.majoritySkipped', { n: last.skipCount })}</p>
        </motion.div>
      )}

      <p className="max-w-xs text-lg text-ink-100">
        {withSkip ? t('roundEnd.quoteTieSkip', { name: tied[0].nickname }) : t(VERDICTS[verdict].quoteKey)}
      </p>
      <ReactionBar />

      <BottomBar>
        {you.isHost ? (
          <HostPanel note={t('roundEnd.question')}>
            <Choice
              label={t('roundEnd.another')}
              help={t('roundEnd.anotherHelp')}
              loading={busy === 'next'}
              disabled={Boolean(busy)}
              onClick={() => run('next', actions.nextRound)}
            />
            <Choice
              variant="ghost"
              label={t('roundEnd.end')}
              help={t(game.survivedVote ? 'roundEnd.endHelpEscaped' : 'roundEnd.endHelpNoPoints')}
              loading={busy === 'end'}
              disabled={Boolean(busy)}
              onClick={() => run('end', actions.endGame)}
            />
          </HostPanel>
        ) : <WaitingForHost k="roundEnd.waiting" />}
      </BottomBar>
    </div>
  );
}
