import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  MoreVertical,
  PictureInPicture2,
  Phone,
  PhoneOff,
  Share2,
  SwitchCamera,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  Wand2,
  Gauge,
  Link2,
} from 'lucide-react';
import {
  VIDEO_FILTERS,
  acceptIncoming,
  callShareLink,
  declineIncoming,
  hangup,
  inviteToCall,
  selectMicrophone,
  setLowData,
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
import { Avatar, Menu, Modal, QR, Toggle, useMenu, type MenuItem } from '../../components/ui';
import { duration } from '../../lib/format';
import { errorText } from '../../lib/api';
import { toast, useApp } from '../../lib/store';
import { PeoplePicker } from '../chats/NewChat';
import { useT } from '../../i18n';

export { startCall } from '../../lib/call';

const INCOMING_TIMEOUT_MS = 60_000;
const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad/i.test(navigator.userAgent);
const canSetSink = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
const isMobile = () => /Android|iPhone|iPad/i.test(navigator.userAgent);

function useTick(active: boolean, ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

function useSinkId() {
  const [sinkId, setSink] = useState<string>(() => localStorage.getItem('verda.audioOut') ?? '');
  return [
    sinkId,
    (id: string) => {
      localStorage.setItem('verda.audioOut', id);
      setSink(id);
    },
  ] as const;
}

/* ───────────── media elements ───────────── */

function StreamVideo({ stream, mirror, className, muted = true }: { stream: MediaStream | null; mirror?: boolean; className?: string; muted?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream) void v.play().catch(() => {});
  }, [stream, stream?.getTracks().length]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} style={mirror ? { transform: 'scaleX(-1)' } : undefined} />;
}

function PeerAudio({ stream, sinkId }: { stream: MediaStream | null; sinkId: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    if (a.srcObject !== stream) a.srcObject = stream;
    if (stream) void a.play().catch(() => {});
  }, [stream, stream?.getTracks().length]);
  useEffect(() => {
    const a = ref.current as any;
    if (a && sinkId && canSetSink()) void a.setSinkId(sinkId).catch(() => {});
  }, [sinkId]);
  return <audio ref={ref} autoPlay />;
}

function hasLiveVideo(stream: MediaStream | null) {
  return !!stream?.getVideoTracks().some((t) => t.readyState === 'live');
}

const PeerTile = memo(function PeerTile({ p, onClick, focused }: { p: PeerView; onClick?: () => void; focused?: boolean }) {
  const showVideo = (p.video || p.screen) && hasLiveVideo(p.stream);
  const connecting = p.connection !== 'connected';
  return (
    <div className={`tile${p.speaking && !p.muted ? ' speaking' : ''}${p.screen ? ' screen' : ''}${focused ? ' focused' : ''}`} onClick={onClick} data-peer={p.socketId}>
      {showVideo ? <StreamVideo stream={p.stream} className="remote" /> : <Avatar name={p.name} url={p.avatarUrl} id={p.userId ?? p.key} size={92} />}
      <div className="label">
        {p.muted && <MicOff size={14} />}
        <span>{p.name}</span>
        {p.screen && <MonitorUp size={14} />}
      </div>
      {connecting && <div className="conn">{p.connection === 'failed' ? 'Verbindung unterbrochen …' : 'Verbinde …'}</div>}
    </div>
  );
});

function SelfTile({ floating, onClick }: { floating?: boolean; onClick?: () => void }) {
  const local = useCall((s) => s.local);
  const video = useCall((s) => s.video);
  const screen = useCall((s) => s.screen);
  const muted = useCall((s) => s.muted);
  const speaking = useCall((s) => s.selfSpeaking);
  const facing = useCall((s) => s.facing);
  const me = useApp((s) => s.me);
  const show = (video || screen) && hasLiveVideo(local);
  if (floating && !show) return null;
  return (
    <div className={`tile self${floating ? ' float' : ''}${speaking && !muted ? ' speaking' : ''}${screen ? ' screen' : ''}`} onClick={onClick}>
      {show ? <StreamVideo stream={local} mirror={!screen && facing === 'user'} /> : <Avatar name={me?.displayName ?? 'Du'} url={me?.avatarThumbUrl} id={me?.id} size={floating ? 48 : 92} />}
      <div className="label">
        {muted && <MicOff size={14} />}
        <span>{screen ? 'Du (Bildschirm)' : 'Du'}</span>
      </div>
    </div>
  );
}

