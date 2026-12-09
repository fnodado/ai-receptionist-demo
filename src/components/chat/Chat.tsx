"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { sendChat, type Booking, type ChatRole } from "./api";
import { EMPTY_FREE_CHECKUP, FreeCheckupForm, toPayload, type FreeCheckupInput } from "./FreeCheckupForm";
import { FormattedText } from "./FormattedText";

const MAX_CHARS = 500;
const WARN_AT = 450;

const GREETING =
  "Hello! New patients get a **free first check-up** at Bayside Dental Studio. I can book it for you, or answer questions about services, prices and opening hours.\nMaayong adlaw! **Libre ang unang check-up** para sa bag-ong pasyente. Pwede ko ikaw i-book, o pangutan-a ko bahin sa serbisyo, presyo, ug oras.";

// Real-life messages (not FAQ prompts), so visitors see the receptionist actually understand them.
const CHIPS: { label: string; message: string }[] = [
  { label: "Free check-up?", message: "Is the first check-up really free? What's the catch?" },
  { label: "Sensitive tooth", message: "Ngol-ol akong ngipon inig inom og bugnaw. Unsa man ni?" },
  { label: "Kids + me on Saturday", message: "Can I bring my 2 kids and me on Saturday after lunch?" },
  { label: "After work?", message: "Pwede ba after work, mga 6:30?" },
  { label: "Scared of dentists", message: "Honestly I'm scared of dentists 😅" },
];

type Msg = { id: number; role: ChatRole; content: string; booking?: Booking | null; form?: "free_checkup" | null };

// Shown as the visitor's message when they submit the free check-up form (contact details stay out of the chat).
const FORM_SENT = "I've sent my details for the free check-up.";
type Notice = { message: string; action: "retry" | "new-chat" | null };

// Greeting is local only: it is rendered but never sent to the API.
const greetingMsg: Msg = { id: 0, role: "assistant", content: GREETING };

const RETRYABLE = new Set(["upstream_error", "rate_limited", "bad_response"]);

