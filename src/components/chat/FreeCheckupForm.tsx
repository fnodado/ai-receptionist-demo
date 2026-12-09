"use client";

import { useId, useState } from "react";

export type FreeCheckupInput = {
  fullName: string;
  mobile: string;
  email: string;
  preferredDatetime: string;
  note: string;
  privacyConsent: boolean;
  marketingOptIn: boolean;
};

export const EMPTY_FREE_CHECKUP: FreeCheckupInput = {
  fullName: "",
  mobile: "",
  email: "",
  preferredDatetime: "",
  note: "",
  privacyConsent: false,
  marketingOptIn: false,
};

// Keep the wording in sync with CONSENT_TEXT / MARKETING_TEXT in src/lib/free-checkup.ts.
const CONSENT_LABEL =
  "I agree that Bayside Dental Studio may use my name, mobile number and email to confirm my free check-up and contact me about my visit.";
const MARKETING_LABEL = "Send me occasional clinic news and offers by SMS or email. I can opt out anytime.";

type Props = {
  initial: FreeCheckupInput;
  error: string | null;
  disabled: boolean;
  onSubmit: (values: FreeCheckupInput) => void;
};

const inputClass =
  "mt-1 w-full rounded-md border border-slate-400 px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700";

export function FreeCheckupForm({ initial, error, disabled, onSubmit }: Props) {
  const [v, setV] = useState<FreeCheckupInput>(initial);
  const id = useId();
  const set = <K extends keyof FreeCheckupInput>(k: K, value: FreeCheckupInput[K]) => setV((cur) => ({ ...cur, [k]: value }));

  return (
    <form
      aria-labelledby={`${id}-title`}
      className="mt-2 space-y-3 rounded-xl border border-teal-200 bg-white p-3 text-sm text-slate-900 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled) onSubmit(v);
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
      <div>
        <label htmlFor={`${id}-when`} className="font-medium">Preferred day and time</label>
        <input id={`${id}-when`} required minLength={2} maxLength={100} value={v.preferredDatetime}
          onChange={(e) => set("preferredDatetime", e.target.value)} className={inputClass} placeholder="e.g. Saturday morning" />
      </div>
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
