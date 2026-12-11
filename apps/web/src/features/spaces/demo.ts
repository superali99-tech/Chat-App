import type { Channel, Entry, Member, Message, Space } from './model';

export const demoMe: Member = { id: 'guest', role: 'member', name: 'Gast', username: null, avatar: null, online: true };

const members: Member[] = [
  { id: 'mira', name: 'Mira Chen', username: 'mira', role: 'owner', online: true, avatar: '/studio/mira.webp' },
  { id: 'noah', name: 'Noah Weber', username: 'noah', role: 'moderator', online: true, avatar: '/studio/noah.webp' },
  { id: 'lea', name: 'Lea Hoffmann', username: 'lea', role: 'member', online: true, avatar: '/studio/lea.webp' },
  { id: 'ben', name: 'Ben Fischer', username: 'ben', role: 'member', online: true, avatar: '/studio/ben.webp' },
  { id: 'zoe', name: 'Zoë Klein', username: 'zoe', role: 'member', online: false, avatar: '/studio/zoe.webp' },
  { id: 'emi', name: 'Emi Tanaka', username: 'emi', role: 'member', online: false, avatar: '/studio/emi.webp' },
];

function channel(id: string, name: string, category: string, overrides: Partial<Channel> = {}): Channel {
  return { id, name, category, kind: 'text', topic: '', staffOnly: false, position: 0, unread: false, voice: [], ...overrides };
}

const studio: Space = {
  id: 'studio', name: 'Verda Studio', description: 'Ein Ort für Ideen, Projekte und gute Gespräche.',
  color: 'mint', discoverable: true, role: 'member', memberCount: members.length, unread: 0,
  notifications: 'all', inviteCode: null, filteredWords: [], bans: [], members,
  channels: [
    channel('welcome', 'willkommen', 'Einstieg', { topic: 'Stell dich vor und lern die Community kennen' }),
    channel('updates', 'ankündigungen', 'Einstieg', { kind: 'announcement', topic: 'Neuigkeiten aus dem Studio' }),
    channel('general', 'allgemein', 'Textkanäle', { topic: 'Der Treffpunkt für alle' }),
    channel('projects', 'projekte', 'Textkanäle', { topic: 'Zeig uns, woran du arbeitest', unread: true }),
    channel('ideas', 'ideenwerkstatt', 'Textkanäle', { kind: 'forum', topic: 'Neue Ideen und Feedback' }),
    channel('off-topic', 'off-topic', 'Textkanäle', { topic: 'Alles nebenbei' }),
    channel('lounge', 'Lounge', 'Sprachkanäle', { kind: 'voice', voice: ['noah', 'ben'] }),
    channel('focus', 'Fokusraum', 'Sprachkanäle', { kind: 'voice', topic: 'Gemeinsam konzentriert arbeiten' }),
  ],
};

export const demoSpaces: Space[] = [
  studio,
  { ...studio, id: 'pixel', name: 'Pixelwerk', color: 'violet', description: 'Illustration, Design und digitale Experimente.', unread: 1, channels: [channel('pixel-chat', 'atelier', 'Textkanäle', { topic: 'Zeig deine neueste Arbeit' }), channel('pixel-forum', 'feedback', 'Foren', { kind: 'forum' })] },
  { ...studio, id: 'camp', name: 'Camp Nord', color: 'amber', description: 'Rausgehen, entdecken und Erlebnisse teilen.', channels: [channel('camp-chat', 'lagerfeuer', 'Textkanäle', { topic: 'Alles rund ums Draußensein' }), channel('camp-voice', 'Am Feuer', 'Sprachkanäle', { kind: 'voice' })] },
];

function at(hour: number, minute: number) {
  const date = new Date();
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

function message(id: string, channelId: string, member: number, body: string, minute: number, extra: Partial<Message> = {}): Message {
  const person = members[member];
  return { id, seq: String(minute + 1), channelId, authorId: person.id, author: person.name, avatar: person.avatar, body, createdAt: at(10, minute),
    editedAt: null, pinnedAt: null, deleted: false, parentId: null, replies: 0, reply: null, reactions: [], poll: null, attachment: null, ...extra };
}

export const initialDemoMessages: Message[] = [
  message('m1', 'general', 0, 'Guten Morgen zusammen! 🌿 Schön, dass ihr da seid. Woran arbeitet ihr diese Woche?', 2, {
    reactions: [{ emoji: '👋', count: 5, mine: false }, { emoji: '💚', count: 3, mine: false }], pinnedAt: at(10, 4),
  }),
  message('m2', 'general', 1, 'Morgen! Ich stelle heute die ersten Entwürfe für das neue Board in #projekte vor. Feedback ist willkommen!', 6, {
    replies: 2, reactions: [{ emoji: '🔥', count: 4, mine: false }],
  }),
  message('m3', 'general', 2, 'Ich bin ab 11 Uhr in der Lounge, falls jemand gemeinsam Ideen sammeln mag. ☕', 9),
  message('m4', 'general', 3, 'Bin dabei. Ich bringe ein paar Skizzen mit.', 12, { parentId: 'm2' }),
  message('m5', 'general', 2, 'Schick sie gern schon ins Projekt-Board.', 14, { parentId: 'm2' }),
  message('m6', 'welcome', 0, 'Willkommen! Schreib ein paar Worte über dich und was dich ins Studio bringt.', 4),
  message('m7', 'updates', 0, 'Am Freitag um 17 Uhr treffen wir uns zu unserem Studio-Abend in der Lounge.', 5, { pinnedAt: at(10, 6) }),
  message('m8', 'projects', 1, 'Die ersten Entwürfe fürs Community-Board sind fertig. Welche Richtung gefällt euch?', 15, {
    poll: [{ label: 'Klare Karten', count: 4, mine: false }, { label: 'Offene Pinnwand', count: 2, mine: false }],
  }),
  message('m9', 'ideas', 2, 'Ideensammlung für den nächsten Workshop', 20),
  message('m10', 'off-topic', 4, 'Habt ihr eine Playlist zum Arbeiten, die ich ausprobieren sollte?', 23),
  message('m11', 'pixel-chat', 5, 'Hat jemand Lust auf eine kleine Zeichen-Challenge am Wochenende?', 25),
  message('m12', 'pixel-forum', 3, 'Welche Farben passen zu meinem ersten Plakatentwurf?', 26),
  message('m13', 'camp-chat', 3, 'Ich plane eine Tageswanderung am Samstag. Wer kommt mit?', 27),
];

export const initialDemoInbox: Entry[] = [
  { id: 'n1', spaceId: 'studio', spaceName: 'Verda Studio', channelId: 'projects', channelName: 'projekte', messageId: 'm8',
    threadId: null, readAt: null, mentioned: false, author: 'Noah Weber', preview: 'Die ersten Entwürfe fürs Community-Board sind fertig.', createdAt: at(10, 15) },
  { id: 'n2', spaceId: 'studio', spaceName: 'Verda Studio', channelId: 'updates', channelName: 'ankündigungen', messageId: 'm7',
    threadId: null, readAt: null, mentioned: true, author: 'Mira Chen', preview: 'Am Freitag treffen wir uns zum Studio-Abend.', createdAt: at(10, 5) },
];
