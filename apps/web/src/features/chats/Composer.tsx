import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  CalendarDays,
  Camera,
  Contact as ContactIcon,
  FileText,
  Image as ImageIcon,
  MapPin,
  Mic,
  Paperclip,
  PartyPopper,
  Pencil,
  Reply,
  Send,
  Smile,
  Sparkles,
  Sticker,
  Video,
  X,
  Film,
} from 'lucide-react';
import { Avatar, Menu, type MenuItem } from '../../components/ui';
import { EmojiPicker } from '../../components/EmojiPicker';
import { api, errorText } from '../../lib/api';
import { editMessage, sendContent } from '../../lib/messaging';
import { sendMedia } from '../../lib/media';
import { send as socketSend } from '../../lib/socket';
import { adb } from '../../lib/db';
import { useApp, useChats, useUi, toast } from '../../lib/store';
import { firstUrl, mentionName, previewText, profileName, senderName, MENTION_RE } from '../../lib/format';
import { aiAssist, aiInChatsAllowed, type AssistTask } from '../../lib/ai';
import { quickReplies, type QuickReply } from '../../lib/quickReplies';
import { playSentTone } from '../../lib/sound';
import { VoiceRecorder, type VoiceResult } from './VoiceRecorder';
import { CameraModal, ContactPickModal, EventModal, GifModal, LocationModal, MediaSendModal, PollModal, StickerModal, VideoNoteModal } from './attachments';
import type { ChatSummary, Content, LinkPreview, LocalMessage } from '../../lib/types';
import { featureOn } from '../../lib/features';
import type { EffectId } from '../../lib/effects';
import { planMessage } from '../../lib/schedule';
import { ghostTyping, usePlus } from '../../lib/plus';
import { PlannedBar, SendOptions, whenLabel } from './SendOptions';

type Modal = null | 'camera' | 'videonote' | 'contact' | 'location' | 'poll' | 'event' | 'gif' | 'sticker';

export function replyRef(m: LocalMessage): Content['replyTo'] {
  return { id: m.id, senderId: m.senderId, preview: previewText(m).slice(0, 200), type: m.type };
}

