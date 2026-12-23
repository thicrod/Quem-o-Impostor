import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Rich, useI18n } from '../i18n/react.jsx';
import { useGame, useRoom } from '../hooks/useGame.jsx';
import { canShare, copyText, roomLink, shareRoom } from '../lib/format.js';
import { playSound } from '../lib/sound.js';
import { Button, Panel, SectionTitle, cx } from '../components/ui.jsx';
import { EmptySlot, LobbyPlayerCard } from '../components/PlayerCard.jsx';
import { AvatarPicker } from '../components/AvatarPicker.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { CategoryPicker } from '../components/CategoryPicker.jsx';
import { Modal } from '../components/Shell.jsx';
import { QrCode } from '../components/QrCode.jsx';
import { ReactionBar } from '../components/Reactions.jsx';
import { Leaderboard } from '../components/Leaderboard.jsx';
import { HowToPlay } from '../components/HowToPlay.jsx';

function RoomCodeCard({ code }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const onCopy = async () => {
    const ok = await copyText(code);
    playSound('click');
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else {
      actions.toast(t('lobby.copyFailed', { code }), 'warn');
    }
  };

  const onShare = async () => {
    const result = await shareRoom(code, t);
    if (result === 'copied') actions.toast(t('lobby.linkCopied'), 'join');
    if (result === 'failed') actions.toast(t('lobby.shareFailed', { code }), 'warn');
  };

  return (
    <Panel className="relative overflow-hidden text-center">
      <div className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full bg-hot-500/25 blur-3xl" aria-hidden="true" />
      <p className="text-xs font-extrabold tracking-[0.2em] text-ink-300 uppercase">{t('lobby.code')}</p>
      <p className="mt-2 flex justify-center gap-1.5 sm:gap-2" aria-label={t('lobby.codeSpelled', { code: code.split('').join(' ') })}>
        {code.split('').map((ch, i) => (
          <motion.span
            key={`${ch}-${i}`}
            initial={{ rotateX: 90, opacity: 0 }}
            animate={{ rotateX: 0, opacity: 1 }}
            transition={{ delay: 0.08 * i, type: 'spring', stiffness: 300, damping: 18 }}
            className="grid h-14 w-11 place-items-center rounded-xl border border-white/15 bg-ink-950/70 font-mono text-3xl font-black text-white shadow-[inset_0_-3px_0_rgb(255_255_255/0.08)] sm:h-16 sm:w-13 sm:text-4xl"
            aria-hidden="true"
          >
            {ch}
          </motion.span>
        ))}
      </p>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2.5">
        <Button variant={copied ? 'success' : 'ghost'} size="md" className="px-1 text-[13px] whitespace-nowrap min-[350px]:px-2 min-[350px]:text-[15px]" onClick={onCopy} aria-live="polite">
          {t(copied ? 'lobby.copied' : 'lobby.copy')}
        </Button>
        <Button variant="secondary" size="md" className="px-1 text-[13px] whitespace-nowrap min-[350px]:px-2 min-[350px]:text-[15px]" onClick={onShare}>
          {t(canShare() ? 'lobby.send' : 'lobby.link')}
        </Button>
        <Button variant="ghost" size="md" className="px-3 text-[15px]" onClick={() => setQrOpen(true)} aria-label={t('lobby.qrShow')}>
          {t('lobby.qr')}
        </Button>
      </div>
      <Modal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        title={t('lobby.qrTitle')}
        actions={<Button variant="ghost" size="md" onClick={() => setQrOpen(false)}>{t('common.close')}</Button>}
      >
        <div className="flex flex-col items-center gap-3 pt-2">
          {qrOpen && <QrCode text={roomLink(code)} />}
          <p className="text-center text-sm"><Rich k="lobby.qrText" vars={{ code }} strong="font-mono text-white" /></p>
        </div>
      </Modal>
    </Panel>
  );
}

