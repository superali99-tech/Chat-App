import { io, type Socket } from 'socket.io-client';
import { socketEndpoint } from './config';
import { accessToken, baseFor } from './api';
import { emit } from './bus';
import { useApp } from './store';

let socket: Socket | null = null;

/** Server → client events that are forwarded onto the bus as `ws:<event>` */
const FORWARD = [
  'scheduled:done',
  'ready',
  'msg:new',
  'receipt',
  'chat:read',
  'chat:update',
  'chat:state',
  'chat:cleared',
  'chat:deleted',
  'chat-lists:update',
  'typing',
  'presence',
  'devices:changed',
  'keys:low',
  'session:revoked',
  'me:update',
  'settings:update',
  'profile:update',
  'contacts:update',
  'contact:phone_changed',
  'community:update',
  'space:update',
  'space:activity',
  'space:typing',
  'space:voice',
  'space:notification',
  'space:inbox',
  'space:read',
  'status:new',
  'status:viewed',
  'status:liked',
  'status:answer',
  'status:deleted',
  'channel:post',
  'channel:update',
  'notification',
  'maintenance',
  'announcement',
  'config:update',
  'safety:update',
  'support:reply',
  'call:incoming',
  'call:handled',
  'call:participant-joined',
  'call:participant-left',
  'call:signal',
  'call:state',
  'call:ended',
  'order:update',
];

export function connectSocket(userId: string) {
  disconnectSocket();
  const { url, path } = socketEndpoint(baseFor(userId));
  const s = io(url, {
    path,
    transports: ['websocket', 'polling'],
    auth: (cb) => {
      accessToken(userId).then((token) => cb({ token }));
    },
    reconnectionDelay: 800,
    reconnectionDelayMax: 10_000,
  });
  socket = s;
  s.on('connect', () => {
    useApp.getState().set({ connected: true });
    emit('ws:connect');
  });
  s.on('disconnect', (reason) => {
    useApp.getState().set({ connected: false });
    emit('ws:disconnect', reason);
  });
  s.on('connect_error', async (err) => {
    useApp.getState().set({ connected: false });
    if (err.message === 'maintenance') emit('maintenance', { enabled: true });
    if (['unauthorized', 'invalid_token', 'session_revoked'].includes(err.message)) {
      const t = await accessToken(userId, true);
      if (!t) return; // session expired → handled by the app
    }
  });
  for (const ev of FORWARD) s.on(ev, (data: unknown) => emit(`ws:${ev}`, data));
  return s;
}

/** Back in the foreground or online again: connect at once instead of waiting for the next retry. */
function reconnectNow() {
  const s = socket;
  if (!s || s.connected || document.visibilityState === 'hidden') return;
  s.disconnect();
  s.connect();
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', reconnectNow);
  document.addEventListener('visibilitychange', reconnectNow);
}

export function disconnectSocket() {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
  useApp.getState().set({ connected: false });
}

export function getSocket() {
  return socket;
}

export function isConnected() {
  return !!socket?.connected;
}

export class SocketTimeout extends Error {
  code = 'timeout';
}

/** emit with acknowledgement; rejects when offline or on timeout */
export function request<T = any>(event: string, data?: unknown, timeoutMs = 20_000): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!socket?.connected) return reject(new SocketTimeout('offline'));
    socket.timeout(timeoutMs).emit(event, data, (err: unknown, res: T) => {
      if (err) reject(new SocketTimeout('timeout'));
      else resolve(res);
    });
  });
}

/** fire and forget */
export function send(event: string, data?: unknown) {
  socket?.emit(event, data);
}
