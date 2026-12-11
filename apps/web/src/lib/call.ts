/**
 * WebRTC call engine (mesh topology, up to 32 participants).
 * Media is encrypted end-to-end with DTLS-SRTP between the participants; the server only relays
 * signaling (SDP/ICE) and – if configured – TURN relays forward still-encrypted packets.
 */
import { create } from 'zustand';
import { io } from 'socket.io-client';
import { request as wsRequest } from './socket';
import { on } from './bus';
import { api, errorText } from './api';
import { playHangupTone, startRinging, stopRinging } from './sound';
import { notificationSettings } from './notify';
import { toast, useApp, useChats } from './store';
import { isNativeApp, socketEndpoint } from './config';
import { chatTitle, profileName } from './format';
import { clearSystemNotice, showSystemNotice } from './systemNotice';

export interface CallInfo {
  id: string;
  chatId: string | null;
  spaceChannelId?: string;
  initiatorId: string;
  media: 'audio' | 'video';
  isGroup: boolean;
  status: string;
  link: string | null;
}
export interface IncomingCall {
  call: CallInfo;
  caller: { id: string; displayName?: string | null; avatarUrl?: string | null };
  chat: { id: string; name: string | null; type: string; avatarUrl: string | null } | null;
}
interface Participant {
  key: string;
  userId: string | null;
  guestName?: string;
  socketId: string;
  deviceId: string | null;
  muted: boolean;
  video: boolean;
  screen: boolean;
}
export interface PeerView {
  socketId: string;
  key: string;
  userId: string | null;
  name: string;
  avatarUrl?: string | null;
  stream: MediaStream | null;
  muted: boolean;
  video: boolean;
  screen: boolean;
  speaking: boolean;
  connection: RTCPeerConnectionState | 'new';
}

export interface Transport {
  request<T = any>(event: string, data?: unknown): Promise<T>;
  on(event: string, h: (d: any) => void): () => void;
  close?: () => void;
}

export const appTransport: Transport = {
  request: (e, d) => wsRequest(e, d),
  on: (e, h) => on(`ws:${e}`, h),
};

export function guestTransport(token: string): Transport {
  const { url, path } = socketEndpoint();
  const s = io(url, { path, auth: { token }, transports: ['websocket', 'polling'] });
  return {
    request: (event, data) =>
      new Promise((res, rej) =>
        s.timeout(20_000).emit(event, data, (err: unknown, r: any) => {
          if (err) rej(err);
          else res(r);
        }),
      ),
    on: (event, h) => {
      s.on(event, h);
      return () => void s.off(event, h);
    },
    close: () => void s.close(),
  };
}

export const VIDEO_FILTERS: [string, string][] = [
  ['Kein Effekt', 'none'],
  ['Weichzeichnen', 'blur(8px)'],
  ['Schwarzweiß', 'grayscale(1)'],
  ['Warm', 'sepia(0.3) saturate(1.3)'],
  ['Kühl', 'hue-rotate(15deg) saturate(1.1)'],
  ['Hell', 'brightness(1.25) contrast(1.05)'],
];

interface CallStore {
  phase: 'idle' | 'outgoing' | 'connecting' | 'active';
  call: CallInfo | null;
  title: string;
  avatar: string | null;
  incoming: IncomingCall[];
  peers: Record<string, PeerView>;
  local: MediaStream | null;
  muted: boolean;
  video: boolean;
  screen: boolean;
  facing: 'user' | 'environment';
  startedAt: number | null;
  minimized: boolean;
  lowData: boolean;
  filter: string;
  systemBlur: boolean | null;
  selfSpeaking: boolean;
  guest: boolean;
  ended: { reason: string; at: number } | null;
  set: (p: Partial<CallStore>) => void;
}

export const useCall = create<CallStore>((set) => ({
  phase: 'idle',
  call: null,
  title: '',
  avatar: null,
  incoming: [],
  peers: {},
  local: null,
  muted: false,
  video: false,
  screen: false,
  facing: 'user',
  startedAt: null,
  minimized: false,
  lowData: false,
  filter: 'none',
  systemBlur: null,
  selfSpeaking: false,
  guest: false,
  ended: null,
  set: (p) => set(p),
}));

