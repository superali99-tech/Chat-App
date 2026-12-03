/** Quick replies of the user's business (own or as team member), used by the composer ("/shortcut"). */
import { api, ApiError } from './api';
import { on } from './bus';
import { useApp } from './store';

export interface QuickReply {
  shortcut: string;
  text: string;
}

const cache = new Map<string, Promise<QuickReply[]>>();
on('ws:me:update', () => cache.clear());

export function quickReplies(): Promise<QuickReply[]> {
  const uid = useApp.getState().userId ?? '';
  let p = cache.get(uid);
  if (!p) {
    p = api<{ quickReplies: QuickReply[] }>('/business/quick-replies').then(
      (r) => r.quickReplies ?? [],
      (e) => {
        // not a business account: remember the empty list; network errors are retried next time
        if (!(e instanceof ApiError && e.status === 403)) cache.delete(uid);
        return [];
      },
    );
    cache.set(uid, p);
  }
  return p;
}