export default function Composer({
  chat,
  replyTo,
  editing,
  onClearReply,
  onClearEdit,
  onSent,
  dropped,
  onDropHandled,
}: {
  chat: ChatSummary;
  replyTo: LocalMessage | null;
  editing: LocalMessage | null;
  onClearReply: () => void;
  onClearEdit: () => void;
  onSent: () => void;
  dropped: File[] | null;
  onDropHandled: () => void;
}) {
  const chatId = chat.id;
  const me = useApp((s) => s.me);
  const config = useApp((s) => s.config);
  const enterToSend = useUi((s) => s.enterToSend);
  const details = useChats((s) => s.details[chatId]);
  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState(false);
  const [attach, setAttach] = useState<{ x: number; y: number; flip: number } | null>(null);
  const [aiMenu, setAiMenu] = useState<{ x: number; y: number; flip: number } | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [files, setFiles] = useState<{ list: File[]; doc: boolean } | null>(null);
  const [recording, setRecording] = useState<null | { release: number; lock?: boolean }>(null);
  const [preview, setPreview] = useState<(LinkPreview & { blocked?: boolean; reason?: string }) | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [mentionQ, setMentionQ] = useState<string | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const mentionMap = useRef(new Map<string, string>());
  const [slashQ, setSlashQ] = useState<string | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);
  const [replies, setReplies] = useState<QuickReply[]>([]);
  const ta = useRef<HTMLTextAreaElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const docInput = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pressStart = useRef(0);
  const [options, setOptions] = useState<null | 'all' | 'later'>(null);
  const held = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // effects and sending later belong to Verda Plus; where it is not offered (an older server), they are not shown
  const canPlan = usePlus().offered && !editing;
  const coarse = useMemo(() => window.matchMedia?.('(pointer: coarse)').matches, []);

  /* drafts */
  useEffect(() => {
    let alive = true;
    mentionMap.current.clear();
    setPreview(null);
    setDismissed(null);
    const mem = useChats.getState().drafts[chatId];
    if (mem !== undefined) setText(mem);
    else
      void adb()
        .get('drafts', chatId)
        .then((d) => alive && setText(d?.text ?? ''))
        .catch(() => setText(''));
    return () => {
      alive = false;
    };
  }, [chatId]);
  const saveDraft = (v: string) => {
    useChats.setState((s) => ({ drafts: { ...s.drafts, [chatId]: v } }));
    clearTimeout(draftTimer.current);
    // what has been sent must not come back as a draft when the app closes right away
    if (!v.trim()) return void adb().delete('drafts', chatId);
    draftTimer.current = setTimeout(() => void adb().put('drafts', { chatId, text: v, at: Date.now() }), 400);
  };

  /* editing: show tokens as @Name */
  useEffect(() => {
    if (!editing) return;
    const raw = editing.type === 'text' ? (editing.text ?? '') : (editing.caption ?? '');
    const display = raw.replace(MENTION_RE, (_, id: string) => {
      const n = mentionName(id);
      mentionMap.current.set(n, id);
      return `@${n}`;
    });
    setText(display);
    setTimeout(() => ta.current?.focus(), 0);
  }, [editing]);

  useEffect(() => {
    if (replyTo) ta.current?.focus();
  }, [replyTo]);

  useEffect(() => {
    if (dropped?.length) {
      setFiles({ list: dropped, doc: false });
      onDropHandled();
    }
  }, [dropped, onDropHandled]);

  /* autosize */
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(160, el.scrollHeight)}px`;
  }, [text]);

  /* link preview (fetched by the sender, embedded encrypted into the message) */
  useEffect(() => {
    const url = firstUrl(text);
    if (!url || url === dismissed || me?.settings?.linkPreviews === false || !featureOn('link_previews', config) || editing) {
      if (!url) setPreview(null);
      return;
    }
    if (preview?.url === url) return;
    const h = setTimeout(() => {
      api<LinkPreview & { blocked?: boolean; reason?: string }>('/util/link-preview', { body: { url } })
        .then((p) => setPreview(p))
        .catch(() => setPreview(null));
    }, 700);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, dismissed]);

  /* members for @mentions */
  useEffect(() => {
    if (chat.type === 'group' && !details) api(`/chats/${chatId}`).then((d) => useChats.getState().setDetails(d)).catch(() => {});
  }, [chat.type, chatId, details]);
  const canMentionAll = chat.type === 'group' && (chat.settings?.mentionAll !== 'admins' || chat.me.role !== 'member');
  const mentionCandidates = useMemo(() => {
    if (mentionQ === null || chat.type !== 'group' || !details) return [];
    const q = mentionQ.toLowerCase();
    const list = details.members
      .filter((m) => m.userId !== me?.id)
      .map((m) => ({ id: m.userId, name: senderName(m.userId), profile: m.profile }))
      .filter((m) => !q || m.name.toLowerCase().includes(q))
      .slice(0, 8);
    return canMentionAll && 'alle'.startsWith(q) ? [{ id: 'all', name: 'alle', profile: undefined }, ...list] : list;
  }, [mentionQ, chat.type, details, me?.id, canMentionAll]);

  const detectMention = (value: string, caret: number) => {
    if (chat.type !== 'group') return setMentionQ(null);
    const m = value.slice(0, caret).match(/(?:^|\s)@([^\s@]{0,30})$/);
    setMentionQ(m ? m[1] : null);
    setMentionIdx(0);
  };
  /* business quick replies: "/shortcut" at the start of an empty message */
  const quickCandidates = useMemo(() => {
    if (slashQ === null) return [];
    const q = slashQ.toLowerCase();
    return replies.filter((r) => r.shortcut.toLowerCase().startsWith(q)).slice(0, 8);
  }, [slashQ, replies]);
  const detectSlash = (value: string) => {
    const m = value.match(/^\/([a-z0-9_-]{0,25})$/i);
    setSlashQ(m ? m[1] : null);
    setSlashIdx(0);
    if (m) void quickReplies().then(setReplies);
  };
  const insertQuick = (r: QuickReply) => {
    const el = ta.current!;
    setText(r.text);
    saveDraft(r.text);
    setSlashQ(null);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(r.text.length, r.text.length);
    });
  };

  const insertMention = (c: { id: string; name: string }) => {
    const el = ta.current!;
    const caret = el.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([^\s@]{0,30})$/, `@${c.name} `);
    const next = before + text.slice(caret);
    if (c.id !== 'all') mentionMap.current.set(c.name, c.id);
    setText(next);
    saveDraft(next);
    setMentionQ(null);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };

  const typing = () => {
    if (ghostTyping()) return;
    const now = Date.now();
    if (now - lastTyping.current > 3000) {
      lastTyping.current = now;
      socketSend('typing', { chatId, state: 'typing' });
    }
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      lastTyping.current = 0;
      socketSend('typing', { chatId, state: 'stopped' });
    }, 5000);
  };
  useEffect(
    () => () => {
      clearTimeout(typingTimer.current);
      if (lastTyping.current) socketSend('typing', { chatId, state: 'stopped' });
    },
    [chatId],
  );

  const encode = useCallback(() => {
    let out = text.trim();
    const mentions = new Set<string>();
    for (const [name, id] of mentionMap.current) {
      if (out.includes(`@${name}`)) {
        out = out.split(`@${name}`).join(`@[${id}]`);
        mentions.add(id);
      }
    }
    if (canMentionAll && /(^|\s)@alle\b/.test(out) && details) for (const m of details.members) if (m.userId !== me?.id) mentions.add(m.userId);
    return { text: out, mentions: [...mentions] };
  }, [text, canMentionAll, details, me?.id]);

  /** `effect` and `at` (send later) come from holding the send button. */
  const send = async (opts: { effect?: EffectId; at?: number } = {}) => {
    const { text: body, mentions } = encode();
    if (!body) return;
    if (body.length > 65536) return toast('Nachricht ist zu lang (max. 65.536 Zeichen)', 'error');
    setText('');
    saveDraft('');
    setMentionQ(null);
    clearTimeout(typingTimer.current);
    if (lastTyping.current) socketSend('typing', { chatId, state: 'stopped' });
    lastTyping.current = 0;
    try {
      if (editing) {
        await editMessage(editing, body);
        onClearEdit();
      } else {
        const lp = preview && !preview.blocked && preview.url === firstUrl(body) ? { url: preview.url, title: preview.title, description: preview.description, siteName: preview.siteName, image: preview.image } : undefined;
        const content: Content = { type: 'text', text: body, mentions: mentions.length ? mentions : undefined, replyTo: replyTo ? replyRef(replyTo) : undefined, linkPreview: lp, effect: opts.effect };
        if (opts.at) {
          const by = await planMessage(chatId, content, opts.at);
          onClearReply();
          toast(by === 'server' ? `Geplant für ${whenLabel(opts.at)}` : `Geplant für ${whenLabel(opts.at)}. Öffne Verda um diese Zeit – dein Server kann es noch nicht allein senden.`, 'success');
        } else {
          await sendContent(chatId, content);
          onClearReply();
          playSentTone();
          onSent();
        }
      }
      mentionMap.current.clear();
      setPreview(null);
      setDismissed(null);
    } catch (e) {
      setText(text);
      toast(errorText(e), 'error');
    }
  };

  const sendVoice = async (r: VoiceResult) => {
    setRecording(null);
    try {
      await sendMedia(chatId, r.blob, { type: 'voice', duration: r.duration, waveform: r.waveform, transcript: r.transcript, viewOnce: r.viewOnce, replyTo: replyTo ? replyRef(replyTo) : undefined });
      onClearReply();
      onSent();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const sendStructured = async (c: Content) => {
    await sendContent(chatId, { ...c, replyTo: replyTo ? replyRef(replyTo) : undefined });
    onClearReply();
    onSent();
  };

  const runAi = async (task: AssistTask, targetLanguage?: string) => {
    try {
      const r = await aiAssist(task, { text: encode().text.replace(MENTION_RE, (_, id: string) => `@${mentionName(id)}`), targetLanguage });
      if (r?.text) {
        setText(r.text);
        saveDraft(r.text);
      }
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const attachItems: MenuItem[] = [
    { label: 'Mit Effekt senden', icon: <PartyPopper size={20} color="#ec4899" />, onClick: () => setOptions('all'), hidden: !text.trim() || !canPlan },
    { label: 'Später senden', icon: <CalendarClock size={20} color="#f59e0b" />, onClick: () => setOptions('later'), hidden: !text.trim() || !canPlan || chat.type === 'self' },
    { label: 'Dokument', icon: <FileText size={20} color="#7f66ff" />, onClick: () => docInput.current?.click() },
    { label: 'Fotos & Videos', icon: <ImageIcon size={20} color="#007bfc" />, onClick: () => photoInput.current?.click() },
    { label: 'Kamera', icon: <Camera size={20} color="#ff2e74" />, onClick: () => setModal('camera') },
    { label: 'Videonachricht', icon: <Film size={20} color="#00a884" />, onClick: () => setModal('videonote') },
    { label: 'Kontakt', icon: <ContactIcon size={20} color="#009de2" />, onClick: () => setModal('contact') },
    { label: 'Standort', icon: <MapPin size={20} color="#e5484d" />, onClick: () => setModal('location') },
    { label: 'Umfrage', icon: <BarChart3 size={20} color="#ffbc38" />, onClick: () => setModal('poll') },
    { label: 'Veranstaltung', icon: <CalendarDays size={20} color="#ff6f4e" />, onClick: () => setModal('event') },
    { label: 'GIF', icon: <Video size={20} color="#0f8f5f" />, onClick: () => setModal('gif'), hidden: !config?.integrations.gifs || !featureOn('gifs', config) },
    { label: 'Sticker', icon: <Sticker size={20} color="#22b77b" />, onClick: () => setModal('sticker') },
  ];

  if (recording)
    return <VoiceRecorder chatId={chatId} holdMode={recording} onSend={sendVoice} onCancel={() => setRecording(null)} />;

  const hasText = !!text.trim();
  return (
    <>
      <PlannedBar
        chatId={chatId}
        onEdit={(v) => {
          setText(v);
          saveDraft(v);
          setTimeout(() => ta.current?.focus(), 0);
        }}
      />
      {quickCandidates.length > 0 && (
        <div className="mention-list card" role="listbox" aria-label="Schnellantworten">
          {quickCandidates.map((r, i) => (
            <button key={r.shortcut} role="option" aria-selected={i === slashIdx} className={`list-item${i === slashIdx ? ' active' : ''}`} onMouseDown={(e) => (e.preventDefault(), insertQuick(r))}>
              <div className="body">
                <div className="name">/{r.shortcut}</div>
                <div className="tiny muted ellipsis">{r.text}</div>
              </div>
            </button>
          ))}
        </div>
      )}
      {mentionCandidates.length > 0 && (
        <div className="mention-list card">
          {mentionCandidates.map((c, i) => (
            <button key={c.id} className={`list-item${i === mentionIdx ? ' active' : ''}`} onMouseDown={(e) => (e.preventDefault(), insertMention(c))}>
              <Avatar name={c.id === 'all' ? '@' : c.name} url={c.profile?.avatarThumbUrl} id={c.id} size={32} />
              <div className="body">
                <div className="name">{c.id === 'all' ? '@alle' : c.name}</div>
                {c.id === 'all' && <div className="tiny muted">Alle Mitglieder benachrichtigen</div>}
                {c.profile?.username && <div className="tiny muted">@{c.profile.username}</div>}
              </div>
            </button>
          ))}
        </div>
      )}
      {emoji && (
        <div style={{ position: 'absolute', bottom: '100%', left: 10, zIndex: 7 }}>
          <EmojiPicker
            onPick={(e) => {
              const el = ta.current;
              const caret = el?.selectionStart ?? text.length;
              const next = text.slice(0, caret) + e + text.slice(caret);
              setText(next);
              saveDraft(next);
              setTimeout(() => {
                el?.focus();
                el?.setSelectionRange(caret + e.length, caret + e.length);
              });
            }}
          />
        </div>
      )}
      <div className="composer">
        <div className="box">
          {(replyTo || editing) && (
            <div className="reply-bar">
              <div className="quote" style={{ cursor: 'default' }}>
                {editing ? <Pencil size={16} /> : <Reply size={16} />}
                <div style={{ minWidth: 0 }}>
                  <div className="q-name">{editing ? 'Nachricht bearbeiten' : replyTo!.senderId === me?.id ? 'Du' : senderName(replyTo!.senderId)}</div>
                  <div className="q-text">{previewText((editing ?? replyTo)!)}</div>
                </div>
              </div>
              <button
                className="icon-btn"
                onClick={() => {
                  if (editing) {
                    onClearEdit();
                    setText('');
                  } else onClearReply();
                }}
                aria-label="Abbrechen"
              >
                <X size={18} />
              </button>
            </div>
          )}
          {preview && !editing && (
            <div className="reply-bar">
              <div className={`link-card${preview.blocked ? ' blocked' : ''}`} style={{ flex: 1, display: 'flex', margin: 0 }}>
                {preview.image && <img src={preview.image} alt="" style={{ width: 64, height: 64, objectFit: 'cover' }} />}
                <div className="lc-body" style={{ minWidth: 0 }}>
                  <div className="lc-title ellipsis">{preview.blocked ? '⚠ Warnung' : preview.title}</div>
                  <div className="lc-desc">{preview.blocked ? preview.reason : preview.description}</div>
                </div>
              </div>
              <button className="icon-btn" onClick={() => (setDismissed(preview.url), setPreview(null))} aria-label="Vorschau entfernen">
                <X size={18} />
              </button>
            </div>
          )}
          <div className="box-row">
            <button className="icon-btn" onClick={() => setEmoji(!emoji)} aria-label="Emoji">
              <Smile size={22} />
            </button>
            <textarea
              ref={ta}
              rows={1}
              value={text}
              placeholder={chat.type === 'self' ? 'Notiz schreiben' : 'Nachricht'}
              aria-label="Nachricht"
              onChange={(e) => {
                setText(e.target.value);
                saveDraft(e.target.value);
                detectMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
                detectSlash(e.target.value);
                if (e.target.value) typing();
              }}
              onFocus={() => setEmoji(false)}
              onPaste={(e) => {
                const fs = [...e.clipboardData.files];
                if (fs.length) {
                  e.preventDefault();
                  setFiles({ list: fs, doc: false });
                }
              }}
              onKeyDown={(e) => {
                if (quickCandidates.length) {
                  if (e.key === 'ArrowDown') return (e.preventDefault(), setSlashIdx((i) => (i + 1) % quickCandidates.length));
                  if (e.key === 'ArrowUp') return (e.preventDefault(), setSlashIdx((i) => (i - 1 + quickCandidates.length) % quickCandidates.length));
                  if (e.key === 'Enter' || e.key === 'Tab') return (e.preventDefault(), insertQuick(quickCandidates[slashIdx]));
                  if (e.key === 'Escape') return setSlashQ(null);
                }
                if (mentionCandidates.length) {
                  if (e.key === 'ArrowDown') return (e.preventDefault(), setMentionIdx((i) => (i + 1) % mentionCandidates.length));
                  if (e.key === 'ArrowUp') return (e.preventDefault(), setMentionIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length));
                  if (e.key === 'Enter' || e.key === 'Tab') return (e.preventDefault(), insertMention(mentionCandidates[mentionIdx]));
                  if (e.key === 'Escape') return setMentionQ(null);
                }
                if (e.key === 'Enter' && !e.shiftKey && enterToSend && !coarse && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
                if (e.key === 'Escape') {
                  if (editing) onClearEdit();
                  else if (replyTo) onClearReply();
                }
              }}
            />
            {hasText && aiInChatsAllowed({ config, me }) && (
              <button className="icon-btn" title="Schreibhilfe (KI)" onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAiMenu({ x: r.left, y: r.bottom + 6, flip: r.top });
              }}>
                <Sparkles size={20} />
              </button>
            )}
            {!editing && (
              <button className="icon-btn" onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setAttach({ x: r.left, y: r.bottom + 6, flip: r.top });
                }} aria-label="Anhängen">
                <Paperclip size={21} />
              </button>
            )}
            {!hasText && !editing && (
              <button className="icon-btn" onClick={() => setModal('camera')} aria-label="Kamera">
                <Camera size={21} />
              </button>
            )}
          </div>
        </div>
        {hasText || editing ? (
          <button
            className="send"
            aria-label="Senden"
            title={canPlan ? 'Senden – gedrückt halten für Effekte und „Später senden“' : undefined}
            onPointerDown={() => {
              held.current = false;
              if (!canPlan) return;
              holdTimer.current = setTimeout(() => {
                held.current = true;
                navigator.vibrate?.(15);
                setOptions('all');
              }, 420);
            }}
            onPointerUp={() => clearTimeout(holdTimer.current)}
            onPointerLeave={() => clearTimeout(holdTimer.current)}
            onPointerCancel={() => clearTimeout(holdTimer.current)}
            onContextMenu={(e) => {
              if (!canPlan) return;
              e.preventDefault();
              clearTimeout(holdTimer.current);
              held.current = true;
              setOptions('all');
            }}
            onClick={() => {
              // the release after holding is not a tap
              if (held.current) return void (held.current = false);
              void send();
            }}
          >
            <Send size={20} />
          </button>
        ) : (
          <button
            className="send"
            aria-label="Sprachnachricht aufnehmen (gedrückt halten oder tippen)"
            onPointerDown={(e) => {
              e.preventDefault();
              pressStart.current = Date.now();
              setRecording({ release: 0 });
              const up = () => {
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                const quick = Date.now() - pressStart.current < 400;
                setRecording((r) => (r ? (quick ? { release: Date.now(), lock: true } : { release: Date.now() }) : r));
              };
              window.addEventListener('pointerup', up);
              window.addEventListener('pointercancel', up);
            }}
          >
            <Mic size={22} />
          </button>
        )}
      </div>
      {options && (
        <SendOptions
          start={options === 'later' ? 'later' : undefined}
          noLater={chat.type === 'self'}
          onClose={() => setOptions(null)}
          onEffect={(effect) => void send({ effect })}
          onLater={async (at) => {
            await send({ at });
            setOptions(null);
          }}
        />
      )}
      {attach && <Menu x={attach.x} y={attach.y} flip={attach.flip} items={attachItems} onClose={() => setAttach(null)} />}
      {aiMenu && (
        <Menu
          x={aiMenu.x}
          y={aiMenu.y}
          flip={aiMenu.flip}
          onClose={() => setAiMenu(null)}
          header={<div className="tiny muted" style={{ padding: '4px 16px 8px' }}>Nur dein Entwurf wird nach Bestätigung an die KI gesendet.</div>}
          items={[
            { label: 'Verbessern', onClick: () => void runAi('improve') },
            { label: 'Rechtschreibung korrigieren', onClick: () => void runAi('correct') },
            { label: 'Kürzen', onClick: () => void runAi('shorten') },
            { label: 'Formeller', onClick: () => void runAi('formal') },
            { label: 'Lockerer', onClick: () => void runAi('casual') },
            { label: 'Ins Englische übersetzen', onClick: () => void runAi('translate', 'Englisch') },
            { label: 'Ins Deutsche übersetzen', onClick: () => void runAi('translate', 'Deutsch') },
          ]}
        />
      )}
      <input
        ref={photoInput}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={(e) => {
          const fs = [...(e.target.files ?? [])];
          if (fs.length) setFiles({ list: fs, doc: false });
          e.target.value = '';
        }}
      />
      <input
        ref={docInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const fs = [...(e.target.files ?? [])];
          if (fs.length) setFiles({ list: fs, doc: true });
          e.target.value = '';
        }}
      />
      {files && (
        <MediaSendModal
          chatId={chatId}
          files={files.list}
          forceDocument={files.doc}
          replyTo={replyTo ? replyRef(replyTo) : undefined}
          onClose={() => setFiles(null)}
          onSent={() => {
            onClearReply();
            onSent();
          }}
        />
      )}
      {modal === 'camera' && (
        <CameraModal
          onClose={() => setModal(null)}
          onCapture={(f) => {
            setModal(null);
            setFiles({ list: [f], doc: false });
          }}
        />
      )}
      {modal === 'videonote' && <VideoNoteModal chatId={chatId} replyTo={replyTo ? replyRef(replyTo) : undefined} onClose={() => (setModal(null), onClearReply(), onSent())} />}
      {modal === 'contact' && <ContactPickModal onClose={() => setModal(null)} onPick={(c) => void sendStructured({ type: 'contact', contact: c })} />}
      {modal === 'location' && <LocationModal chatId={chatId} onClose={() => (setModal(null), onSent())} />}
      {modal === 'poll' && <PollModal onClose={() => setModal(null)} onSend={(p) => void sendStructured({ type: 'poll', poll: p })} />}
      {modal === 'event' && <EventModal chatId={chatId} onClose={() => setModal(null)} onSend={(ev) => void sendStructured({ type: 'event', event: ev })} />}
      {modal === 'gif' && <GifModal onClose={() => setModal(null)} onPick={(g) => void sendStructured({ type: 'gif', gif: g })} />}
      {modal === 'sticker' && <StickerModal chatId={chatId} onClose={() => (setModal(null), onSent())} />}
    </>
  );
}

