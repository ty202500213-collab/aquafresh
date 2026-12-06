// Messenger-style chat for an order: customer <-> branch staff / delivery crew.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, type ApiError, type ChatMessage, type ChatThread } from "../lib/api";
import { ROLE_LABELS, fmtPhone, smsLink, telLink } from "../lib/format";
import { Icon } from "./Icon";
import { Alert, Avatar, Modal, Spinner } from "./kit";

const POLL_MS = 4000;

const dayLabel = (s: string) => {
  const d = new Date(s.replace(" ", "T"));
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric" });
};
const clock = (s: string) => new Date(s.replace(" ", "T")).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });

export function ChatPanel({
  orderId,
  quickReplies = [],
  smsFallback,
  height = 420,
  onRead,
}: {
  orderId: number;
  quickReplies?: string[];
  /** Phone + text for the "send as SMS instead" link (crew only). */
  smsFallback?: { phone: string | null; text: string };
  height?: number | string;
  onRead?: () => void;
}) {
  const [thread, setThread] = useState<Omit<ChatThread, "messages"> | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const lastId = useRef(0);
  const stick = useRef(true);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;

  const load = useCallback(async () => {
    try {
      const r = await api.messages(orderId, lastId.current);
      const { messages: fresh, ...rest } = r;
      setThread(rest);
      if (fresh.length) {
        lastId.current = fresh[fresh.length - 1].id;
        setMessages((m) => [...m, ...fresh.filter((f) => !m.some((x) => x.id === f.id))]);
        if (fresh.some((f) => !f.mine)) onReadRef.current?.();
      }
      setError("");
    } catch (e) {
      setError((e as ApiError).message);
    }
  }, [orderId]);

  useEffect(() => {
    lastId.current = 0;
    setMessages([]);
    setThread(null);
    void load();
    const id = window.setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  // Keep the view pinned to the newest message unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = async (body: string) => {
    const b = body.trim();
    if (!b || sending) return;
    setSending(true);
    try {
      const r = await api.sendMessage(orderId, b);
      stick.current = true;
      lastId.current = Math.max(lastId.current, r.message.id);
      setMessages((m) => [...m, r.message]);
      setText("");
      setError("");
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setSending(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };

  if (!thread && !error) return <Spinner />;

  return (
    <div className="chat" style={{ height }}>
      {thread?.peer && (
        <div className="chat-peer">
          <Avatar name={thread.peer.name} size={38} />
          <div>
            <strong>{thread.peer.name}</strong>
            <small>Order {thread.order.order_no}{thread.peer.phone ? ` · ${fmtPhone(thread.peer.phone)}` : ""}</small>
          </div>
          {thread.peer.phone && (
            <a className="icon-btn sm" href={telLink(thread.peer.phone)} aria-label="Call"><Icon name="phone" size={16} /></a>
          )}
        </div>
      )}

      <div
        className="chat-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {!messages.length && (
          <div className="chat-empty">
            <Icon name="message" size={26} />
            <p>No messages yet. Say hi 👋</p>
          </div>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || dayLabel(prev.created_at) !== dayLabel(m.created_at);
          const grouped = prev && !newDay && prev.mine === m.mine && prev.sender_name === m.sender_name;
          return (
            <div key={m.id}>
              {newDay && <div className="chat-day">{dayLabel(m.created_at)}</div>}
              <div className={`chat-row ${m.mine ? "mine" : "theirs"} ${grouped ? "grouped" : ""}`}>
                <div className="chat-bubble">
                  {!m.mine && !grouped && (
                    <span className="chat-sender">
                      {m.sender_name}
                      <em> · {m.sender_role === "customer" ? "Customer" : ROLE_LABELS[m.sender_role]}</em>
                    </span>
                  )}
                  <p>{m.body}</p>
                  <time>{clock(m.created_at)}</time>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {error && <Alert>{error}</Alert>}

      {thread?.can_send === false ? (
        <p className="muted small chat-disabled">This order has no customer account, so chat isn't available. Call instead.</p>
      ) : (
        <>
          {!!quickReplies.length && (
            <div className="chat-quick">
              {quickReplies.map((q) => (
                <button key={q} type="button" disabled={sending} onClick={() => void send(q)}>{q}</button>
              ))}
            </div>
          )}
          <form className="chat-compose" onSubmit={submit}>
            <textarea
              value={text}
              rows={1}
              maxLength={1000}
              placeholder="Type a message…"
              aria-label="Message"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) {
                  e.preventDefault();
                  void send(text);
                }
              }}
            />
            <button type="submit" className="chat-send" disabled={!text.trim() || sending} aria-label="Send">
              {sending ? <span className="spinner sm" /> : <Icon name="navigation" size={20} />}
            </button>
          </form>
          {smsFallback?.phone && (
            <a className="chat-sms link small" href={smsLink(smsFallback.phone, smsFallback.text)}>
              Customer not using the app? Send as SMS instead
            </a>
          )}
        </>
      )}
    </div>
  );
}

/** Chat in a modal (full-screen sheet on phones). */
export function ChatModal({
  open,
  onClose,
  orderId,
  title,
  quickReplies,
  smsFallback,
  onRead,
}: {
  open: boolean;
  onClose: () => void;
  orderId: number;
  title: string;
  quickReplies?: string[];
  smsFallback?: { phone: string | null; text: string };
  onRead?: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} kicker="MESSAGES" size="md">
      <ChatPanel orderId={orderId} quickReplies={quickReplies} smsFallback={smsFallback} onRead={onRead} height="min(62dvh, 560px)" />
    </Modal>
  );
}

export const CREW_QUICK_REPLIES = [
  "On my way! 🚚",
  "Arriving in about 10 minutes.",
  "I'm outside your gate.",
  "Please prepare your empty gallons.",
  "Thank you! 💧",
];

export const CUSTOMER_QUICK_REPLIES = ["Okay, thank you!", "I'm home, see you.", "Please call me when you arrive.", "Can you come a bit later?"];
