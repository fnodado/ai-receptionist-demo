// Pure module (no server-only): validation, normalising, dedupe and row building. Importable from Vitest.
import { z } from "zod";

import { formatSlotReadable } from "@/lib/calendar";

export const CONSENT_VERSION = "v1";
export const CONSENT_TEXT =
  "I agree that Bayside Dental Studio may use my name, mobile number and email to confirm my free check-up and contact me about my visit.";
export const MARKETING_TEXT = "Send me occasional clinic news and offers by SMS or email. I can opt out anytime.";

/** Column order of the first tab of the Google Sheet. Keep in sync with its header row. */
export const SHEET_HEADERS = [
  "Received (Manila)",
  "Reference",
  "Full name",
  "Mobile",
  "Email",
  "Preferred date/time",
  "Note",
  "Privacy consent",
  "Marketing opt-in",
  "Same name as earlier row",
  "Source",
  "Status",
] as const;
const COL = { name: 2, mobile: 3, email: 4, received: 0 } as const;

/** PH mobile: 09XXXXXXXXX, 639XXXXXXXXX or +639XXXXXXXXX (spaces, dashes allowed). Returns 09XXXXXXXXX or null. */
export function normalizeMobile(raw: string): string | null {
  const digits = raw.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  if (/^09\d{9}$/.test(digits)) return digits;
  if (/^639\d{9}$/.test(digits)) return `0${digits.slice(2)}`;
  if (/^9\d{9}$/.test(digits)) return `0${digits}`;
  return null;
}

export const normalizeEmail = (raw: string) => raw.trim().toLowerCase();
export const normalizeName = (raw: string) => raw.trim().replace(/\s+/g, " ").toLowerCase();

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const freeCheckupSchema = z.object({
  fullName: text(2, 80).refine((s) => /\p{L}/u.test(s), "Please enter your full name."),
  mobile: z.string().max(20).transform((s, ctx) => {
    const m = normalizeMobile(s);
    if (!m) ctx.addIssue({ code: "custom", message: "Please enter a valid PH mobile number, like 0917 123 4567." });
    return m ?? "";
  }),
  email: z.string().trim().max(120).pipe(z.email("Please enter a valid email address.")).transform(normalizeEmail),
  /** Manila local "YYYY-MM-DDTHH:MM". Hours, lunch, lead time and calendar are checked in the service. */
  slot: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Please pick a day and an open time slot."),
  note: z.string().trim().max(200).optional().default(""),
  privacyConsent: z.literal(true, { error: "Please tick the privacy consent box so the clinic can contact you." }),
  marketingOptIn: z.boolean().optional().default(false),
});

export type FreeCheckupForm = z.output<typeof freeCheckupSchema>;

export function parseFreeCheckup(input: unknown): { ok: true; form: FreeCheckupForm } | { ok: false; errors: string[] } {
  const r = freeCheckupSchema.safeParse(input);
  if (r.success) return { ok: true, form: r.data };
  return { ok: false, errors: [...new Set(r.error.issues.map((i) => i.message))] };
}

export type MatchResult = { blocked: boolean; sameName: boolean };

/**
 * Business rule (agreed with the clinic): a free check-up was already claimed if an earlier row has the
 * same mobile OR the same email. A same-name-only match does not block (names are shared), but is flagged
 * for staff in the "Same name as earlier row" column.
 */
export function findMatch(rows: string[][], form: FreeCheckupForm): MatchResult {
  const name = normalizeName(form.fullName);
  let sameName = false;
  for (const row of rows) {
    const mobile = normalizeMobile(row[COL.mobile] ?? "");
    const email = normalizeEmail(row[COL.email] ?? "");
    if ((mobile && mobile === form.mobile) || (email && email === form.email)) return { blocked: true, sameName: false };
    if (normalizeName(row[COL.name] ?? "") === name) sameName = true;
  }
  return { blocked: false, sameName };
}

export function manilaTimestamp(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(now)
    .replace(",", "");
}

export function buildRow(form: FreeCheckupForm, reference: string, sameName: boolean, now: Date): string[] {
  const at = manilaTimestamp(now);
  return [
    at,
    reference,
    form.fullName,
    form.mobile,
    form.email,
    formatSlotReadable(form.slot),
    form.note,
    `Yes (${CONSENT_VERSION}, ${at})`,
    form.marketingOptIn ? "Yes" : "No",
    sameName ? "Yes - check" : "",
    "Chat (QR)",
    "New",
  ];
}

/** First name only, for the receptionist's reply. */
export const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? "";