const S = () => useCall.getState();

/* ───────────── internal state ───────────── */

interface PcEntry {
  pc: RTCPeerConnection;
  remote: MediaStream;
  pending: RTCIceCandidateInit[];
  initiator: boolean;
  makingOffer: boolean;
}
const pcs = new Map<string, PcEntry>();
let transport: Transport = appTransport;
let bound: (() => void)[] = [];
let ice: { iceServers: RTCIceServer[]; iceTransportPolicy?: RTCIceTransportPolicy } = { iceServers: [] };
let audioTrack: MediaStreamTrack | null = null;
let cameraTrack: MediaStreamTrack | null = null;
let screenTrack: MediaStreamTrack | null = null;
let processed: { track: MediaStreamTrack; stop: () => void } | null = null;
let meter: { ctx: AudioContext; timer: ReturnType<typeof setInterval>; analysers: Map<string, AnalyserNode> } | null = null;

const sendVideoTrack = () => screenTrack ?? processed?.track ?? cameraTrack ?? null;

function updatePeer(socketId: string, patch: Partial<PeerView>) {
  const cur = S().peers[socketId];
  if (!cur) return;
  useCall.setState({ peers: { ...S().peers, [socketId]: { ...cur, ...patch } } });
}

function nameFor(p: Participant) {
  if (p.guestName) return p.guestName;
  if (p.userId) return profileName(useChats.getState().profiles[p.userId], 'Teilnehmer');
  return 'Teilnehmer';
}

async function ensureProfile(userId: string | null) {
  if (!userId || useChats.getState().profiles[userId] || S().guest) return;
  try {
    const p = await api(`/users/${userId}`);
    useChats.getState().setProfiles([p]);
    for (const [sid, v] of Object.entries(S().peers)) if (v.userId === userId) updatePeer(sid, { name: profileName(p), avatarUrl: p.avatarThumbUrl ?? p.avatarUrl });
  } catch {
    /* ignore */
  }
}

/* ───────────── local media ───────────── */

async function acquireLocal(video: boolean) {
  const facing = S().facing;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: video ? { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } : false,
  });
  audioTrack = stream.getAudioTracks()[0] ?? null;
  cameraTrack = stream.getVideoTracks()[0] ?? null;
  refreshLocalStream();
  useCall.setState({ video: !!cameraTrack, muted: false, systemBlur: blurCapability() });
  startMeter();
}

function refreshLocalStream() {
  const tracks = [audioTrack, sendVideoTrack()].filter(Boolean) as MediaStreamTrack[];
  useCall.setState({ local: tracks.length ? new MediaStream(tracks) : null });
}

function blurCapability(): boolean | null {
  const caps = (cameraTrack?.getCapabilities?.() ?? {}) as any;
  return Array.isArray(caps.backgroundBlur) && caps.backgroundBlur.includes(true) ? false : null;
}

function stopLocal() {
  for (const t of [audioTrack, cameraTrack, screenTrack]) t?.stop();
  processed?.stop();
  processed = null;
  audioTrack = cameraTrack = screenTrack = null;
}

function replaceVideoEverywhere() {
  const track = sendVideoTrack();
  for (const { pc } of pcs.values())
    for (const t of pc.getTransceivers()) if (t.receiver.track?.kind === 'video' && t.currentDirection !== 'stopped') void t.sender.replaceTrack(track).catch(() => {});
  refreshLocalStream();
  void applyLowData();
}

/** Video effects via a canvas pipeline (filters + full-frame blur). Device background blur is used when the camera supports it. */
function buildProcessed(filter: string) {
  processed?.stop();
  processed = null;
  if (!cameraTrack || filter === 'none') return;
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = new MediaStream([cameraTrack]);
  void v.play().catch(() => {});
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  let alive = true;
  const draw = () => {
    if (!alive) return;
    if (v.videoWidth) {
      if (c.width !== v.videoWidth) c.width = v.videoWidth;
      if (c.height !== v.videoHeight) c.height = v.videoHeight;
      ctx.filter = filter;
      ctx.drawImage(v, 0, 0);
    }
    requestAnimationFrame(draw);
  };
  draw();
  const track = c.captureStream(24).getVideoTracks()[0];
  processed = {
    track,
    stop: () => {
      alive = false;
      track.stop();
      v.srcObject = null;
    },
  };
}

