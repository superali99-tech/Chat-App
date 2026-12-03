/** Call UI: incoming call cards, full-screen and minimized call screen, ended notice. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Gauge,
  Link2,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  MoreVertical,
  Phone,
  PhoneOff,
  PictureInPicture2,
  SwitchCamera,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  Wand2,
} from 'lucide-react';
import { Avatar, Menu, Modal, choiceDialog, type MenuItem } from '../../components/ui';
import { toast } from '../../lib/store';
import {
  VIDEO_FILTERS,
  acceptIncoming,
  callLink,
  declineIncoming,
  handleCallAction,
  hangup,
  inviteToCall,
  selectMicrophone,
  setLowData,
  setOutputDevice,
  setSystemBlur,
  setVideoFilter,
  switchCamera,
  toggleMute,
  toggleScreenShare,
  toggleVideo,
  useCall,
  wireCalls,
  type IncomingCall,
  type PeerView,
} from '../../lib/call';
import { PeoplePicker } from '../chats/NewChat';

export { startCall } from '../../lib/call';

const ENDED_TEXT: Record<string, string> = {
  hangup: 'Anruf beendet',
  ended: 'Anruf beendet',
  busy: 'Besetzt',
  declined: 'Anruf abgelehnt',
  missed: 'Keine Antwort',
  disconnected: 'Verbindung verloren',
};

export function useTimer(startedAt: number | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  if (!startedAt) return '';
  const s = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** <video> bound to a MediaStream (always muted: audio is played by RemoteAudio). */
function StreamVideo({ stream, className, onRef }: { stream: MediaStream | null; className?: string; onRef?: (el: HTMLVideoElement | null) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);
  return (
    <video
      ref={(el) => {
        (ref as any).current = el;
        onRef?.(el);
      }}
      className={className}
      autoPlay
      playsInline
      muted
    />
  );
}

function RemoteAudio({ stream, sinkId }: { stream: MediaStream | null; sinkId: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream]);
  useEffect(() => {
    const el = ref.current as any;
    if (el?.setSinkId && sinkId !== undefined) void el.setSinkId(sinkId).catch(() => {});
  }, [sinkId]);
  return <audio ref={ref} autoPlay />;
}

/** true when the stream currently carries a live, unmuted video track */
function useHasVideo(stream: MediaStream | null, flag: boolean) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!stream) return;
    const tracks = stream.getVideoTracks();
    const h = () => force((x) => x + 1);
    for (const t of tracks) {
      t.addEventListener('mute', h);
      t.addEventListener('unmute', h);
      t.addEventListener('ended', h);
    }
    stream.addEventListener('addtrack', h);
    return () => {
      for (const t of tracks) {
        t.removeEventListener('mute', h);
        t.removeEventListener('unmute', h);
        t.removeEventListener('ended', h);
      }
      stream.removeEventListener('addtrack', h);
    };
  }, [stream]);
  return !!stream && flag && stream.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted);
}

let pipTarget: HTMLVideoElement | null = null;

function PeerTile({ p, big }: { p: PeerView; big?: boolean }) {
  const hasVideo = useHasVideo(p.stream, p.video || p.screen);
  const state = p.connection === 'new' || p.connection === 'connecting' ? 'Verbinde …' : p.connection === 'disconnected' ? 'Verbindung unterbrochen …' : p.connection === 'failed' ? 'Verbindung fehlgeschlagen' : '';
  return (
    <div className={`tile${p.speaking && !p.muted ? ' speaking' : ''}${p.screen ? ' screen' : ''}`} style={big ? { gridColumn: '1 / -1' } : undefined}>
      {hasVideo ? (
        <StreamVideo stream={p.stream} onRef={(el) => el && (pipTarget = el)} />
      ) : (
        <div className="col" style={{ alignItems: 'center', gap: 10 }}>
          <Avatar name={p.name} url={p.avatarUrl} id={p.userId ?? p.key} size={big ? 120 : 84} />
          {state && <div style={{ color: '#b9cfc6', fontSize: 13 }}>{state}</div>}
        </div>
      )}
      <div className="label">
        {p.muted && <MicOff size={14} />}
        {p.screen && <MonitorUp size={14} />}
        <span>{p.name}</span>
      </div>
    </div>
  );
}

