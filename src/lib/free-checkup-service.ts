import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

import { makeReference } from "@/lib/booking-sink";
import { buildRow, findMatch, firstName, type FreeCheckupForm } from "@/lib/free-checkup";
import { getLeadStore } from "@/lib/lead-store";

export const showFreeCheckupFormTool: Anthropic.Tool = {
  name: "show_free_checkup_form",
  description:
    "Show the free first check-up sign-up form under your reply (full name, mobile, email, preferred date/time, " +
    "privacy consent). Use it whenever a visitor wants to claim or book the free first check-up. Do not collect " +
    "their details in chat for the free check-up; the form does that.",
  strict: true,
  input_schema: { type: "object", properties: {}, additionalProperties: false, required: [] },
};

export type FreeCheckupOutcome =
  | { status: "created"; reference: string }
  | { status: "already_claimed" }
  | { status: "unavailable" };

export async function submitFreeCheckup(form: FreeCheckupForm, now = new Date()): Promise<FreeCheckupOutcome> {
  const store = getLeadStore();
  try {
    const match = findMatch(await store.rows(), form);
    if (match.blocked) {
      console.info(JSON.stringify({ evt: "free_checkup_already_claimed", mode: store.mode }));
      return { status: "already_claimed" };
    }
    const reference = makeReference();
    await store.append(buildRow(form, reference, match.sameName, now));
    console.info(JSON.stringify({ evt: "free_checkup_saved", mode: store.mode, reference, same_name: match.sameName }));
    return { status: "created", reference };
  } catch (err) {
    console.error(JSON.stringify({ evt: "free_checkup_store_error", mode: store.mode, error: err instanceof Error ? err.message : typeof err }));
    return { status: "unavailable" };
  }
}

/** Per-turn system note telling the receptionist what happened. Only the first name and the preferred time, no contact details. */
export function outcomeNote(outcome: FreeCheckupOutcome, form: FreeCheckupForm): string {
  const who = `The visitor (first name: ${firstName(form.fullName)}) just submitted the free first check-up form, preferred time: "${form.preferredDatetime}". Reply in the language the visitor used in their own earlier messages (the "I've sent my details" line is automatic, so ignore its language).`;
  switch (outcome.status) {
    case "created":
      return `${who} It was saved. Reference: ${outcome.reference}. Thank them by first name, say the request was received and the clinic will call or text to confirm the exact time, and give the reference. Never say it is booked or confirmed. If the preferred time is outside clinic hours, mention the clinic will suggest the nearest time.`;
    case "already_claimed":
      return `${who} It was NOT saved: the clinic's records show a free first check-up was already claimed with these details (same mobile number or email). Be candid and kind, like a friendly front-desk person: say plainly that the free check-up is one per person and these details have already used it, so it can't be claimed again. Do not say which detail matched and do not reveal any dates or other records. Then offer a regular check-up (500 PHP) and offer to send a normal booking request, and say that if they think this is a mistake they can call the clinic at 0917-000-0000.`;
    case "unavailable":
      return `${who} It could NOT be saved because of a technical problem. Apologise briefly, ask them to try sending the form again in a moment, or to call the clinic at 0917-000-0000.`;
  }
}