export async function setVideoFilter(filter: string) {
  useCall.setState({ filter });
  buildProcessed(filter);
  replaceVideoEverywhere();
}

export async function setSystemBlur(on: boolean) {
  if (!cameraTrack) return;
  try {
    await cameraTrack.applyConstraints({ advanced: [{ backgroundBlur: on } as any] });
    useCall.setState({ systemBlur: on });
  } catch {
    toast('Hintergrund-Unschärfe wird von dieser Kamera nicht unterstützt', 'error');
  }
}

/* ───────────── speaking detection (active speaker) ───────────── */

function startMeter() {
  if (meter) return;
  const ctx = new AudioContext();
  const analysers = new Map<string, AnalyserNode>();
  const buf = new Uint8Array(512);
  const level = (a: AnalyserNode) => {
    a.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += ((v - 128) / 128) ** 2;
    return Math.sqrt(sum / buf.length);
  };
  const timer = setInterval(() => {
    if (audioTrack && !analysers.has('self')) attachAnalyser('self', new MediaStream([audioTrack]));
    const st = S();
    const selfLevel = analysers.get('self');
    const selfSpeaking = !!selfLevel && !st.muted && level(selfLevel) > 0.04;
    if (selfSpeaking !== st.selfSpeaking) useCall.setState({ selfSpeaking });
    for (const [sid, a] of analysers) {
      if (sid === 'self') continue;
      const p = st.peers[sid];
      if (!p) {
        analysers.delete(sid);
        continue;
      }
      const speaking = level(a) > 0.04;
      if (speaking !== p.speaking) updatePeer(sid, { speaking });
    }
  }, 250);
  const attachAnalyser = (id: string, stream: MediaStream) => {
    try {
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      analysers.set(id, an);
    } catch {
      /* stream without audio */
    }
  };
  meter = { ctx, timer, analysers };
  (meter as any).attach = attachAnalyser;
}

function meterAttach(id: string, stream: MediaStream) {
  if (!meter) startMeter();
  if (!meter!.analysers.has(id) && stream.getAudioTracks().length) (meter as any).attach(id, stream);
}

function stopMeter() {
  if (!meter) return;
  clearInterval(meter.timer);
  void meter.ctx.close().catch(() => {});
  meter = null;
}

/* ───────────── peer connections ───────────── */

function signal(to: string, data: unknown) {
  const callId = S().call?.id;
  if (!callId) return;
  void transport.request('call:signal', { callId, to, data }).catch(() => {});
}

function createPeer(p: Participant, initiator: boolean): PcEntry {
  const existing = pcs.get(p.socketId);
  if (existing) return existing;
  const pc = new RTCPeerConnection({ iceServers: ice.iceServers, iceTransportPolicy: ice.iceTransportPolicy ?? 'all' });
  const entry: PcEntry = { pc, remote: new MediaStream(), pending: [], initiator, makingOffer: false };
  pcs.set(p.socketId, entry);
  useCall.setState({
    peers: {
      ...S().peers,
      [p.socketId]: {
        socketId: p.socketId,
        key: p.key,
        userId: p.userId,
        name: nameFor(p),
        avatarUrl: p.userId ? (useChats.getState().profiles[p.userId]?.avatarThumbUrl ?? null) : null,
        stream: null,
        muted: p.muted,
        video: p.video,
        screen: p.screen,
        speaking: false,
        connection: 'new',
      },
    },
  });
  void ensureProfile(p.userId);
  if (initiator) {
    const a = pc.addTransceiver('audio', { direction: 'sendrecv' });
    const v = pc.addTransceiver('video', { direction: 'sendrecv' });
    void a.sender.replaceTrack(audioTrack);
    void v.sender.replaceTrack(sendVideoTrack());
  }
  pc.ontrack = (e) => {
    if (!entry.remote.getTracks().includes(e.track)) entry.remote.addTrack(e.track);
    updatePeer(p.socketId, { stream: entry.remote });
    if (e.track.kind === 'audio') meterAttach(p.socketId, new MediaStream([e.track]));
  };
  pc.onicecandidate = (e) => e.candidate && signal(p.socketId, { type: 'candidate', candidate: e.candidate.toJSON() });
  pc.onconnectionstatechange = () => {
    updatePeer(p.socketId, { connection: pc.connectionState });
    if (pc.connectionState === 'connected') onConnected();
    if (pc.connectionState === 'failed' && entry.initiator) void makeOffer(p.socketId, true);
  };
  if (initiator) void makeOffer(p.socketId);
  return entry;
}

