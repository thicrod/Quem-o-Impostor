import { useState } from 'react';
import { motion } from 'motion/react';
import { Rich, useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { joinNames } from '../lib/format.js';
import { playSound, vibrate } from '../lib/sound.js';
import { Button, cx } from '../components/ui.jsx';
import { DoneRow } from '../components/SeenProgress.jsx';
import { ConfirmStep, HostPanel, WaitingForHost, useHostAction } from '../components/HostBar.jsx';
import { Logo, SpectatorBanner } from '../components/Shell.jsx';
import { ImpostorHint } from '../components/ImpostorHint.jsx';
import { BigWord } from '../components/SecretWord.jsx';

function CardFace({ card }) {
  const { t } = useI18n();
  const impostor = card.role === 'impostor';
  return (
    // container-type: size → as medidas em cqh/cqw são % da carta, que muda de tamanho com o celular.
    <div
      className={cx(
        'absolute inset-0 rounded-[2rem] border-4 p-[7%] text-center backface-hidden [container-type:size] short:p-3.5',
        impostor
          ? 'border-bad-400 bg-[radial-gradient(circle_at_50%_20%,#4a0f24,#1a0820_70%)] shadow-glow-bad'
          : 'border-good-400 bg-[radial-gradient(circle_at_50%_20%,#0f3d33,#0b1a26_70%)] shadow-glow-good',
      )}
      style={{ transform: 'rotateY(180deg)' }}
      data-testid="card-face"
      data-role={card.role}
    >
      <div className="flex h-full flex-col items-center justify-center gap-[min(0.75rem,3cqh)]">
        <span className="text-[min(3rem,13cqh)] leading-none short:hidden" aria-hidden="true">{impostor ? '🔴' : '🟢'}</span>
        <p className={cx('font-display text-[min(2.25rem,12cqh)] leading-tight tracking-wide', impostor ? 'text-bad-400' : 'text-good-400')}>
          {t(impostor ? 'common.impostor' : 'common.innocent')}
        </p>
        {impostor ? (
          <>
            {card.word && (
              <div className="w-full rounded-2xl bg-white/8 px-3 py-[min(0.625rem,2.5cqh)]">
                <p className="text-xs font-extrabold tracking-widest text-ink-300 uppercase">{t('card.yourWord')}</p>
                <BigWord text={card.word} max={1.875} />
              </div>
            )}
            <ImpostorHint card={card} />
          </>
        ) : (
          <>
            <p className="text-xs leading-tight font-extrabold tracking-widest text-ink-300 uppercase">{t('card.yourWordIs')}</p>
            <BigWord text={card.word} max={2.6} data-testid="card-word" />
            <p className="text-[clamp(0.75rem,3.8cqh,0.875rem)] leading-snug text-ink-200">{t('card.innocentTip')}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** O host começa as pistas quando quiser; se alguém ainda não viu a carta, avisa antes. */
function StartCluesPanel({ missing }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const { busy, run } = useHostAction();
  const [confirming, setConfirming] = useState(false);
  const start = () => run('clues', actions.startClues);
  return (
    <HostPanel className="mt-3">
      <Button size="lg" block loading={Boolean(busy)} onClick={() => (missing.length ? setConfirming(true) : start())}>
        {t('card.startClues')}
      </Button>
      <ConfirmStep
        open={confirming}
        title={t('card.startAnywayTitle')}
        busy={Boolean(busy)}
        onConfirm={start}
        onClose={() => setConfirming(false)}
      >
        <Rich k="card.startAnywayText" vars={{ names: joinNames(missing) }} />
      </ConfirmStep>
    </HostPanel>
  );
}

export default function RevealScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { actions } = useGame();
  const [flipped, setFlipped] = useState(false);
  const [everSeen, setEverSeen] = useState(false);
  const [sending, setSending] = useState(false);
  const { game, you, playerInfo } = room;
  const card = you.card;
  const confirmed = you.seen;
  const missing = game.participants.filter((id) => !game.seenIds.includes(id)).map(playerInfo);

  const toggle = () => {
    if (!card) return;
    const next = !flipped;
    setFlipped(next);
    if (next) {
      setEverSeen(true);
      playSound('reveal');
      vibrate(card.role === 'impostor' ? [60, 40, 60] : 30);
    }
  };

  const confirm = async () => {
    setSending(true);
    setFlipped(false);
    const res = await actions.markSeen();
    setSending(false);
    if (!res.ok) actions.toastError(res);
  };

  return (
    <div className="flex flex-1 flex-col items-center pb-6">
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="w-full text-center">
        <p className="text-xs font-extrabold tracking-[0.25em] text-sky-400 uppercase">{t('card.game', { n: game.number })}</p>
        <h1 className="font-display text-4xl text-white text-outline">{t('card.title')}</h1>
        {!confirmed && (
          <p className="mx-auto mt-1 max-w-xs text-sm text-ink-200 short:max-w-none">{t(game.mode === 'similar' ? 'card.secretSimilar' : 'card.secretTheme')}</p>
        )}
      </motion.div>

      {!you.isParticipant && <div className="mt-4 w-full"><SpectatorBanner /></div>}

      {card && (
        // Depois de vista, a carta encolhe: os botões do host têm que caber sem rolar.
        // Com o celular deitado ela também deita (em pé, teria menos de 150px de largura).
        <div
          className={cx('perspective mt-5 w-full transition-[max-width] duration-300 short:mt-3', confirmed ? 'short:!max-w-xs' : 'short:!max-w-md')}
          style={{ maxWidth: confirmed ? 'min(200px, 27dvh)' : 'min(300px, 40dvh)' }}
        >
          <motion.button
            type="button"
            onClick={toggle}
            disabled={confirmed}
            aria-label={t(flipped ? 'card.hide' : 'card.reveal')}
            aria-pressed={flipped}
            className="preserve-3d relative block aspect-[3/4] w-full rounded-[2rem] short:aspect-[2/1]"
            initial={{ y: 60, opacity: 0, rotate: -6 }}
            animate={{ y: 0, opacity: 1, rotate: 0, rotateY: flipped ? 180 : 0 }}
            transition={{ type: 'spring', stiffness: 160, damping: 18 }}
            whileTap={{ scale: 0.97 }}
          >
            {/* Verso (fechada) */}
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 overflow-hidden short:gap-2 rounded-[2rem] border-4 border-hot-400/80 bg-[radial-gradient(circle_at_30%_20%,var(--color-ink-600),var(--color-ink-850)_65%)] shadow-glow-hot backface-hidden">
              <div
                className="absolute inset-0 opacity-20"
                style={{ backgroundImage: 'repeating-linear-gradient(45deg, #fff 0 2px, transparent 2px 18px)' }}
                aria-hidden="true"
              />
              <div className="animate-float"><Logo size={confirmed ? 'md' : 'lg'} /></div>
              <p className={cx('relative px-2 text-center font-display text-white', confirmed ? 'text-lg leading-tight' : 'text-2xl')}>
                {t(confirmed ? 'card.stored' : 'card.tapToReveal')}
              </p>
              <p className={cx('relative text-center text-xs font-bold text-ink-200', confirmed ? 'px-3' : 'px-6')}>
                {t(confirmed ? 'card.peekAgain' : 'card.dontShow')}
              </p>
            </div>
            <CardFace card={card} />
          </motion.button>
        </div>
      )}

      <div className="mt-auto w-full max-w-sm pt-6">
        {card && !confirmed && (
          <Button size="xl" variant="success" block disabled={!everSeen} loading={sending} onClick={confirm}>
            {t('card.seen')}
          </Button>
        )}
        {card && !confirmed && !everSeen && (
          <p className="mt-2 text-center text-sm font-bold text-ink-300">{t('card.revealFirst')}</p>
        )}
        {(confirmed || !card) && (
          <>
            <div className="glass rounded-3xl p-4">
              <DoneRow ids={game.participants} doneIds={game.seenIds} playerInfo={playerInfo} label={t('card.waitingAll')} />
            </div>
            {you.isHost ? <StartCluesPanel missing={missing} /> : <WaitingForHost className="mt-3" />}
          </>
        )}
      </div>
    </div>
  );
}