/** Quantas palavras dos temas escolhidos ninguém da sala viu ainda (só o host recebe). */
function FreshWords({ words }) {
  const { t } = useI18n();
  if (!words) return null;
  const few = words.fresh < 15;
  const fmt = (n) => n.toLocaleString(t.lang);
  let text = t('themes.fresh', { n: fmt(words.fresh) });
  if (words.fresh === 0) text = t('themes.freshNone');
  else if (few) text = t('themes.freshFew', { count: words.fresh });
  return (
    <p className={cx('text-[13px] leading-snug font-bold', few ? 'text-sun-400' : 'text-good-400')} role="status">
      {text}
      {!few && words.fresh < words.total && <span className="font-semibold text-ink-300"> {t('themes.freshOf', { total: fmt(words.total) })}</span>}
    </p>
  );
}

/** As regras atuais em frases curtas (um quadradinho por regra). */
function ruleTiles(s, t) {
  const inCall = s.playMode === 'call';
  return [
    { key: 'play', icon: inCall ? '📞' : '⌨️', text: t(inCall ? 'rules.call' : 'rules.text') },
    !inCall && (s.discussionMode === 'chat'
      ? { key: 'discussion', icon: '💬', text: t('rules.chat') }
      : { key: 'discussion', icon: '🗣️', text: t('rules.voice') }),
    { key: 'impostors', icon: '🕵️', text: t('rules.impostors', { count: s.impostorCount }) },
    s.impostorMode === 'similar'
      ? { key: 'mode', icon: '🎭', text: t('rules.similar') }
      : { key: 'mode', icon: '🙈', text: t('rules.noWord') },
    s.impostorMode === 'noWord' && s.impostorHint === 'letters' && { key: 'hint', icon: '🍀', text: t('rules.letters') },
    { key: 'theme', icon: '🤫', text: t('rules.secretTheme') },
    { key: 'laps', icon: '🔁', text: t('rules.laps', { count: s.clueRounds }) },
    s.anonymousVotes && { key: 'votes', icon: '🕶️', text: t('rules.secretVotes') },
    s.targetScore > 0 && { key: 'target', icon: '🏁', text: t('rules.match', { points: s.targetScore }) },
  ].filter(Boolean);
}

/**
 * Para quem não é host: em vez de uma lista enorme de botões travados, um
 * resumo das regras. Quando o host muda algo, o quadradinho novo "pula" na tela.
 * O tema das palavras não aparece aqui: ele é segredo (o servidor nem manda).
 */
function RulesSummary({ s, hostName }) {
  const { t } = useI18n();
  return (
    <Panel>
      <SectionTitle right={hostName && <span className="max-w-[45%] truncate text-xs font-bold text-ink-300">{t('rules.hostPicks', { name: hostName })}</span>}>
        {t('rules.title')}
      </SectionTitle>
      <ul className="grid grid-cols-2 gap-2" aria-label={t('rules.list')} aria-live="polite">
        <AnimatePresence mode="popLayout" initial={false}>
          {ruleTiles(s, t).map((rule) => (
            <motion.li
              key={`${rule.key}|${rule.text}`}
              layout
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.6, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 26 }}
              className="flex min-w-0 items-start gap-2 rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-[13px] leading-snug font-bold text-ink-100"
            >
              <span className="text-base leading-5" aria-hidden="true">{rule.icon}</span>
              <span className="min-w-0">{rule.text}</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <p className="mt-3 text-[13px] leading-snug text-ink-300">
        {t(s.playMode === 'call' ? 'setup.playCallHelp' : 'setup.playTextHelp')}{' '}
        {t(s.impostorMode === 'similar' ? 'setup.modeSimilarHelp' : 'setup.modeNoWordHelp')}
      </p>
    </Panel>
  );
}

function Setting({ title, help, children }) {
  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-extrabold tracking-wide text-ink-100 uppercase">{title}</h3>
      </div>
      {children}
      {help && <p className="text-[13px] leading-snug text-ink-300">{help}</p>}
    </div>
  );
}