async function makeOffer(socketId: string, iceRestart = false) {
  const e = pcs.get(socketId);
  if (!e) return;
  try {
    e.makingOffer = true;
    const offer = await e.pc.createOffer({ iceRestart });
    await e.pc.setLocalDescription(offer);
    signal(socketId, { type: 'offer', sdp: offer.sdp });
  } catch (err) {
    console.warn('[call] offer failed', err);
  } finally {
    e.makingOffer = false;
  }
}

async function onSignal(d: { callId: string; from: string; fromKey: string; data: any }) {
  if (d.callId !== S().call?.id) return;
  let e = pcs.get(d.from);
  const data = d.data ?? {};
  if (!e) {
    if (data.type !== 'offer') return;
    const guest = d.fromKey.startsWith('guest:');
    e = createPeer({ key: d.fromKey, userId: guest ? null : d.fromKey, socketId: d.from, deviceId: null, muted: false, video: false, screen: false }, false);
  }
  const pc = e.pc;
  try {
    if (data.type === 'offer') {
      await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      for (const t of pc.getTransceivers()) {
        if (t.currentDirection === 'stopped') continue;
        if (t.direction !== 'sendrecv') t.direction = 'sendrecv';
        const kind = t.receiver.track?.kind;
        await t.sender.replaceTrack(kind === 'audio' ? audioTrack : sendVideoTrack()).catch(() => {});
      }
      for (const c of e.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      signal(d.from, { type: 'answer', sdp: answer.sdp });
      void applyLowData();
    } else if (data.type === 'answer') {
      if (pc.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      for (const c of e.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      void applyLowData();
    } else if (data.type === 'candidate' && data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else e.pending.push(data.candidate);
    }
  } catch (err) {
    console.warn('[call] signal handling failed', err);
  }
}

function closePeer(socketId: string) {
  const e = pcs.get(socketId);
  if (e) {
    e.pc.close();
    pcs.delete(socketId);
  }
  const peers = { ...S().peers };
  delete peers[socketId];
  useCall.setState({ peers });
  meter?.analysers.delete(socketId);
}

function onConnected() {
  stopRinging();
  if (S().phase !== 'active') useCall.setState({ phase: 'active', startedAt: S().startedAt ?? Date.now() });
}

export async function applyLowData(on = S().lowData) {
  for (const { pc } of pcs.values())
    for (const s of pc.getSenders()) {
      if (s.track?.kind !== 'video') continue;
      const params = s.getParameters();
      if (!params.encodings?.length) continue;
      params.encodings[0].maxBitrate = on ? 150_000 : 1_500_000;
      params.encodings[0].scaleResolutionDownBy = on ? 2 : 1;
      await s.setParameters(params).catch(() => {});
    }
}

/* ───────────── transport events for the active call ───────────── */

function bind() {
  unbind();
  bound = [
    transport.on('call:signal', (d) => void onSignal(d)),
    transport.on('call:participant-joined', (d: { callId: string; participant: Participant }) => {
      if (d.callId !== S().call?.id) return;
      stopRinging();
      if (S().phase === 'outgoing') useCall.setState({ phase: 'connecting' });
      createPeer(d.participant, false);
      markGroupIfNeeded();
    }),
    transport.on('call:participant-left', (d: { callId: string; socketId: string }) => {
      if (d.callId !== S().call?.id) return;
      closePeer(d.socketId);
      const st = S();
      if (!st.call?.isGroup && st.phase !== 'outgoing' && !Object.keys(st.peers).length) void finish('ended');
    }),
    transport.on('call:state', (d: { callId: string; socketId: string; muted?: boolean; video?: boolean; screen?: boolean }) => {
      if (d.callId !== S().call?.id) return;
      const patch: Partial<PeerView> = {};
      if (d.muted !== undefined) patch.muted = d.muted;
      if (d.video !== undefined) patch.video = d.video;
      if (d.screen !== undefined) patch.screen = d.screen;
      updatePeer(d.socketId, patch);
    }),
    transport.on('call:ended', (d: { callId: string; reason: string }) => {
      if (d.callId === S().call?.id) void finish(d.reason);
    }),
  ];
}

function unbind() {
  bound.forEach((f) => f());
  bound = [];
}

function joinError(code: string) {
  return code === 'call_ended' ? 'Der Anruf ist bereits beendet.' : code === 'call_full' ? 'Der Anruf ist voll (max. 32 Teilnehmende).' : code === 'forbidden' ? 'Du darfst diesem Anruf nicht beitreten.' : 'Beitritt fehlgeschlagen.';
}

async function join(callId: string) {
  const st = S();
  const r = await transport.request<{ ok: boolean; error?: string; participants: Participant[]; self: Participant; ice: typeof ice }>('call:join', { callId, video: st.video, muted: st.muted });
  if (!r?.ok) throw new Error(joinError(r?.error ?? 'error'));
  ice = r.ice ?? { iceServers: [] };
  for (const p of r.participants) if (p.socketId !== r.self.socketId) createPeer(p, true);
  if (r.participants.filter((p) => p.socketId !== r.self.socketId).length && S().phase === 'outgoing') useCall.setState({ phase: 'connecting' });
  mediaSessionHandlers();
}

function mediaSessionHandlers() {
  const ms = navigator.mediaSession as any;
  if (!ms?.setActionHandler) return;
  for (const [action, fn] of [
    ['hangup', () => void hangup()],
    ['togglemicrophone', () => toggleMute()],
    ['togglecamera', () => void toggleVideo()],
  ] as const)
    try {
      ms.setActionHandler(action, fn);
    } catch {
      /* unsupported action */
    }
}

function describeTarget(chatId: string | null, fallback: string) {
  if (chatId && useChats.getState().chats[chatId]) {
    const c = useChats.getState().chats[chatId];
    return { title: chatTitle(chatId), avatar: c.type === 'direct' ? (c.peer?.avatarThumbUrl ?? null) : c.avatarUrl };
  }
  return { title: fallback, avatar: null };
}

/* ───────────── public API ───────────── */

export async function startCall(target: { chatId?: string; userIds?: string[] }, media: 'audio' | 'video') {
  if (S().phase !== 'idle') return toast('Du bist bereits in einem Anruf');
  try {
    await acquireLocal(media === 'video');
  } catch {
    return toast('Kein Zugriff auf Mikrofon/Kamera. Bitte erlaube den Zugriff in den Browser-Einstellungen.', 'error');
  }
  try {
    const r = await api<{ call: CallInfo; ringing: number; silenced: number }>('/calls', { body: { ...target, media } });
    const names = target.userIds?.map((u) => profileName(useChats.getState().profiles[u])).join(', ') ?? 'Anruf';
    const d = describeTarget(r.call.chatId, names);
    transport = appTransport;
    useCall.setState({ phase: 'outgoing', call: r.call, ...d, ended: null, minimized: false, startedAt: null, guest: false, lowData: !!useApp.getState().me?.settings?.callLowData });
    bind();
    await join(r.call.id);
    if (r.ringing === 0 && !r.call.isGroup) toast(r.silenced ? 'Die Person hat Anrufe von Unbekannten stummgeschaltet.' : 'Die Person ist gerade nicht erreichbar.');
    startRinging(true);
  } catch (e) {
    cleanup();
    toast(errorText(e), 'error');
  }
}

/** Join an existing call (group call in progress, call link). */
export async function joinExisting(call: CallInfo, opts: { video: boolean; t?: Transport; guest?: boolean; title?: string }) {
  if (S().phase !== 'idle') await hangup();
  try {
    await acquireLocal(opts.video);
  } catch {
    toast('Kein Zugriff auf Mikrofon/Kamera.', 'error');
    return false;
  }
  transport = opts.t ?? appTransport;
  const d = opts.title ? { title: opts.title, avatar: null } : describeTarget(call.chatId, 'Gruppenanruf');
  useCall.setState({ phase: 'connecting', call, ...d, ended: null, minimized: false, startedAt: null, guest: !!opts.guest, lowData: !opts.guest && !!useApp.getState().me?.settings?.callLowData });
  bind();
  try {
    await join(call.id);
    return true;
  } catch (e) {
    toast((e as Error).message, 'error');
    cleanup();
    return false;
  }
}

export async function acceptIncoming(inc: IncomingCall, video: boolean) {
  stopRinging();
  void clearSystemNotice(`call-${inc.call.id}`);
  useCall.setState({ incoming: S().incoming.filter((i) => i.call.id !== inc.call.id) });
  if (S().phase !== 'idle') await hangup();
  const title = inc.chat?.type === 'group' ? (inc.chat.name ?? 'Gruppe') : inc.caller.displayName ?? 'Anruf';
  await joinExisting(inc.call, { video, title });
  useCall.setState({ avatar: inc.chat?.type === 'group' ? inc.chat.avatarUrl : (inc.caller.avatarUrl ?? null) });
}

export function declineIncoming(inc: IncomingCall, busy = false) {
  useCall.setState({ incoming: S().incoming.filter((i) => i.call.id !== inc.call.id) });
  void clearSystemNotice(`call-${inc.call.id}`);
  if (!S().incoming.length && S().phase === 'idle') stopRinging();
  void appTransport.request('call:decline', { callId: inc.call.id, busy }).catch(() => {});
}

function cleanup() {
  unbind();
  for (const id of [...pcs.keys()]) pcs.get(id)?.pc.close();
  pcs.clear();
  stopLocal();
  stopMeter();
  stopRinging();
  if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
  transport.close?.();
  transport = appTransport;
  useCall.setState({ phase: 'idle', call: null, peers: {}, local: null, screen: false, video: false, muted: false, startedAt: null, filter: 'none', minimized: false });
}

async function finish(reason: string) {
  if (S().phase === 'idle') return;
  cleanup();
  playHangupTone();
  useCall.setState({ ended: { reason, at: Date.now() } });
  setTimeout(() => {
    if (S().ended && Date.now() - S().ended!.at >= 2400) useCall.setState({ ended: null });
  }, 2500);
}

export async function hangup() {
  const st = S();
  if (st.phase === 'idle') return;
  try {
    await transport.request('call:leave', {});
  } catch {
    /* offline */
  }
  await finish('hangup');
}

export function toggleMute() {
  const muted = !S().muted;
  if (audioTrack) audioTrack.enabled = !muted;
  useCall.setState({ muted });
  const callId = S().call?.id;
  if (callId) void transport.request('call:state', { callId, muted }).catch(() => {});
}

export async function toggleVideo() {
  const st = S();
  const callId = st.call?.id;
  if (cameraTrack) {
    cameraTrack.stop();
    cameraTrack = null;
    processed?.stop();
    processed = null;
    replaceVideoEverywhere();
    useCall.setState({ video: false });
  } else {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: st.facing, width: { ideal: 1280 }, height: { ideal: 720 } } });
      cameraTrack = s.getVideoTracks()[0];
      buildProcessed(st.filter);
      replaceVideoEverywhere();
      useCall.setState({ video: true, systemBlur: blurCapability() });
    } catch {
      return toast('Kamera nicht verfügbar', 'error');
    }
  }
  if (callId) void transport.request('call:state', { callId, video: S().video }).catch(() => {});
}