function SelfTile({ floating }: { floating?: boolean }) {
  const local = useCall((s) => s.local);
  const video = useCall((s) => s.video);
  const screen = useCall((s) => s.screen);
  const muted = useCall((s) => s.muted);
  const speaking = useCall((s) => s.selfSpeaking);
  const facing = useCall((s) => s.facing);
  const showVideo = !!local && (video || screen) && local.getVideoTracks().length > 0;
  const style: React.CSSProperties | undefined = floating
    ? { position: 'absolute', right: 16, top: 'calc(80px + var(--safe-top))', width: 120, height: 170, zIndex: 3, boxShadow: 'var(--shadow-lg)' }
    : undefined;
  return (
    <div className={`tile self${speaking ? ' speaking' : ''}${screen ? ' screen' : ''}`} style={style}>
      {showVideo ? (
        <StreamVideo stream={local} className={facing === 'environment' && !screen ? 'no-mirror' : undefined} />
      ) : (
        <div style={{ color: '#b9cfc6', fontSize: 13 }}>{floating ? '' : 'Du'}</div>
      )}
      <div className="label">
        {muted && <MicOff size={14} />}
        <span>Du</span>
      </div>
    </div>
  );
}

async function pickDevice(kind: 'audioinput' | 'audiooutput') {
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind);
  if (!list.length) return toast(kind === 'audiooutput' ? 'Die Wahl des Ausgabegeräts wird von diesem Browser nicht unterstützt' : 'Keine Mikrofone gefunden');
  const v = await choiceDialog(
    kind === 'audioinput' ? 'Mikrofon' : 'Lautsprecher',
    list.map((d, i) => ({ value: d.deviceId, label: d.label || `${kind === 'audioinput' ? 'Mikrofon' : 'Ausgabe'} ${i + 1}` })),
  );
  if (v === null) return;
  if (kind === 'audioinput') await selectMicrophone(v);
  else setOutputDevice(v);
}

function AddPeopleModal({ onClose }: { onClose: () => void }) {
  const peers = useCall((s) => s.peers);
  const [sel, setSel] = useState<string[]>([]);
  const inCall = Object.values(peers)
    .map((p) => p.userId)
    .filter(Boolean) as string[];
  return (
    <Modal
      title="Personen hinzufügen"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button
            className="btn"
            disabled={!sel.length}
            onClick={() => {
              void inviteToCall(sel);
              onClose();
            }}
          >
            Anrufen ({sel.length})
          </button>
        </>
      }
    >
      <PeoplePicker selected={sel} onChange={setSel} exclude={inCall} />
    </Modal>
  );
}

