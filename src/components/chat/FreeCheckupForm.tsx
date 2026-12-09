"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  closedMessage,
  dateBounds,
  fetchAvailability,
  formatSlotDate,
  formatSlotTime,
  localClosedReason,
  NO_SLOTS_MESSAGE,
  slotTime,
  slotValue,
  type Availability,
} from "./slots";

export type FreeCheckupInput = {
  fullName: string;
  mobile: string;
  email: string;
  /** "YYYY-MM-DDTHH:MM" (Manila local); empty until a time is picked. */
  slot: string;
  /** UI only: the day shown in the date picker. Not sent to the server (see toPayload). */
  slotDate: string;
  note: string;
  privacyConsent: boolean;
  marketingOptIn: boolean;
};

export const EMPTY_FREE_CHECKUP: FreeCheckupInput = {
  fullName: "",
  mobile: "",
  email: "",
  slot: "",
  slotDate: "",
  note: "",
  privacyConsent: false,
  marketingOptIn: false,
};

// Keep the wording in sync with CONSENT_TEXT / MARKETING_TEXT in src/lib/free-checkup.ts.
const CONSENT_LABEL =
  "I agree that Bayside Dental Studio may use my name, mobile number and email to confirm my free check-up and contact me about my visit.";
const MARKETING_LABEL = "Send me occasional clinic news and offers by SMS or email. I can opt out anytime.";

/** Body for POST /api/free-checkup: drops UI-only fields. */
export function toPayload(values: FreeCheckupInput): Omit<FreeCheckupInput, "slotDate"> {
  const payload: Partial<FreeCheckupInput> = { ...values };
  delete payload.slotDate;
  return payload as Omit<FreeCheckupInput, "slotDate">;
}

type Props = {
  initial: FreeCheckupInput;
  error: string | null;
  disabled: boolean;
  onSubmit: (values: FreeCheckupInput) => void;
};

const inputClass =
  "mt-1 w-full rounded-md border border-slate-400 px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700";

type Loaded = { date: string; attempt: number; data: Availability };