export async function switchCamera() {
  const facing = S().facing === 'user' ? 'environment' : 'user';
  useCall.setState({ facing });
  if (!cameraTrack) return;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } });
    cameraTrack.stop();
    cameraTrack = s.getVideoTracks()[0];
    buildProcessed(S().filter);
    replaceVideoEverywhere();
  } catch {
    toast('Kamera konnte nicht gewechselt werden', 'error');
  }
}

export async function toggleScreenShare() {
  const callId = S().call?.id;
  if (screenTrack) {
    screenTrack.stop();
    screenTrack = null;
  } else {
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      screenTrack = s.getVideoTracks()[0];
      screenTrack.onended = () => {
        screenTrack = null;
        replaceVideoEverywhere();
        useCall.setState({ screen: false });
        if (S().call) void transport.request('call:state', { callId: S().call!.id, screen: false }).catch(() => {});
      };
    } catch {
      return;
    }
  }
  replaceVideoEverywhere();
  useCall.setState({ screen: !!screenTrack });
  if (callId) void transport.request('call:state', { callId, screen: !!screenTrack, video: !!screenTrack || S().video }).catch(() => {});
}

export async function selectMicrophone(deviceId: string) {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true } });
    const t = s.getAudioTracks()[0];
    t.enabled = !S().muted;
    audioTrack?.stop();
    audioTrack = t;
    for (const { pc } of pcs.values()) for (const tr of pc.getTransceivers()) if (tr.receiver.track?.kind === 'audio') void tr.sender.replaceTrack(t);
    meter?.analysers.delete('self');
    refreshLocalStream();
  } catch {
    toast('Mikrofon konnte nicht gewechselt werden', 'error');
  }
}

