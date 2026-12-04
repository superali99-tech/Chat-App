import { create } from 'zustand';
import { api } from './api';
import { on } from './bus';
import type { PublicProfile } from './types';
import { useApp, useChats } from './store';
import { isNativeApp } from './config';
import { countryOfPhone } from './countries';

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

/**
 * Android app: sends the address book to the server, which tells which numbers use Verda (needs the contacts
 * permission; at most once a day unless forced). Returns how many contacts were synced and how many use Verda.
 */
export async function syncDeviceContacts(force = false): Promise<{ synced: number; registered: number } | null> {
  const userId = useApp.getState().userId;
  if (!isNativeApp() || !userId) return null;
  const key = `verda.contactsSync:${userId}`;
  if (!force && Date.now() - Number(localStorage.getItem(key) || 0) < 86_400_000) return null;
  const native = await import('./native');
  if ((await native.contactsPermission()) !== 'granted') return null;
  const entries = (await native.readDeviceContacts())
    .map((e) => ({ name: e.name.trim().slice(0, 100) || e.phone, phone: e.phone.replace(/[^\d+]/g, '') }))
    .filter((e) => e.phone.length >= 3 && e.phone.length <= 32);
  const unique = [...new Map(entries.map((e) => [e.phone, e])).values()].slice(0, 5000);
  localStorage.setItem(key, String(Date.now()));
  if (!unique.length) return { synced: 0, registered: 0 };
  const r = await api<{ synced: number; registered: { phone: string; userId: string }[] }>('/contacts/sync', {
    body: { contacts: unique, country: countryOfPhone(useApp.getState().me?.phone) },
  });
  await useContacts.getState().load().catch(() => {});
  return { synced: r.synced, registered: r.registered.filter((x) => x.userId !== userId).length };
}

/** Address-book import (the phone's contacts in the Android app; Contact Picker API on Android/Chrome; vCard file elsewhere). */
export async function importContacts(): Promise<number> {
  if (isNativeApp()) {
    const native = await import('./native');
    const p = (await native.contactsPermission()) === 'granted' ? 'granted' : await native.requestContactsPermission();
    if (p !== 'granted') throw new Error('Verda darf nicht auf deine Kontakte zugreifen. Erlaube es in den Android-Einstellungen → Apps → Verda → Berechtigungen.');
    return (await syncDeviceContacts(true))?.synced ?? 0;
  }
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
