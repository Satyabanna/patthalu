import { PlayerId } from '@engine/core/RulesInterface';
import { AnimatePresence, motion } from 'framer-motion';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { ChatMessage, ROOM_LIMITS } from '../game/protocol';

const QUICK = ['👍', '😂', '😮', '🔥', '😡', 'GG', 'Nice!', 'Hurry up!'];

/**
 * Room chat: a round button with an unread count that opens a panel on the right. Messages
 * that arrive while it is closed pop up briefly beside the button.
 */
export function ChatDock({ messages, me, onSend, style }: { messages: ChatMessage[]; me: PlayerId; onSend: (text: string) => void; style?: React.CSSProperties }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [seen, setSeen] = useState(() => messages.at(-1)?.id ?? 0);
  const [peek, setPeek] = useState<ChatMessage | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const latest = messages.at(-1);
  const unread = open ? 0 : messages.filter((m) => m.id > seen && m.from !== me).length;

  useEffect(() => {
    if (open && latest) setSeen(latest.id);
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [open, latest]);

  // A short preview of someone else's new message while the panel is closed.
  useEffect(() => {
    if (open || !latest || latest.from === me || latest.id <= seen) return;
    setPeek(latest);
    const timer = setTimeout(() => setPeek(null), 3500);
    return () => clearTimeout(timer);
  }, [latest]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (value: string) => {
    const clean = value.trim();
    if (clean) onSend(clean);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(text);
    setText('');
  };

  return (
    <div className="chat" style={style}>
      <button type="button" className="round-btn chat__toggle" data-open={open} onClick={() => setOpen((o) => !o)} aria-label={open ? 'Close chat' : `Open chat${unread ? `, ${unread} new` : ''}`}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 6.5a1.5 1.5 0 1 0 0 .01Zm5 0a1.5 1.5 0 1 0 0 .01Zm5 0a1.5 1.5 0 1 0 0 .01Z" />
        </svg>
        {unread > 0 && <span className="chat__badge">{unread > 9 ? '9+' : unread}</span>}
      </button>

      <AnimatePresence>
        {peek && !open && (
          <motion.button
            type="button"
            key={peek.id}
            className="chat__peek"
            onClick={() => setOpen(true)}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
          >
            {peek.from ? <b style={{ color: `hsl(${peek.hue} 80% 70%)` }}>{peek.name}</b> : null} {peek.text}
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {open && (
          <motion.section className="chat__panel" aria-label="Chat" initial={{ opacity: 0, y: -12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: 0.97 }}>
            <header>
              <h3>Table chat</h3>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close chat">
                ×
              </button>
            </header>
            <div className="chat__list" ref={list} aria-live="polite">
              {messages.length === 0 && <p className="chat__empty">Say hi to the table 👋</p>}
              {messages.map((m) =>
                m.from === null ? (
                  <p key={m.id} className="chat__notice">
                    {m.text}
                  </p>
                ) : (
                  <div key={m.id} className="chat__msg" data-mine={m.from === me}>
                    {m.from !== me && <b style={{ color: `hsl(${m.hue} 80% 70%)` }}>{m.name}</b>}
                    <span>{m.text}</span>
                  </div>
                ),
              )}
            </div>
            <div className="chat__quick">
              {QUICK.map((q) => (
                <button key={q} type="button" onClick={() => send(q)}>
                  {q}
                </button>
              ))}
            </div>
            <form className="chat__form" onSubmit={submit}>
              <input value={text} maxLength={ROOM_LIMITS.chatLength} placeholder="Message" aria-label="Message" autoFocus onChange={(e) => setText(e.target.value)} />
              <button type="submit" disabled={!text.trim()}>
                Send
              </button>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