export function CallScreen({ allowInvite = true }: { allowInvite?: boolean }) {
  const phase = useCall((s) => s.phase);
  const title = useCall((s) => s.title);
  const avatar = useCall((s) => s.avatar);
  const call = useCall((s) => s.call);
  const peers = useCall((s) => s.peers);
  const muted = useCall((s) => s.muted);
  const video = useCall((s) => s.video);
  const screen = useCall((s) => s.screen);
  const minimized = useCall((s) => s.minimized);
  const lowData = useCall((s) => s.lowData);
  const filter = useCall((s) => s.filter);
  const systemBlur = useCall((s) => s.systemBlur);
  const startedAt = useCall((s) => s.startedAt);
  const sinkId = useCall((s) => s.sinkId);
  const timer = useTimer(startedAt);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const list = Object.values(peers);
  const canShare = !!(navigator.mediaDevices as any)?.getDisplayMedia;
  const isMobile = matchMedia('(pointer: coarse)').matches;

  const status =
    phase === 'outgoing' ? (call?.isGroup ? 'Teilnehmende werden angerufen …' : 'Klingelt …') : phase === 'connecting' ? 'Verbinde …' : timer ? timer : 'Verbunden';

  const oneToOne = !call?.isGroup && list.length <= 1;
  const showSelfFloating = oneToOne && list.length === 1 && !minimized;

  if (minimized) {
    const speaker = list.find((p) => p.speaking) ?? list[0];
    return (
      <div className="call-screen mini" onClick={() => useCall.setState({ minimized: false })} role="button" aria-label="Anruf öffnen">
        {list.map((p) => (
          <RemoteAudio key={p.socketId} stream={p.stream} sinkId={sinkId} />
        ))}
        <div style={{ position: 'absolute', inset: 0, display: 'grid' }}>{speaker ? <PeerTile p={speaker} /> : <SelfTile />}</div>
        <div className="call-top" style={{ position: 'relative', padding: 10, background: 'linear-gradient(rgba(0,0,0,.55), transparent)' }}>
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="ellipsis" style={{ fontWeight: 600 }}>{title}</div>
            <div className="s" style={{ fontSize: 12 }}>{status}</div>
          </div>
          <button className="icon-btn" style={{ color: '#fff' }} aria-label="Vergrößern" onClick={(e) => (e.stopPropagation(), useCall.setState({ minimized: false }))}>
            <Maximize2 size={18} />
          </button>
          <button className="icon-btn" style={{ background: '#e04848', color: '#fff' }} aria-label="Auflegen" onClick={(e) => (e.stopPropagation(), void hangup())}>
            <PhoneOff size={18} />
          </button>
        </div>
      </div>
    );
  }

  const menuItems: (MenuItem | 'sep')[] = [
    {
      label: 'Effekte & Filter',
      icon: <Wand2 size={18} />,
      hidden: !video,
      onClick: async () => {
        const v = await choiceDialog(
          'Videoeffekte',
          VIDEO_FILTERS.map(([label, value]) => ({ value, label: `${label}${value === filter ? ' ✓' : ''}` })),
          'Effekte werden auf deinem Gerät berechnet, bevor das Video verschlüsselt gesendet wird.',
        );
        if (v !== null) await setVideoFilter(v);
      },
    },
    { label: systemBlur ? 'Hintergrund-Unschärfe aus' : 'Hintergrund unscharf (Kamera)', icon: <Wand2 size={18} />, hidden: systemBlur === null || !video, onClick: () => void setSystemBlur(!systemBlur) },
    { label: lowData ? 'Datensparmodus aus' : 'Datensparmodus an', icon: <Gauge size={18} />, onClick: () => setLowData(!lowData) },
    { label: 'Mikrofon wählen', icon: <Mic size={18} />, onClick: () => void pickDevice('audioinput') },
    { label: 'Lautsprecher wählen', icon: <Volume2 size={18} />, hidden: !('setSinkId' in HTMLMediaElement.prototype), onClick: () => void pickDevice('audiooutput') },
    {
      label: 'Bild-in-Bild',
      icon: <PictureInPicture2 size={18} />,
      hidden: !document.pictureInPictureEnabled,
      onClick: async () => {
        if (!pipTarget || !pipTarget.isConnected) return toast('Bild-in-Bild ist verfügbar, sobald ein Video angezeigt wird');
        try {
          await pipTarget.requestPictureInPicture();
          useCall.setState({ minimized: true });
        } catch {
          toast('Bild-in-Bild nicht möglich', 'error');
        }
      },
    },
    'sep',
    { label: 'Personen hinzufügen', icon: <UserPlus size={18} />, hidden: !allowInvite, onClick: () => setAdding(true) },
    {
      label: 'Anruflink teilen',
      icon: <Link2 size={18} />,
      hidden: !allowInvite,
      onClick: async () => {
        const link = await callLink();
        if (!link) return;
        if (navigator.share) await navigator.share({ title: 'Verda-Anruf', text: 'Tritt meinem Verda-Anruf bei:', url: link }).catch(() => {});
        else {
          await navigator.clipboard.writeText(link).catch(() => {});
          toast('Anruflink kopiert', 'success');
        }
      },
    },
  ];

  return (
    <div className="call-screen" role="dialog" aria-label={`Anruf: ${title}`}>
      {list.map((p) => (
        <RemoteAudio key={p.socketId} stream={p.stream} sinkId={sinkId} />
      ))}
      <div className="call-top">
        <Avatar name={title || 'Anruf'} url={avatar} size={44} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="t ellipsis">{title}</div>
          <div className="s">
            <Lock size={11} style={{ verticalAlign: -1 }} /> Ende-zu-Ende-verschlüsselt · {status}
            {list.length > 1 ? ` · ${list.length + 1} Personen` : ''}
            {lowData ? ' · Datensparmodus' : ''}
          </div>
        </div>
        <button className="icon-btn" style={{ color: '#fff' }} aria-label="Verkleinern" title="Verkleinern" onClick={() => useCall.setState({ minimized: true })}>
          <Minimize2 size={20} />
        </button>
      </div>

      <div className="call-grid" style={{ position: 'relative' }}>
        {list.length === 0 && (
          <div className="tile" style={{ gridColumn: '1 / -1', background: 'transparent' }}>
            <div className="col" style={{ alignItems: 'center', gap: 14 }}>
              <Avatar name={title || 'Anruf'} url={avatar} size={128} />
              <div style={{ fontSize: 18 }}>{status}</div>
            </div>
          </div>
        )}
        {list.map((p) => (
          <PeerTile key={p.socketId} p={p} big={oneToOne} />
        ))}
        {showSelfFloating ? <SelfTile floating /> : list.length > 0 || video ? <SelfTile /> : null}
      </div>

      <div className="call-controls">
        <button className={`cbtn${muted ? ' off' : ''}`} onClick={toggleMute} aria-label={muted ? 'Mikrofon an' : 'Stummschalten'} title={muted ? 'Mikrofon an' : 'Stummschalten'}>
          {muted ? <MicOff size={24} /> : <Mic size={24} />}
        </button>
        <button className={`cbtn${!video ? ' off' : ''}`} onClick={() => void toggleVideo()} aria-label={video ? 'Kamera aus' : 'Kamera an'} title={video ? 'Kamera aus' : 'Kamera an'}>
          {video ? <Video size={24} /> : <VideoOff size={24} />}
        </button>
        {video && isMobile && (
          <button className="cbtn" onClick={() => void switchCamera()} aria-label="Kamera wechseln" title="Kamera wechseln">
            <SwitchCamera size={24} />
          </button>
        )}
        {canShare && !isMobile && (
          <button className={`cbtn${screen ? ' off' : ''}`} onClick={() => void toggleScreenShare()} aria-label={screen ? 'Freigabe beenden' : 'Bildschirm teilen'} title={screen ? 'Freigabe beenden' : 'Bildschirm teilen'}>
            <MonitorUp size={24} />
          </button>
        )}
        <button className="cbtn" onClick={(e) => setMenu({ x: e.clientX - 200, y: e.clientY - 330 })} aria-label="Weitere Optionen" title="Weitere Optionen">
          <MoreVertical size={24} />
        </button>
        <button className="cbtn end" onClick={() => void hangup()} aria-label="Auflegen" title="Auflegen">
          <PhoneOff size={24} />
        </button>
      </div>
      {menu && <Menu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
      {adding && <AddPeopleModal onClose={() => setAdding(false)} />}
    </div>
  );
}

function IncomingCard({ inc, inCall, index }: { inc: IncomingCall; inCall: boolean; index: number }) {
  const group = inc.chat?.type === 'group';
  const name = group ? (inc.chat?.name ?? 'Gruppe') : (inc.caller.displayName ?? 'Unbekannt');
  const avatar = group ? inc.chat?.avatarUrl : inc.caller.avatarUrl;
  const video = inc.call.media === 'video';
  return (
    <div className="incoming" style={{ top: 16 + index * 172 }} role="alertdialog" aria-label={`Eingehender Anruf von ${name}`}>
      <div className="row" style={{ gap: 12 }}>
        <Avatar name={name} url={avatar} id={group ? inc.chat?.id : inc.caller.id} size={52} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis" style={{ fontWeight: 600, fontSize: 17 }}>{name}</div>
          <div style={{ fontSize: 13, color: '#b9cfc6' }}>
            {group ? `${inc.caller.displayName ?? 'Jemand'} ruft an · ` : ''}
            {video ? 'Videoanruf' : 'Sprachanruf'} · <Lock size={11} style={{ verticalAlign: -1 }} /> verschlüsselt
          </div>
          {inCall && <div style={{ fontSize: 12, color: '#f5c66b', marginTop: 2 }}>Anklopfen – du bist in einem anderen Anruf</div>}
        </div>
      </div>
      <div className="call-controls" style={{ padding: '14px 0 2px', gap: 18 }}>
        <button className="cbtn end" onClick={() => declineIncoming(inc, inCall)} aria-label="Ablehnen" title={inCall ? 'Ablehnen (besetzt)' : 'Ablehnen'}>
          <PhoneOff size={24} />
        </button>
        {video && (
          <button className="cbtn" onClick={() => void acceptIncoming(inc, false)} aria-label="Nur mit Audio annehmen" title="Nur mit Audio annehmen">
            <Phone size={24} />
          </button>
        )}
        <button className="cbtn accept" onClick={() => void acceptIncoming(inc, video)} aria-label={inCall ? 'Beenden und annehmen' : 'Annehmen'} title={inCall ? 'Aktuellen Anruf beenden und annehmen' : 'Annehmen'}>
          {video ? <Video size={24} /> : <Phone size={24} />}
        </button>
      </div>
    </div>
  );
}

export function EndedNotice() {
  const ended = useCall((s) => s.ended);
  const phase = useCall((s) => s.phase);
  if (!ended || phase !== 'idle') return null;
  return (
    <div className="toast" role="status" style={{ bottom: 'calc(90px + var(--safe-bottom))' }} onClick={() => useCall.setState({ ended: null })}>
      {ENDED_TEXT[ended.reason] ?? 'Anruf beendet'}
    </div>
  );
}

export function CallLayer() {
  const phase = useCall((s) => s.phase);
  const incoming = useCall((s) => s.incoming);
  const loc = useLocation();
  const nav = useNavigate();

  useEffect(() => wireCalls(), []);

  // notification actions: /calls?accept=<id> | /calls?decline=<id>
  const params = useMemo(() => new URLSearchParams(loc.search), [loc.search]);
  useEffect(() => {
    const accept = params.get('accept');
    const decline = params.get('decline');
    if (!accept && !decline) return;
    nav(loc.pathname, { replace: true });
    void handleCallAction(accept ? 'accept' : 'decline', (accept ?? decline)!);
  }, [params]);

  return (
    <>
      {phase !== 'idle' && <CallScreen />}
      {incoming.map((inc, i) => (
        <IncomingCard key={inc.call.id} inc={inc} index={i} inCall={phase !== 'idle'} />
      ))}
      <EndedNotice />
    </>
  );
}
