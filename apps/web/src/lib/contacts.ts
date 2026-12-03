import { create } from 'zustand';
import { api } from './api';
import { on } from './bus';
import type { PublicProfile } from './types';
import { useChats } from './store';

export interface Contact {
  phone: string;
  name: string;
  isFavorite: boolean;
  userId: string | null;
  profile: PublicProfile | null;
  notifySettings?: Record<string, unknown>;
}

interface ContactState {
  list: Contact[];
  loaded: boolean;
  load: () => Promise<Contact[]>;
}

export const useContacts = create<ContactState>((set) => ({
  list: [],
  loaded: false,
  load: async () => {
    const list = await api<Contact[]>('/contacts');
    set({ list, loaded: true });
    useChats.getState().setProfiles(list.filter((c) => c.profile).map((c) => c.profile!));
    return list;
  },
}));

on('ws:contacts:update', () => void useContacts.getState().load().catch(() => {}));

export async function saveContact(phone: string, name: string, extra: { isFavorite?: boolean; country?: string } = {}) {
  const r = await api<{ phone: string; userId: string | null; profile: PublicProfile | null }>('/contacts', { method: 'PUT', body: { phone, name, ...extra } });
  await useContacts.getState().load();
  if (r.profile) useChats.getState().setProfiles([r.profile]);
  return r;
}

export async function searchUsers(term: string): Promise<PublicProfile[]> {
  const q = term.trim();
  if (q.length < 2) return [];
  return api<PublicProfile[]>('/users/search', { query: { q } });
}

/** Address-book import (Contact Picker API on Android/Chrome; vCard file elsewhere). */
export async function importContacts(): Promise<number> {
  const nav = navigator as any;
  let entries: { name: string; phone: string }[] = [];
  if (nav.contacts?.select) {
    const picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
    entries = picked.flatMap((c: any) => (c.tel ?? []).map((tel: string) => ({ name: c.name?.[0] ?? tel, phone: tel })));
  } else {
    const file = await new Promise<File | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.vcf,text/vcard,text/x-vcard';
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.click();
    });
    if (!file) return 0;
    entries = parseVcf(await file.text());
  }
  if (!entries.length) return 0;
  const r = await api<{ synced: number }>('/contacts/sync', { body: { contacts: entries.slice(0, 5000) } });
  await useContacts.getState().load();
  return r.synced;
}

export function parseVcf(text: string) {
  const out: { name: string; phone: string }[] = [];
  for (const card of text.split(/BEGIN:VCARD/i).slice(1)) {
    const name = card.match(/\nFN[^:]*:(.+)/i)?.[1]?.trim() ?? card.match(/\nN[^:]*:([^;\r\n]*)/i)?.[1]?.trim() ?? '';
    const tels = [...card.matchAll(/\nTEL[^:]*:([^\r\n]+)/gi)].map((m) => m[1].trim());
    for (const phone of tels) out.push({ name: name || phone, phone });
  }
  return out;
}