export function setLowData(on: boolean) {
  useCall.setState({ lowData: on });
  void applyLowData(on);
}

/* ───────────── incoming calls (logged-in app) ───────────── */

/** Rings the way a call rings while Verda is open: the app's ringtone, and a notification while it is not on screen. */
function ringInApp(inc: IncomingCall) {
  if (S().phase === 'idle') startRinging(false);
  else navigator.vibrate?.([200, 100, 200]);
  if (document.visibilityState !== 'visible')
    void showSystemNotice({
      title: inc.chat?.type === 'group' ? (inc.chat.name ?? 'Gruppenanruf') : (inc.caller.displayName ?? 'Anruf'),
      body: inc.call.media === 'video' ? 'Eingehender Videoanruf – tippen zum Annehmen' : 'Eingehender Sprachanruf – tippen zum Annehmen',
      tag: `call-${inc.call.id}`,
      url: `/calls?accept=${inc.call.id}`,
      channel: 'calls',
      sticky: true,
    });
}

/**
 * In the Android app in the background: the phone's own call screen ("Anruf von Alex", over the lock screen too) with
 * the phone's ringtone. False where the app cannot show it.
 */
async function ringOnPhone(inc: IncomingCall & { declineToken?: string }): Promise<boolean> {
  if (!isNativeApp()) return false;
  const group = inc.chat?.type === 'group' || !!inc.call.isGroup;
  const caller = profileName(useChats.getState().profiles[inc.caller.id], inc.caller.displayName ?? 'Unbekannt');
  const { showNativeCall } = await import('./nativePush');
  return showNativeCall({
    callId: inc.call.id,
    title: group ? (inc.chat?.name ?? 'Gruppenanruf') : caller,
    body: group ? `${caller} ruft an` : undefined,
    media: inc.call.media === 'video' ? 'video' : 'audio',
    group,
    chatId: inc.chat?.id,
    uid: useApp.getState().userId ?? undefined,
    declineToken: inc.declineToken,
  });
}