/* ───────────── modals ───────────── */

function AddPeopleModal({ onClose }: { onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const peers = useCall((s) => s.peers);
  const exclude = useMemo(() => [useApp.getState().userId ?? '', ...Object.values(peers).map((p) => p.userId ?? '')], [peers]);
  const max = useApp.getState().config?.limits.maxCallParticipants ?? 32;
  const room = max - 1 - Object.keys(peers).length;
  const go = async () => {
    setBusy(true);
    try {
      const r = await inviteToCall(sel);
      if (r) toast(r.ringing ? `${r.ringing} ${r.ringing === 1 ? 'Person wird' : 'Personen werden'} angerufen` : 'Niemand konnte angerufen werden', r.ringing ? 'success' : 'error');
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Personen hinzufügen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!sel.length || busy || sel.length > room} onClick={go}>
          <Phone size={17} /> Anrufen ({sel.length})
        </button>
      }
    >
      {sel.length > room && <div className="banner error" style={{ borderRadius: 10, marginBottom: 8 }}>Maximal {max} Personen pro Anruf.</div>}
      <PeoplePicker selected={sel} onChange={setSel} exclude={exclude} />
    </Modal>
  );
}

function LinkModal({ onClose }: { onClose: () => void }) {
  const [link, setLink] = useState<string | null>(useCall.getState().call?.link ?? null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!link)
      callShareLink()
        .then(setLink)
        .catch((e) => setErr(errorText(e)));
  }, []);
  return (
    <Modal title="Anruflink" onClose={onClose}>
      {err && <div className="banner error">{err}</div>}
      {!link && !err && <div className="center" style={{ padding: 30 }}>Link wird erstellt …</div>}
      {link && (
        <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
          <QR value={link} size={200} />
          <code style={{ wordBreak: 'break-all', fontSize: 13 }}>{link}</code>
          <p className="muted small" style={{ margin: 0 }}>
            Jede Person mit diesem Link kann dem Anruf beitreten – auch ohne Verda-Konto (als Gast im Browser). Teile ihn nur mit Personen, die du kennst. Der Link ist 24 Stunden gültig.
          </p>
          <div className="row">
            <button className="btn secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Link kopiert', 'success'))}>
              <Copy size={16} /> Kopieren
            </button>
            {'share' in navigator && (
              <button className="btn" onClick={() => void navigator.share({ title: 'Verda-Anruf', text: 'Tritt meinem Verda-Anruf bei:', url: link }).catch(() => {})}>
                <Share2 size={16} /> Teilen
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function EffectsModal({ onClose }: { onClose: () => void }) {
  const filter = useCall((s) => s.filter);
  const blur = useCall((s) => s.systemBlur);
  const video = useCall((s) => s.video);
  const local = useCall((s) => s.local);
  return (
    <Modal title="Videoeffekte" onClose={onClose}>
      {!video ? (
        <p className="muted">Schalte deine Kamera ein, um Effekte zu verwenden.</p>
      ) : (
        <div className="col">
          <div className="tile" style={{ height: 200 }}>
            <StreamVideo stream={local} mirror />
          </div>
          <div className="chips" style={{ flexWrap: 'wrap', padding: 0 }}>
            {VIDEO_FILTERS.map(([label, f]) => (
              <button key={f} className={`chip${filter === f ? ' active' : ''}`} onClick={() => void setVideoFilter(f)}>
                {label}
              </button>
            ))}
          </div>
          {blur !== null && (
            <label className="row" style={{ justifyContent: 'space-between' }}>
              <span>Hintergrund unscharf (Kamera-Funktion)</span>
              <Toggle on={!!blur} onChange={(v) => void setSystemBlur(v)} />
            </label>
          )}
          <p className="muted small" style={{ margin: 0 }}>
            Effekte werden lokal auf deinem Gerät berechnet. „Weichzeichnen“ macht das gesamte Bild unscharf; echte Hintergrund-Unschärfe ist verfügbar, wenn deine Kamera bzw. dein Betriebssystem sie unterstützt.
          </p>
        </div>
      )}
    </Modal>
  );
}

function DevicesModal({ onClose, sinkId, setSinkId }: { onClose: () => void; sinkId: string; setSinkId: (id: string) => void }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState('');
  useEffect(() => {
    void navigator.mediaDevices.enumerateDevices().then(setDevices);
  }, []);
  const outs = devices.filter((d) => d.kind === 'audiooutput');
  const ins = devices.filter((d) => d.kind === 'audioinput');
  return (
    <Modal title="Audiogeräte" onClose={onClose}>
      <div className="col">
        <label className="col" style={{ gap: 6 }}>
          <span className="small muted">Mikrofon</span>
          <select
            className="select"
            value={micId}
            onChange={(e) => {
              setMicId(e.target.value);
              void selectMicrophone(e.target.value);
            }}
          >
            <option value="">Standard</option>
            {ins.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || 'Mikrofon'}
              </option>
            ))}
          </select>
        </label>
        <label className="col" style={{ gap: 6 }}>
          <span className="small muted">Lautsprecher</span>
          {canSetSink() && outs.length ? (
            <select className="select" value={sinkId} onChange={(e) => setSinkId(e.target.value)}>
              <option value="">Standard</option>
              {outs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Lautsprecher'}
                </option>
              ))}
            </select>
          ) : (
            <span className="small muted">Die Audioausgabe wird von deinem Gerät bzw. Browser gesteuert.</span>
          )}
        </label>
      </div>
    </Modal>
  );
}

