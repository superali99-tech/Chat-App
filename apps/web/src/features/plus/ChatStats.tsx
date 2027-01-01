/** Chat statistics (Verda Plus): counted on this device from the messages stored here; nothing is sent anywhere. */
import { useEffect, useState } from 'react';
import { Camera, CalendarDays, Clock, MessageCircle, Mic, SmilePlus } from 'lucide-react';
import { Modal, Spinner } from '../../components/ui';
import { allMessages } from '../../lib/db';
import { senderName } from '../../lib/format';
import { useApp } from '../../lib/store';
import type { LocalMessage } from '../../lib/types';

const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const num = (n: number) => n.toLocaleString('de-DE');

export function chatStats(all: LocalMessage[]) {
  const list = all.filter((m) => !m.system?.type && !['system', 'deleted', 'undecryptable'].includes(m.type) && !m.deletedForEveryone);
  const people = new Map<string, number>();
  const emoji = new Map<string, number>();
  const days = Array<number>(7).fill(0);
  const hours = Array<number>(24).fill(0);
  const dates = new Set<number>();
  let photos = 0;
  let voice = 0;
  for (const m of list) {
    people.set(m.senderId, (people.get(m.senderId) ?? 0) + 1);
    const d = new Date(m.ts);
    days[(d.getDay() + 6) % 7]++;
    hours[d.getHours()]++;
    dates.add(Math.round(new Date(m.ts).setHours(12, 0, 0, 0) / 86_400_000));
    if (m.type === 'image' || m.type === 'video' || m.type === 'gif') photos++;
    if (m.type === 'voice') voice++;
    for (const e of (m.text ?? m.caption ?? '').match(/\p{Extended_Pictographic}(\u200d\p{Extended_Pictographic}|\ufe0f|\p{Emoji_Modifier})*/gu) ?? []) emoji.set(e, (emoji.get(e) ?? 0) + 1);
  }
  // the longest run of days in a row with messages
  let streak = 0;
  for (const d of dates) {
    if (dates.has(d - 1)) continue;
    let n = 1;
    while (dates.has(d + n)) n++;
    streak = Math.max(streak, n);
  }
  const top = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
  const hour = hours.indexOf(Math.max(...hours));
  return { total: list.length, since: list[0]?.ts ?? null, people: top(people, 6), emoji: top(emoji, 5), days, hour, photos, voice, streak };
}

export function ChatStatsModal({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const me = useApp((s) => s.userId);
  const [s, setS] = useState<ReturnType<typeof chatStats> | null>(null);
  useEffect(() => {
    void allMessages(chatId).then((l) => setS(chatStats(l)));
  }, [chatId]);
  if (!s)
    return (
      <Modal title="Chat-Statistik" onClose={onClose}>
        <div className="center" style={{ padding: 40 }}>
          <Spinner late />
        </div>
      </Modal>
    );
  const most = Math.max(1, ...s.days);
  const first = Math.max(1, ...s.people.map((p) => p[1]));
  const tiles = [
    { icon: <MessageCircle size={17} />, n: num(s.total), l: s.total === 1 ? 'Nachricht' : 'Nachrichten' },
    { icon: <Camera size={17} />, n: num(s.photos), l: 'Fotos & Videos' },
    { icon: <Mic size={17} />, n: num(s.voice), l: s.voice === 1 ? 'Sprachnachricht' : 'Sprachnachrichten' },
    { icon: <CalendarDays size={17} />, n: num(s.streak), l: s.streak === 1 ? 'Tag in Folge' : 'Tage in Folge' },
  ];
  return (
    <Modal title="Chat-Statistik" onClose={onClose}>
      {!s.total ? (
        <p className="muted center" style={{ padding: '18px 0' }}>Hier gibt es noch keine Nachrichten.</p>
      ) : (
        <div className="chat-stats">
          <div className="tiles">
            {tiles.map((x) => (
              <div key={x.l}>
                <span className="ic">{x.icon}</span>
                <b>{x.n}</b>
                <span>{x.l}</span>
              </div>
            ))}
          </div>
          <h4>Wer schreibt am meisten?</h4>
          <div className="people">
            {s.people.map(([id, n]) => (
              <div key={id}>
                <span className="ellipsis">{id === me ? 'Du' : senderName(id)}</span>
                <span className="n">
                  {num(n)} · {Math.round((n / s.total) * 100)} %
                </span>
                <span className="bar">
                  <i style={{ width: `${(n / first) * 100}%` }} />
                </span>
              </div>
            ))}
          </div>
          <h4>Nachrichten pro Wochentag</h4>
          <div className="days">
            {s.days.map((n, i) => (
              <div key={DAYS[i]} title={`${DAYS[i]}: ${num(n)}`}>
                <span className="v">{num(n)}</span>
                <span className="col-bar">
                  <i style={{ height: `${(n / most) * 100}%` }} />
                </span>
                <span>{DAYS[i]}</span>
              </div>
            ))}
          </div>
          <div className="facts">
            <div>
              <Clock size={17} /> Am meisten los ist zwischen {s.hour} und {s.hour + 1} Uhr.
            </div>
            {s.emoji.length > 0 && (
              <div>
                <SmilePlus size={17} /> Beliebteste Emojis: <span className="em">{s.emoji.map((e) => e[0]).join(' ')}</span>
              </div>
            )}
          </div>
          <p className="muted tiny" style={{ margin: '14px 0 0', lineHeight: 1.5 }}>
            Gezählt auf diesem Gerät{s.since ? `, seit dem ${new Date(s.since).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}. Nichts davon wird übertragen.
          </p>
        </div>
      )}
    </Modal>
  );
}
