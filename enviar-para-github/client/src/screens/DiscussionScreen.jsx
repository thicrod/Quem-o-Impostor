import { useState } from 'react';
import { motion } from 'motion/react';
import { useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { Avatar, Button, Chip, cx } from '../components/ui.jsx';
import { ChatInput, ChatMessages } from '../components/Chat.jsx';
import { ClueList, hasWrittenClues } from '../components/ClueList.jsx';
import { ConfirmStep, HostPanel, WaitingForHost, useHostAction } from '../components/HostBar.jsx';
import { SpectatorBanner } from '../components/Shell.jsx';
import { PlayerStrip } from '../components/PlayerStrip.jsx';
import { ReactionBar } from '../components/Reactions.jsx';

function ClueStrip({ game, playerInfo }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const clues = game.clues;
  return (
    <div className="glass rounded-2xl">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between px-3 py-2 text-left text-xs font-extrabold tracking-widest text-ink-200 uppercase"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{t('clues.count', { count: clues.filter((c) => c.text).length })}</span>
        <span aria-hidden="true">{t(open ? 'clues.collapse' : 'clues.seeAll')}</span>
      </button>
      <ul className={cx('relative gap-1.5 px-3 pb-2.5', open ? 'grid grid-cols-2' : 'no-scrollbar flex overflow-x-auto')}>
        {clues.map((c) => {
          const p = playerInfo(c.playerId);
          return (
            <li key={`${c.pass}-${c.playerId}`} className="flex shrink-0 items-center gap-1.5 rounded-xl bg-ink-950/60 py-1 pr-2.5 pl-1">
              <Avatar player={p} size="xs" />
              <span className="max-w-28 truncate text-sm">
                <span className="font-bold text-ink-300">{p?.nickname}:</span>{' '}
                <span className={cx('font-extrabold', c.text ? 'text-white' : 'text-ink-300 italic')}>{c.text ?? '—'}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Conversa por voz: o app só lembra que a discussão acontece na chamada. */
function CallBanner({ big }) {
  const { t } = useI18n();
  return (
    <div
      className={cx(
        'glass flex items-center gap-3 rounded-3xl px-4',
        // Com as pistas na tela, em celulares baixos o aviso some: o subtítulo já diz para falar na chamada.
        big ? 'min-h-0 flex-1 flex-col justify-center overflow-hidden text-center [@media(max-height:720px)]:gap-2' : 'py-3 [@media(max-height:720px)]:hidden',
      )}
    >
      <span className={cx('relative grid shrink-0 place-items-center rounded-full bg-good-500/15', big ? 'size-24 text-5xl [@media(max-height:720px)]:size-14 [@media(max-height:720px)]:text-2xl' : 'size-12 text-2xl')} aria-hidden="true">
        <motion.span
          className="absolute inset-0 rounded-full border-2 border-good-400/60"
          animate={{ scale: [1, 1.35], opacity: [0.8, 0] }}
          transition={{ repeat: Infinity, duration: 1.6, ease: 'easeOut' }}
        />
        📞
      </span>
      <div className="min-w-0">
        <p className={cx('font-display leading-tight text-white', big ? 'text-3xl' : 'text-xl')}>{t('discussion.callTitle')}</p>
        <p className={cx('leading-snug text-ink-200', big ? 'mt-1 text-sm' : 'text-[13px]')}>{t('discussion.callText')}</p>
      </div>
    </div>
  );
}

/** O host abre a votação ou pula ela inteira. Quantos estão prontos é só uma referência. */
function HostDiscussionControls({ ready, total }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const [confirming, setConfirming] = useState(false);
  return (
    <HostPanel note={ready === total ? t('discussion.allReady') : t('discussion.readyNote', { n: ready, total })}>
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" className="px-2" loading={busy === 'open'} disabled={Boolean(busy)} onClick={() => run('open', actions.startVoting)}>
          {t('discussion.openVoting')}
        </Button>
        <Button variant="ghost" size="sm" className="px-2" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>
          {t('discussion.skipVoting')}
        </Button>
      </div>
      <ConfirmStep
        open={confirming}
        title={t('discussion.skipTitle')}
        confirmLabel={t('discussion.skipVoting')}
        cancelLabel={t('discussion.keepTalking')}
        busy={busy === 'skip'}
        onConfirm={() => run('skip', actions.skipVoting)}
        onClose={() => setConfirming(false)}
      >
        {t('discussion.skipText')}
      </ConfirmStep>
    </HostPanel>
  );
}

export default function DiscussionScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const { game, you, playerInfo } = room;
  const byVoice = game.discussionMode === 'call';
  const written = hasWrittenClues(game);
  // "Pronto para votar" é um recado para o host: ele mesmo não entra na conta.
  const waitingFor = game.participants.filter((id) => id !== room.hostId);
  const ready = waitingFor.filter((id) => game.readyIds.includes(id)).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 pb-2">
      <div>
        <h1 className="font-display text-4xl leading-none text-white text-outline">{t('discussion.title')}</h1>
        <p className="mt-1 text-sm text-ink-200 [@media(max-height:720px)]:hidden">{t(byVoice ? 'discussion.subtitleCall' : 'discussion.subtitleChat')}</p>
      </div>

      {!you.isParticipant && <SpectatorBanner />}

      <PlayerStrip room={room} />

      {byVoice ? (
        <>
          <CallBanner big={!written} />
          {written && (
            <section className="glass min-h-0 flex-1 overflow-y-auto rounded-3xl p-3" aria-label={t('clues.listTitle')}>
              <h2 className="mb-2 px-1 font-display text-lg tracking-wide text-ink-200 uppercase">📝 {t('clues.listTitle')}</h2>
              <ClueList game={game} playerInfo={playerInfo} meId={you.id} />
            </section>
          )}
        </>
      ) : (
        <>
          <ClueStrip game={game} playerInfo={playerInfo} />
          <ChatMessages className="glass flex-1 rounded-3xl px-2 short:h-44 short:flex-none" />
        </>
      )}

      <div className="grid gap-2">
        {byVoice && <ReactionBar />}
        {you.isParticipant && !you.isHost && (
          <motion.div layout className="flex items-center gap-2">
            <Button
              variant={you.ready ? 'success' : 'ghost'}
              size="sm"
              className="flex-1"
              onClick={actions.toggleReady}
              aria-pressed={you.ready}
            >
              {t(you.ready ? 'discussion.readyDone' : 'discussion.ready')}
            </Button>
            <Chip tone={ready > 0 ? 'good' : 'default'} className="h-11 px-3 text-sm" aria-live="polite">
              {t('discussion.readyCount', { n: ready, total: waitingFor.length })}
            </Chip>
          </motion.div>
        )}
        {!byVoice && <ChatInput disabled={!you.isParticipant} disabledText={t('discussion.chatSpectator')} />}
        {you.isHost ? <HostDiscussionControls ready={ready} total={waitingFor.length} /> : byVoice && <WaitingForHost className="py-2" />}
      </div>
    </div>
  );
}