/** set when the call screen's Annehmen or Ablehnen opened the app: it handles the call, nothing rings again */
let callLinkAt = 0;
export function noteCallLink() {
  callLinkAt = Date.now();
}

export function wireCalls() {
  const offs = [
    on('ws:call:incoming', (inc: IncomingCall & { declineToken?: string }) => {
      if (S().incoming.some((i) => i.call.id === inc.call.id) || S().call?.id === inc.call.id) return;
      useCall.setState({ incoming: [...S().incoming, inc] });
      if (inc.caller.id) useChats.getState().setProfiles([{ id: inc.caller.id, displayName: inc.caller.displayName ?? null, avatarUrl: inc.caller.avatarUrl ?? null } as any]);
      if (!notificationSettings().calls) return;
      // Verda in the background and not in a call: ring like a phone call; else as before
      if (document.visibilityState !== 'visible' && S().phase === 'idle')
        void ringOnPhone(inc).then((shown) => {
          if (!shown && S().incoming.some((i) => i.call.id === inc.call.id)) ringInApp(inc);
        });
      else ringInApp(inc);
    }),
    on('ws:call:handled', (d: { callId: string; deviceId?: string }) => {
      void clearSystemNotice(`call-${d.callId}`);
      if (d.deviceId && d.deviceId === useApp.getState().deviceId) return;
      if (S().incoming.some((i) => i.call.id === d.callId)) {
        useCall.setState({ incoming: S().incoming.filter((i) => i.call.id !== d.callId) });
        if (!S().incoming.length && S().phase === 'idle') stopRinging();
      }
    }),
    on('ws:call:ended', (d: { callId: string; reason: string }) => {
      void clearSystemNotice(`call-${d.callId}`);
      if (S().incoming.some((i) => i.call.id === d.callId)) {
        useCall.setState({ incoming: S().incoming.filter((i) => i.call.id !== d.callId) });
        if (!S().incoming.length && S().phase === 'idle') stopRinging();
      }
    }),
  ];
  const beforeUnload = () => {
    if (S().phase !== 'idle') void transport.request('call:leave', {}).catch(() => {});
  };
  window.addEventListener('beforeunload', beforeUnload);
  // Verda comes on screen while a call rings on the phone: its own incoming call screen takes over, with its ringtone
  const onScreen = () => {
    if (document.visibilityState !== 'visible' || !isNativeApp() || !S().incoming.length) return;
    for (const inc of S().incoming) void clearSystemNotice(`call-${inc.call.id}`);
    setTimeout(() => {
      const st = S();
      if (document.visibilityState !== 'visible' || st.phase !== 'idle' || !st.incoming.length || Date.now() - callLinkAt < 5_000) return;
      if (notificationSettings().calls) startRinging(false);
    }, 900);
  };
  document.addEventListener('visibilitychange', onScreen);
  return () => {
    offs.forEach((f) => f());
    window.removeEventListener('beforeunload', beforeUnload);
    document.removeEventListener('visibilitychange', onScreen);
  };
}