/* ───────────── call screen ───────────── */

function statusText(phase: string, isGroup: boolean, startedAt: number | null, peers: number) {
  if (phase === 'outgoing') return isGroup ? 'Klingelt bei den Mitgliedern …' : 'Klingelt …';
  if (phase === 'connecting' || !startedAt) return peers ? 'Verbinde …' : 'Warte auf Teilnehmende …';
  return duration((Date.now() - startedAt) / 1000);
}

export function CallScreen({ onLeft }: { onLeft?: () => void }) {
  const t = useT();
  const phase = useCall((s) => s.phase);
  const call = useCall((s) => s.call);
  const title = useCall((s) => s.title);
  const avatar = useCall((s) => s.avatar);
  const peers = useCall((s) => s.peers);
  const muted = useCall((s) => s.muted);
  const video = useCall((s) => s.video);
  const screen = useCall((s) => s.screen);
  const startedAt = useCall((s) => s.startedAt);
  const minimized = useCall((s) => s.minimized);
  const lowData = useCall((s) => s.lowData);
  const guest = useCall((s) => s.guest);
  const [focus, setFocus] = useState<string | null>(null);
  const [modal, setModal] = useState<null | 'add' | 'link' | 'effects' | 'devices'>(null);
  const [sinkId, setSinkId] = useSinkId();
  const [hideUi, setHideUi] = useState(false);
  const more = useMenu();
  useTick(phase !== 'idle');

  const list = Object.values(peers);
  const sharing = list.find((p) => p.screen);
  const focusPeer = (focus && peers[focus]) || sharing || null;

  useEffect(() => {
    document.body.classList.toggle('in-call', !minimized);
    return () => document.body.classList.remove('in-call');
  }, [minimized]);

  // keep the screen on during video calls
  useEffect(() => {
    if (!video && !list.some((p) => p.video)) return;
    let lock: any = null;
    const req = () => void (navigator as any).wakeLock?.request('screen').then((l: any) => (lock = l)).catch(() => {});
    req();
    const vis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      void lock?.release?.().catch(() => {});
    };
  }, [video, list.some((p) => p.video)]);

  // auto-hide controls in video calls after a few seconds without interaction
  const anyVideo = list.some((p) => p.video || p.screen);
  const [poke, setPoke] = useState(0);
  useEffect(() => {
    setHideUi(false);
    if (!anyVideo) return;
    const id = setTimeout(() => setHideUi(true), 6000);
    return () => clearTimeout(id);
  }, [poke, anyVideo]);

  if (!call) return null;
  const st = statusText(phase, call.isGroup, startedAt, list.length);
  const audios = list.map((p) => <PeerAudio key={p.socketId} stream={p.stream} sinkId={sinkId} />);

  const leave = async () => {
    await hangup();
    onLeft?.();
  };

  const pip = async () => {
    const v = document.querySelector<HTMLVideoElement>('.call-screen video.remote');
    if (!v) return toast('Bild-im-Bild ist verfügbar, sobald jemand Video sendet.');
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch {
      toast('Bild-im-Bild wird von diesem Browser nicht unterstützt', 'error');
    }
  };

  if (minimized) {
    const main = focusPeer ?? list.find((p) => p.speaking) ?? list[0];
    return (
      <div className="call-screen mini" onClick={() => useCall.setState({ minimized: false })} role="button" aria-label="Anruf öffnen">
        {audios}
        {main && (main.video || main.screen) && hasLiveVideo(main.stream) ? (
          <StreamVideo stream={main.stream} className="remote" />
        ) : (
          <div className="center" style={{ flex: 1 }}>
            <Avatar name={main?.name ?? title} url={main?.avatarUrl ?? avatar} id={main?.userId ?? call.id} size={64} />
          </div>
        )}
        <div className="mini-bar" onClick={(e) => e.stopPropagation()}>
          <span className="small" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title} · {st}
          </span>
          <button className={`cbtn small${muted ? ' off' : ''}`} onClick={toggleMute} aria-label={muted ? 'Mikrofon einschalten' : 'Stummschalten'}>
            {muted ? <MicOff size={16} /> : <Mic size={16} />}
          </button>
          <button className="cbtn small end" onClick={() => void leave()} aria-label="Auflegen">
            <PhoneOff size={16} />
          </button>
        </div>
      </div>
    );
  }

  const items: (MenuItem | 'sep')[] = [
    { label: 'Videoeffekte', icon: <Wand2 size={18} />, onClick: () => setModal('effects') },
    { label: 'Audiogeräte', icon: <Volume2 size={18} />, onClick: () => setModal('devices') },
    { label: lowData ? 'Datensparmodus aus' : 'Datensparmodus an', icon: <Gauge size={18} />, onClick: () => setLowData(!lowData) },
    { label: 'Bild im Bild', icon: <PictureInPicture2 size={18} />, onClick: () => void pip(), hidden: !('pictureInPictureEnabled' in document) },
    'sep',
    { label: 'Personen hinzufügen', icon: <UserPlus size={18} />, onClick: () => setModal('add'), hidden: guest || !!call.spaceChannelId },
    { label: 'Anruflink teilen', icon: <Link2 size={18} />, onClick: () => setModal('link'), hidden: guest || !!call.spaceChannelId },
  ];

  let stage;
  if (!list.length) {
    stage = (
      <div className="call-wait">
        <Avatar name={title} url={avatar} id={call.chatId ?? call.id} size={128} />
        <div className="t">{title}</div>
        <div className="s">{st}</div>
        <SelfTile floating />
      </div>
    );
  } else if (focusPeer) {
    stage = (
      <div className="call-stage spotlight">
        <div className="main-tile">
          <PeerTile p={focusPeer} focused onClick={() => setFocus(null)} />
        </div>
        <div className="call-strip">
          <SelfTile />
          {list
            .filter((p) => p.socketId !== focusPeer.socketId)
            .map((p) => (
              <PeerTile key={p.socketId} p={p} onClick={() => setFocus(p.socketId)} />
            ))}
        </div>
      </div>
    );
  } else if (list.length === 1) {
    stage = (
      <div className="call-stage one">
        <PeerTile p={list[0]} onClick={() => (hideUi ? setPoke((x) => x + 1) : setHideUi(true))} />
        <SelfTile floating />
      </div>
    );
  } else {
    stage = (
      <div className={`call-grid n${Math.min(list.length + 1, 9)}`}>
        <SelfTile />
        {list.map((p) => (
          <PeerTile key={p.socketId} p={p} onClick={() => setFocus(p.socketId)} />
        ))}
      </div>
    );
  }

  return (
    <div className={`call-screen${hideUi ? ' hide-ui' : ''}`} onMouseMove={() => hideUi && setPoke((x) => x + 1)}>
      {audios}
      <div className="call-top">
        {!guest && (
          <button className="icon-btn" style={{ color: '#fff' }} onClick={() => useCall.setState({ minimized: true })} aria-label="Minimieren" title="Minimieren (Chats weiter benutzen)">
            <Minimize2 size={20} />
          </button>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="t">{title}</div>
          <div className="s">
            {list.length > 0 && st} {list.length > 0 && call.isGroup && `· ${list.length + 1} Teilnehmende`}
            <span className="e2e">
              <Lock size={12} /> {t('Ende-zu-Ende-verschlüsselt')}
            </span>
          </div>
        </div>
        {lowData && <span className="tag">Datensparmodus</span>}
        {focusPeer && (
          <button className="icon-btn" style={{ color: '#fff' }} onClick={() => setFocus(null)} aria-label="Rasteransicht">
            <Maximize2 size={20} />
          </button>
        )}
      </div>
      {stage}
      <div className="call-controls">
        <button className={`cbtn${muted ? ' off' : ''}`} onClick={toggleMute} aria-label={muted ? 'Mikrofon einschalten' : 'Stummschalten'} title={muted ? 'Mikrofon einschalten' : 'Stummschalten'}>
          {muted ? <MicOff size={24} /> : <Mic size={24} />}
        </button>
        <button className={`cbtn${!video ? ' off' : ''}`} onClick={() => void toggleVideo()} aria-label={video ? 'Kamera aus' : 'Kamera an'} title={video ? 'Kamera aus' : 'Kamera an'}>
          {video ? <Video size={24} /> : <VideoOff size={24} />}
        </button>
        {video && isMobile() && (
          <button className="cbtn" onClick={() => void switchCamera()} aria-label="Kamera wechseln" title="Kamera wechseln">
            <SwitchCamera size={24} />
          </button>
        )}
        {canShareScreen() && (
          <button className={`cbtn${screen ? ' on' : ''}`} onClick={() => void toggleScreenShare()} aria-label={screen ? 'Bildschirmfreigabe beenden' : 'Bildschirm teilen'} title={screen ? 'Bildschirmfreigabe beenden' : 'Bildschirm teilen'}>
            <MonitorUp size={24} />
          </button>
        )}
        <button className="cbtn" onClick={(e) => more.openAt(e.currentTarget, undefined)} aria-label="Weitere Optionen" title="Weitere Optionen">
          <MoreVertical size={24} />
        </button>
        <button className="cbtn end" onClick={() => void leave()} aria-label="Auflegen" title="Auflegen">
          <PhoneOff size={24} />
        </button>
      </div>
      {more.menu && <Menu x={more.menu.x} y={more.menu.y} flip={more.menu.flip} items={items} onClose={more.close} />}
      {modal === 'add' && <AddPeopleModal onClose={() => setModal(null)} />}
      {modal === 'link' && <LinkModal onClose={() => setModal(null)} />}
      {modal === 'effects' && <EffectsModal onClose={() => setModal(null)} />}
      {modal === 'devices' && <DevicesModal onClose={() => setModal(null)} sinkId={sinkId} setSinkId={setSinkId} />}
    </div>
  );
}

/* ───────────── incoming calls ───────────── */

function IncomingCard({ inc, inCall, index }: { inc: IncomingCall; inCall: boolean; index: number }) {
  const group = inc.chat?.type === 'group';
  const name = group ? (inc.chat?.name ?? 'Gruppe') : (inc.caller.displayName ?? 'Unbekannt');
  useEffect(() => {
    const id = setTimeout(() => {
      if (useCall.getState().incoming.some((i) => i.call.id === inc.call.id)) {
        useCall.setState({ incoming: useCall.getState().incoming.filter((i) => i.call.id !== inc.call.id) });
        if (!useCall.getState().incoming.length && useCall.getState().phase === 'idle') void import('../../lib/sound').then((m) => m.stopRinging());
      }
    }, INCOMING_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [inc.call.id]);
  return (
    <div className="incoming" style={{ top: 16 + index * 12, right: 16 + index * 6 }} role="alertdialog" aria-label={`Eingehender Anruf von ${name}`}>
      <div className="row">
        <Avatar name={name} url={group ? inc.chat?.avatarUrl : inc.caller.avatarUrl} id={group ? inc.chat?.id : inc.caller.id} size={52} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 17 }}>{name}</div>
          <div className="small" style={{ color: '#b9cfc6' }}>
            {inc.call.media === 'video' ? 'Eingehender Videoanruf' : 'Eingehender Sprachanruf'}
            {group && ` · ${inc.caller.displayName ?? ''}`}
          </div>
          {inCall && <div className="small" style={{ color: '#ffd27a' }}>Du bist gerade in einem anderen Anruf</div>}
        </div>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14, gap: 12 }}>
        <div className="call-controls" style={{ padding: 0, gap: 12 }}>
          <button className="cbtn end" onClick={() => declineIncoming(inc, inCall)} aria-label={inCall ? 'Ablehnen (besetzt)' : 'Ablehnen'} title={inCall ? 'Ablehnen (besetzt)' : 'Ablehnen'}>
            <PhoneOff size={22} />
          </button>
          <button className="cbtn accept" onClick={() => void acceptIncoming(inc, false)} aria-label={inCall ? 'Beenden und annehmen' : 'Annehmen'} title={inCall ? 'Aktuellen Anruf beenden und annehmen' : 'Annehmen (Audio)'}>
            <Phone size={22} />
          </button>
          {inc.call.media === 'video' && (
            <button className="cbtn accept" onClick={() => void acceptIncoming(inc, true)} aria-label="Mit Video annehmen" title="Mit Video annehmen">
              <Video size={22} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const ENDED: Record<string, string> = {
  hangup: 'Anruf beendet',
  ended: 'Anruf beendet',
  declined: 'Anruf abgelehnt',
  busy: 'Besetzt',
  missed: 'Keine Antwort',
  disconnected: 'Verbindung verloren',
};

export function CallLayer() {
  const phase = useCall((s) => s.phase);
  const incoming = useCall((s) => s.incoming);
  const ended = useCall((s) => s.ended);
  useEffect(() => wireCalls(), []);
  return (
    <>
      {phase !== 'idle' && <CallScreen />}
      {incoming.map((inc, i) => (
        <IncomingCard key={inc.call.id} inc={inc} inCall={phase !== 'idle'} index={i} />
      ))}
      {ended && phase === 'idle' && (
        <div className="call-ended" role="status" onClick={() => useCall.setState({ ended: null })}>
          <PhoneOff size={16} /> {ENDED[ended.reason] ?? 'Anruf beendet'}
        </div>
      )}
    </>
  );
}