function AdvancedSettings({ s, options, update }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const changed = s.clueRounds !== 1 || s.anonymousVotes || s.targetScore > 0;
  return (
    <div className="rounded-2xl border border-white/10 bg-white/4">
      <button
        type="button"
        className="flex min-h-12 w-full items-center justify-between gap-2 px-4 text-left text-sm font-extrabold tracking-wide text-ink-100 uppercase"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{t('setup.more')} {changed && <span className="ml-1 inline-block size-2 rounded-full bg-sun-400 align-middle" role="img" aria-label={t('setup.changed')} />}</span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} aria-hidden="true">⌄</motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="grid gap-5 px-4 pt-1 pb-4">
              <Setting title={t('setup.laps')} help={t('setup.lapsHelp')}>
                <Segmented
                  label={t('setup.laps')}
                  name="clueRounds"
                  value={s.clueRounds}
                  onChange={(clueRounds) => update({ clueRounds })}
                  options={options.clueRounds.map((v) => ({ value: v, label: t('setup.lapsOption', { count: v }) }))}
                />
              </Setting>
              <Setting title={t('setup.votes')} help={t(s.anonymousVotes ? 'setup.votesSecretHelp' : 'setup.votesOpenHelp')}>
                <Segmented
                  label={t('setup.votesLabel')}
                  name="anon"
                  value={s.anonymousVotes}
                  onChange={(anonymousVotes) => update({ anonymousVotes })}
                  options={[
                    { value: false, label: t('setup.votesOpen') },
                    { value: true, label: t('setup.votesSecret') },
                  ]}
                />
              </Setting>
              <Setting
                title={t('setup.match')}
                help={s.targetScore > 0 ? t('setup.matchHelp', { points: s.targetScore }) : t('setup.matchNoLimitHelp')}
              >
                <Segmented
                  label={t('setup.matchLabel')}
                  name="target"
                  value={s.targetScore}
                  onChange={(targetScore) => update({ targetScore })}
                  options={options.targetScore.map((v) => ({
                    value: v,
                    label: v === 0 ? <span className="text-xl leading-none">∞</span> : t('setup.matchPoints', { points: v }),
                    ariaLabel: v === 0 ? t('setup.matchNoLimit') : undefined,
                  }))}
                />
              </Setting>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Entra e sai com animação de altura (opções que dependem de outra). */
function Collapsible({ show, children }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Configurações da partida (só o host vê e muda). */
function HostSettings({ s, meta, words, players, update }) {
  const { t } = useI18n();
  const max = meta.limits.maxPlayers;
  const full = players >= max;
  return (
    <Panel>
      <SectionTitle>{t('setup.title')}</SectionTitle>
      <fieldset className="grid min-w-0 grid-cols-1 gap-5">
        <legend className="sr-only">{t('setup.legend')}</legend>
        <Setting title={t('setup.playMode')} help={t(s.playMode === 'call' ? 'setup.playCallHelp' : 'setup.playTextHelp')}>
          <Segmented
            label={t('setup.playMode')}
            name="playMode"
            value={s.playMode}
            onChange={(playMode) => update({ playMode })}
            options={[
              { value: 'text', label: t('setup.playText') },
              { value: 'call', label: t('setup.playCall') },
            ]}
          />
        </Setting>
        <Collapsible show={s.playMode === 'text'}>
          <Setting title={t('setup.discussion')} help={t(s.discussionMode === 'chat' ? 'setup.discussionChatHelp' : 'setup.discussionVoiceHelp')}>
            <Segmented
              label={t('setup.discussion')}
              name="discussionMode"
              value={s.discussionMode}
              onChange={(discussionMode) => update({ discussionMode })}
              options={[
                { value: 'chat', label: t('setup.discussionChat') },
                { value: 'call', label: t('setup.discussionVoice') },
              ]}
            />
          </Setting>
        </Collapsible>
        <Setting title={t('setup.themes')} help={t('setup.themesHelp')}>
          <CategoryPicker categories={meta.categories} value={s.categories || []} onChange={(categories) => update({ categories })} />
          <FreshWords words={words} />
        </Setting>
        <Setting title={t('setup.impostors')} help={t(full ? 'setup.impostorsFull' : 'setup.impostorsNeed', { max })}>
          <Segmented
            label={t('setup.impostorsLabel')}
            name="impostors"
            value={s.impostorCount}
            onChange={(impostorCount) => update({ impostorCount })}
            options={[
              { value: 1, label: t('setup.impostorOne') },
              { value: 2, label: t('setup.impostorTwo'), disabled: !full },
            ]}
          />
        </Setting>
        <Setting title={t('setup.mode')} help={t(s.impostorMode === 'similar' ? 'setup.modeSimilarHelp' : 'setup.modeNoWordHelp')}>
          <Segmented
            label={t('setup.mode')}
            name="mode"
            value={s.impostorMode}
            onChange={(impostorMode) => update({ impostorMode })}
            options={[
              { value: 'noWord', label: t('setup.modeNoWord') },
              { value: 'similar', label: t('setup.modeSimilar') },
            ]}
          />
        </Setting>
        <Collapsible show={s.impostorMode === 'noWord'}>
          <Setting title={t('setup.hint')} help={t(s.impostorHint === 'letters' ? 'setup.hintLettersHelp' : 'setup.hintNoneHelp')}>
            <Segmented
              label={t('setup.hint')}
              name="hint"
              value={s.impostorHint}
              onChange={(impostorHint) => update({ impostorHint })}
              options={[
                { value: 'none', label: t('setup.hintNone') },
                { value: 'letters', label: t('setup.hintLetters') },
              ]}
            />
          </Setting>
        </Collapsible>
        <AdvancedSettings s={s} options={meta.settingsOptions} update={update} />
      </fieldset>
    </Panel>
  );
}

/** Menu do host para um jogador: passar a coroa ou remover da sala. */
function ManagePlayerModal({ player, open, onClose }) {
  const { t } = useI18n();
  const { actions } = useGame();
  const [confirmKick, setConfirmKick] = useState(false);
  const [busy, setBusy] = useState(null);

  const run = async (kind) => {
    setBusy(kind);
    const res = kind === 'kick' ? await actions.kickPlayer(player.id) : await actions.makeHost(player.id);
    setBusy(null);
    if (!res.ok) actions.toastError(res);
    setConfirmKick(false);
    onClose();
  };

  const close = () => {
    setConfirmKick(false);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={confirmKick ? t('lobby.removeTitle', { name: player?.nickname }) : `${player?.avatar ?? ''} ${player?.nickname ?? ''}`}
      actions={confirmKick ? (
        <>
          <Button variant="danger" size="md" loading={busy === 'kick'} onClick={() => run('kick')}>{t('lobby.remove')}</Button>
          <Button variant="ghost" size="md" onClick={() => setConfirmKick(false)}>{t('common.back')}</Button>
        </>
      ) : (
        <>
          <Button variant="gold" size="md" loading={busy === 'host'} disabled={!player?.connected} onClick={() => run('host')}>
            {t('lobby.makeHost')}
          </Button>
          <Button variant="danger" size="md" onClick={() => setConfirmKick(true)}>{t('lobby.remove')}</Button>
          <Button variant="ghost" size="md" onClick={close}>{t('common.cancel')}</Button>
        </>
      )}
    >
      {player?.connected
        ? t(confirmKick ? 'lobby.removeText' : 'lobby.manageText')
        : t(confirmKick ? 'lobby.removeOfflineText' : 'lobby.manageOffline')}
    </Modal>
  );
}

export default function LobbyScreen() {
  const { t } = useI18n();
  const room = useRoom();
  const { state, actions } = useGame();
  const [starting, setStarting] = useState(false);
  // id do jogador no menu do host; `open` separado para o modal animar a saída com o conteúdo
  const [managing, setManaging] = useState({ id: null, open: false });
  const meta = state.meta;
  const isHost = room.you.isHost;
  const s = room.settings;
  const connected = room.players.filter((p) => p.connected).length;
  const minPlayers = meta?.limits.minPlayers ?? 3;
  const maxPlayers = meta?.limits.maxPlayers ?? 6;
  const missing = Math.max(0, minPlayers - connected);
  const taken = new Set(room.players.filter((p) => p.id !== room.you.id).map((p) => p.avatar));
  const host = room.players.find((p) => p.isHost);
  const hasScores = room.players.some((p) => p.stats.rounds > 0);

  const update = async (patch) => {
    const res = await actions.updateSettings(patch);
    if (!res.ok) actions.toastError(res);
  };

  const start = async () => {
    setStarting(true);
    const res = await actions.startGame();
    setStarting(false);
    if (!res.ok) {
      playSound('error');
      actions.toastError(res);
    }
  };

  const slots = Math.max(0, maxPlayers - room.players.length);

  return (
    <div className="pb-32 lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-5 lg:pb-8">
      <div className="grid grid-cols-1 content-start gap-4">
        <RoomCodeCard code={room.code} />

        <Panel>
          <SectionTitle right={<span className="font-display text-lg text-white">{room.players.length}/{maxPlayers}</span>}>
            {t('players.title')}
          </SectionTitle>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-live="polite">
            <AnimatePresence mode="popLayout" initial={false}>
              {room.players.map((p) => (
                <LobbyPlayerCard
                  key={p.id}
                  player={p}
                  isMe={p.id === room.you.id}
                  onManage={isHost && p.id !== room.you.id ? () => setManaging({ id: p.id, open: true, snapshot: p }) : undefined}
                />
              ))}
            </AnimatePresence>
            {Array.from({ length: slots }, (_, i) => <EmptySlot key={`empty-${i}`} />)}
          </ul>
          <ReactionBar className="mt-4" label={t('lobby.react')} />
        </Panel>
        <ManagePlayerModal
          player={room.players.find((p) => p.id === managing.id) || managing.snapshot || null}
          open={managing.open && room.players.some((p) => p.id === managing.id)}
          onClose={() => setManaging((m) => ({ ...m, open: false }))}
        />

        <Panel>
          <SectionTitle>{t('lobby.avatar')}</SectionTitle>
          {meta && (
            <AvatarPicker
              avatars={meta.avatars}
              value={room.me?.avatar}
              taken={taken}
              onChange={async (a) => {
                const res = await actions.setAvatar(a);
                if (!res.ok) actions.toastError(res);
              }}
            />
          )}
        </Panel>
      </div>

      <div className="mt-4 grid grid-cols-1 content-start gap-4 lg:mt-0">
        {!isHost && <RulesSummary s={s} hostName={host?.nickname} />}
        {isHost && meta && <HostSettings s={s} meta={meta} words={room.words} players={room.players.length} update={update} />}

        {hasScores && (
          <Panel>
            <Leaderboard players={room.players} meId={room.you.id} title={t('lobby.scores')} compact />
            {s.targetScore > 0 && (
              <p className="mt-3 text-center text-sm font-bold text-sun-400">{t('lobby.matchTo', { points: s.targetScore })}</p>
            )}
          </Panel>
        )}

        <HowToPlay />
      </div>

      {/* Barra de ação fixa embaixo: alcançável com o polegar. Opaca: com o botão travado (meio
          transparente), o que passava por trás se misturava com o texto dele. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 lg:static lg:col-span-2 lg:mt-5">
        <div className="h-7 bg-gradient-to-t from-ink-950 to-transparent lg:hidden" aria-hidden="true" />
        <div className="pointer-events-auto bg-ink-950 px-4 safe-bottom lg:bg-transparent lg:p-0">
          <div className="mx-auto w-full max-w-md lg:max-w-sm">
            {isHost ? (
              <>
                <Button size="xl" block onClick={start} loading={starting} disabled={missing > 0}>
                  {t('lobby.start')}
                </Button>
                <p className="mt-2 text-center text-sm font-bold text-ink-300" role="status">
                  {missing > 0 ? t('lobby.missing', { min: minPlayers, count: missing }) : t('lobby.ready', { n: connected })}
                </p>
              </>
            ) : (
              <div className="glass rounded-3xl px-4 py-4 text-center" role="status">
                <p className="shimmer-text font-display text-xl">{t('lobby.waitingHost')}</p>
                <p className="mt-0.5 text-sm text-ink-300">{t('lobby.hostStarts', { name: host?.nickname })}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