/** Accept/decline from a notification action (/calls?accept=<id>). */
export async function handleCallAction(action: 'accept' | 'decline', callId: string) {
  let inc = S().incoming.find((i) => i.call.id === callId);
  if (!inc) {
    try {
      const list = await api<(CallInfo & { participants: any[] })[]>('/calls');
      const c = list.find((x) => x.id === callId);
      if (!c || c.status === 'ended' || c.status === 'missed' || c.status === 'declined') return toast('Der Anruf ist bereits beendet.');
      inc = { call: c, caller: { id: c.initiatorId, displayName: profileName(useChats.getState().profiles[c.initiatorId]) }, chat: c.chatId ? { id: c.chatId, name: chatTitle(c.chatId), type: c.isGroup ? 'group' : 'direct', avatarUrl: null } : null };
    } catch (e) {
      return toast(errorText(e), 'error');
    }
  }
  if (action === 'accept') await acceptIncoming(inc, inc.call.media === 'video');
  else declineIncoming(inc);
}

/** Ring more people into the running call (turns it into a group call). */
export async function inviteToCall(userIds: string[]) {
  const call = S().call;
  if (!call) return null;
  const r = await api<{ ringing: number; silenced: number; full: boolean }>(`/calls/${call.id}/invite`, { body: { userIds } });
  if (S().call?.id === call.id) useCall.setState({ call: { ...S().call!, isGroup: true } });
  return r;
}

/** Guest link for the running call (people without an account can join in the browser). */
export async function callShareLink(): Promise<string | null> {
  const call = S().call;
  if (!call) return null;
  if (call.link) return call.link;
  const c = await api<CallInfo>(`/calls/${call.id}/link`, { method: 'POST' });
  if (S().call?.id === call.id) useCall.setState({ call: { ...S().call!, link: c.link, isGroup: true } });
  return c.link;
}

/** Group state for 1:1 calls that grew (someone was invited by the other side). */
export function markGroupIfNeeded() {
  const st = S();
  if (st.call && !st.call.isGroup && Object.keys(st.peers).length >= 2) useCall.setState({ call: { ...st.call, isGroup: true } });
}