export function Chat() {
  const [messages, setMessages] = useState<Msg[]>([greetingMsg]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  // Reply text as it streams in; null when no reply is in progress.
  const [streaming, setStreaming] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [locked, setLocked] = useState(false);
  // The receptionist closed the chat: input and chips stay disabled until "New chat".
  const [ended, setEnded] = useState(false);
  // Free check-up form: which assistant message shows it, the values typed so far, and a server error.
  const [openFormId, setOpenFormId] = useState<number | null>(null);
  const [formDraft, setFormDraft] = useState<FreeCheckupInput>(EMPTY_FREE_CHECKUP);
  const [formError, setFormError] = useState<string | null>(null);
  const formMsgIdRef = useRef<number | null>(null);
  const pendingFormRef = useRef<FreeCheckupInput | null>(null);
  const nextId = useRef(1);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const counterId = useId();

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, loading, notice, streaming]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(async (history: Msg[], form?: FreeCheckupInput | null) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setStreaming(null);
    setNotice(null);
    try {
      const apiMessages = history
        .filter((m) => m.id !== 0)
        .map((m) => ({ role: m.role, content: m.content }));
      const result = await sendChat(
        apiMessages,
        ctrl.signal,
        (text) => {
          if (abortRef.current === ctrl) setStreaming(text);
        },
        form ? { endpoint: "/api/free-checkup", body: { form: toPayload(form) } } : undefined,
      );
      if (abortRef.current !== ctrl) return;
      setStreaming(null);
      if (result.ok) {
        const id = nextId.current++;
        setMessages((prev) => [
          ...prev,
          { id, role: "assistant", content: result.reply, booking: result.booking, form: result.form },
        ]);
        if (form) {
          pendingFormRef.current = null;
          setFormDraft(EMPTY_FREE_CHECKUP);
        }
        if (result.ended) {
          setLocked(true);
          setEnded(true);
          setOpenFormId(null);
        } else if (result.form) {
          setOpenFormId(id);
          setFormError(null);
        }
      } else if (result.kind === "network") {
        setNotice({ message: result.message, action: "retry" });
      } else if (result.code === "turn_limit") {
        setLocked(true);
        setNotice({ message: result.message, action: "new-chat" });
      } else if (RETRYABLE.has(result.code)) {
        setNotice({ message: result.message, action: "retry" });
      } else if (form) {
        // Form rejected (e.g. invalid mobile): drop the "sent" message and reopen the form with the error.
        pendingFormRef.current = null;
        setMessages(history.slice(0, -1));
        setOpenFormId(formMsgIdRef.current);
        setFormError(result.message);
        // Slot taken: keep the other fields and the day, clear the slot; the reopened form reloads that day's times.
        if (result.code === "slot_taken") setFormDraft((d) => ({ ...d, slot: "" }));
      } else {
        // Rejected message: drop it from history and give the text back to the visitor.
        const last = history[history.length - 1];
        setMessages(history.slice(0, -1));
        setInput((cur) => cur || last.content);
        setNotice({ message: result.message, action: null });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setStreaming(null);
      setNotice({ message: "Something went wrong. Please try again.", action: "retry" });
    } finally {
      if (abortRef.current === ctrl) {
        setLoading(false);
        inputRef.current?.focus();
      }
    }
  }, []);

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || text.length > MAX_CHARS || loading || locked || notice?.action === "retry") return;
      const next = [...messages, { id: nextId.current++, role: "user" as const, content: text }];
      setMessages(next);
      setInput("");
      inputRef.current?.focus();
      void run(next);
    },
    [loading, locked, messages, notice, run],
  );

  const submitForm = (values: FreeCheckupInput) => {
    if (loading || locked) return;
    formMsgIdRef.current = openFormId;
    pendingFormRef.current = values;
    setFormDraft(values);
    setOpenFormId(null);
    setFormError(null);
    const next = [...messages, { id: nextId.current++, role: "user" as const, content: FORM_SENT }];
    setMessages(next);
    void run(next, values);
  };

  const reset = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    nextId.current = 1;
    setMessages([greetingMsg]);
    setInput("");
    setNotice(null);
    setLocked(false);
    setEnded(false);
    setLoading(false);
    setStreaming(null);
    setOpenFormId(null);
    setFormDraft(EMPTY_FREE_CHECKUP);
    setFormError(null);
    pendingFormRef.current = null;
    inputRef.current?.focus();
  };

  const length = input.length;
  const counterClass =
    length >= MAX_CHARS ? "text-red-700 font-medium" : length >= WARN_AT ? "text-amber-800 font-medium" : "text-slate-600";
  const canSend = !loading && !locked && input.trim().length > 0 && notice?.action !== "retry";

  return (
    <section
      aria-label="Chat with the AI receptionist"
      className="flex h-[calc(100dvh-9rem)] min-h-[30rem] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:h-[40rem]"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2">
        <span className="text-sm font-medium text-slate-800">Reception chat</span>
        <button
          type="button"
          onClick={reset}
          className="rounded-md px-2 py-1 text-sm font-medium text-teal-800 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          New chat
        </button>
      </div>

      <div
        ref={listRef}
        role="log"
        aria-live="polite"
        aria-busy={loading}
        aria-label="Conversation"
        className="flex-1 space-y-3 overflow-y-auto bg-slate-50 px-3 py-4 sm:px-4"
      >
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div className="max-w-[85%]">
              <div
                className={
                  m.role === "user"
                    ? "whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-teal-700 px-3 py-2 text-sm text-white"
                    : "break-words rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                }
              >
                <span className="sr-only">{m.role === "user" ? "You: " : "Receptionist: "}</span>
                {m.role === "user" ? m.content : <FormattedText text={m.content} />}
              </div>
              {m.id === openFormId && (
                <FreeCheckupForm initial={formDraft} error={formError} disabled={loading || locked} onSubmit={submitForm} />
              )}
              {m.booking && (
                <div className="mt-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">
                  <p className="font-medium">Request received · Ref {m.booking.reference}</p>
                  <p className="text-xs text-teal-800">The clinic will contact you to confirm.</p>
                </div>
              )}
            </div>
          </div>
        ))}

        {loading && streaming && (
          <div className="flex justify-start">
            <div className="max-w-[85%] break-words rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900">
              <span className="sr-only">Receptionist: </span>
              <FormattedText text={streaming} />
              <span aria-hidden="true" className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 bg-teal-600 motion-safe:animate-pulse" />
            </div>
          </div>
        )}

        {loading && !streaming && (
          <div className="flex justify-start">
            <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-3">
              <span className="sr-only">Receptionist is typing</span>
              {[0, 150, 300].map((d) => (
                <span
                  key={d}
                  aria-hidden="true"
                  style={{ animationDelay: `${d}ms` }}
                  className="h-2 w-2 rounded-full bg-teal-600 motion-safe:animate-bounce"
                />
              ))}
            </div>
          </div>
        )}

        {ended && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
            <span className="flex-1">This chat has ended.</span>
            <button
              type="button"
              onClick={reset}
              className="rounded-md bg-teal-700 px-3 py-1 text-xs font-medium text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              New chat
            </button>
          </div>
        )}

        {notice && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
          >
            <span className="flex-1">{notice.message}</span>
            {notice.action === "retry" && (
              <button
                type="button"
                onClick={() => void run(messages, pendingFormRef.current)}
                className="rounded-md bg-amber-900 px-3 py-1 text-xs font-medium text-white hover:bg-amber-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900"
              >
                Retry
              </button>
            )}
            {notice.action === "new-chat" && (
              <button
                type="button"
                onClick={reset}
                className="rounded-md bg-teal-700 px-3 py-1 text-xs font-medium text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                New chat
              </button>
            )}
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 bg-white p-3">
        <div className="mb-2 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Quick replies">
          {CHIPS.map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={loading || locked || notice?.action === "retry"}
              onClick={() => send(c.message)}
              className="shrink-0 rounded-full border border-teal-300 bg-white px-3 py-1 text-sm text-teal-900 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {c.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            Your message
          </label>
          <div className="flex items-end gap-2">
            <textarea
              id={inputId}
              ref={inputRef}
              rows={2}
              value={input}
              maxLength={MAX_CHARS}
              disabled={locked}
              aria-describedby={counterId}
              placeholder={ended ? "This chat has ended" : "Type your message…"}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (canSend) send(input);
                }
              }}
              className="min-h-[3rem] flex-1 resize-none rounded-lg border border-slate-400 px-3 py-2 text-base text-slate-900 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700 disabled:bg-slate-100"
            />
            <button
              type="submit"
              disabled={!canSend}
              className="h-12 rounded-lg bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              Send
            </button>
          </div>
          <div className="mt-1 flex items-start justify-between gap-2 text-xs">
            <p className="text-slate-600">Please don&apos;t share medical details here. The clinic will ask what it needs.</p>
            <span id={counterId} className={`shrink-0 tabular-nums ${counterClass}`}>
              {length}/{MAX_CHARS}
              <span className="sr-only"> characters</span>
            </span>
          </div>
        </form>
      </div>
    </section>
  );
}