function SlotPicker({
  date,
  slot,
  error,
  onDate,
  onSlot,
}: {
  date: string;
  slot: string;
  error: string | null;
  onDate: (d: string) => void;
  onSlot: (time: string) => void;
}) {
  const id = useId();
  const bounds = useMemo(() => dateBounds(), []);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const localReason = date ? localClosedReason(date, bounds) : null;
  const shouldFetch = date !== "" && localReason === null;
  const ready = loaded?.date === date && loaded.attempt === attempt;
  const data = ready ? loaded.data : null;

  useEffect(() => {
    if (!shouldFetch) return;
    const ctrl = new AbortController();
    fetchAvailability(date, ctrl.signal).then(
      (result) => {
        if (!ctrl.signal.aborted) setLoaded({ date, attempt, data: result });
      },
      () => {
        /* aborted: a newer date or unmount superseded this request */
      },
    );
    return () => ctrl.abort();
  }, [date, attempt, shouldFetch]);

  const closed = localReason ?? (data?.kind === "closed" ? data.reason : null);
  const message = "text-sm text-slate-700";

  return (
    <fieldset className="min-w-0">
      <legend className="font-medium">Pick a time</legend>
      <label htmlFor={`${id}-date`} className="mt-1 block text-slate-700">
        Day
      </label>
      <input
        id={`${id}-date`}
        type="date"
        min={bounds.min}
        max={bounds.max}
        value={date}
        onChange={(e) => onDate(e.target.value)}
        aria-describedby={error ? `${id}-err` : undefined}
        className={inputClass}
      />

      <div className="mt-2" aria-live="polite">
        {date === "" && <p className={message}>Choose a day to see open times.</p>}
        {closed && <p className={message}>{closedMessage(closed)}</p>}
        {shouldFetch && !data && (
          <div>
            <p className={message}>Checking open times…</p>
            <div aria-hidden="true" className="mt-2 grid grid-cols-3 gap-2 min-[400px]:grid-cols-4">
              {Array.from({ length: 8 }, (_, i) => (
                <span key={i} className="h-10 rounded-md bg-slate-200 motion-safe:animate-pulse" />
              ))}
            </div>
          </div>
        )}
        {data?.kind === "error" && (
          <p className="text-sm text-red-800">
            Couldn&apos;t load times.{" "}
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="font-medium underline focus-visible:outline-2 focus-visible:outline-teal-700"
            >
              Try again
            </button>
          </p>
        )}
        {data?.kind === "open" && !data.slots.some((s) => s.available) && <p className={message}>{NO_SLOTS_MESSAGE}</p>}
      </div>

      {data?.kind === "open" && data.slots.some((s) => s.available) && (
        <div className="mt-2 grid grid-cols-3 gap-2 min-[400px]:grid-cols-4">
          {data.slots.map((s) => {
            const selected = slot === slotValue(date, s.time);
            return (
              <button
                key={s.time}
                type="button"
                disabled={!s.available}
                aria-disabled={!s.available}
                aria-pressed={selected}
                onClick={() => s.available && onSlot(s.time)}
                className={
                  "h-10 rounded-md border px-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700 " +
                  (!s.available
                    ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500 line-through"
                    : selected
                      ? "border-teal-800 bg-teal-700 font-medium text-white"
                      : "border-teal-300 bg-white text-teal-900 hover:bg-teal-50")
                }
              >
                {formatSlotTime(s.time)}
                {!s.available && <span className="sr-only"> (taken)</span>}
              </button>
            );
          })}
        </div>
      )}

      {slot && slotTime(slot) && (
        <p className="mt-2 text-sm text-teal-900">
          Selected: {formatSlotDate(date)} at {formatSlotTime(slotTime(slot))}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-2 rounded-md bg-red-50 px-2 py-1 text-red-800">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function FreeCheckupForm({ initial, error, disabled, onSubmit }: Props) {
  const [v, setV] = useState<FreeCheckupInput>(initial);
  const id = useId();
  const [slotError, setSlotError] = useState<string | null>(null);
  const set = <K extends keyof FreeCheckupInput>(k: K, value: FreeCheckupInput[K]) => setV((cur) => ({ ...cur, [k]: value }));

  return (
    <form
      aria-labelledby={`${id}-title`}
      className="mt-2 space-y-3 rounded-xl border border-teal-200 bg-white p-3 text-sm text-slate-900 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (disabled) return;
        if (!v.slot) {
          setSlotError("Please pick a day and a time.");
          return;
        }
        onSubmit(v);
      }}
    >
      <p id={`${id}-title`} className="font-semibold text-teal-900">
        Free first check-up
      </p>

      <div>
        <label htmlFor={`${id}-name`} className="font-medium">Full name</label>
        <input id={`${id}-name`} required minLength={2} maxLength={80} autoComplete="name" value={v.fullName}
          onChange={(e) => set("fullName", e.target.value)} className={inputClass} placeholder="Maria Santos" />
      </div>
      <div>
        <label htmlFor={`${id}-mobile`} className="font-medium">Mobile number</label>
        <input id={`${id}-mobile`} required type="tel" inputMode="tel" autoComplete="tel" maxLength={20} value={v.mobile}
          pattern="^\s*(\+?63|0)?\s*9[\d\s\-]{9,13}$" title="PH mobile number, like 0917 123 4567"
          onChange={(e) => set("mobile", e.target.value)} className={inputClass} placeholder="0917 123 4567" />
      </div>
      <div>
        <label htmlFor={`${id}-email`} className="font-medium">Email</label>
        <input id={`${id}-email`} required type="email" autoComplete="email" maxLength={120} value={v.email}
          onChange={(e) => set("email", e.target.value)} className={inputClass} placeholder="maria@email.com" />
      </div>
      <SlotPicker
        date={v.slotDate}
        slot={v.slot}
        error={slotError}
        onDate={(d) => {
          setSlotError(null);
          setV((cur) => ({ ...cur, slotDate: d, slot: "" }));
        }}
        onSlot={(time) => {
          setSlotError(null);
          setV((cur) => ({ ...cur, slot: slotValue(cur.slotDate, time) }));
        }}
      />
      <div>
        <label htmlFor={`${id}-note`} className="font-medium">
          Note <span className="font-normal text-slate-600">(optional)</span>
        </label>
        <input id={`${id}-note`} maxLength={200} value={v.note} onChange={(e) => set("note", e.target.value)}
          className={inputClass} placeholder="e.g. HMO name" />
      </div>

      <label className="flex items-start gap-2">
        <input type="checkbox" required checked={v.privacyConsent} onChange={(e) => set("privacyConsent", e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-teal-700" />
        <span>
          {CONSENT_LABEL}{" "}
          <a href="/privacy" target="_blank" rel="noopener" className="font-medium text-teal-800 underline">
            Privacy notice
          </a>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={v.marketingOptIn} onChange={(e) => set("marketingOptIn", e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-teal-700" />
        <span>
          {MARKETING_LABEL} <span className="text-slate-600">(optional)</span>
        </span>
      </label>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-2 py-1 text-red-800">
          {error}
        </p>
      )}

      <button type="submit" disabled={disabled}
        className="h-11 w-full rounded-lg bg-teal-700 font-medium text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:bg-slate-400">
        Claim my free check-up
      </button>
    </form>
  );
}
