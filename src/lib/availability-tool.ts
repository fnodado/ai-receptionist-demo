// check_availability tool: the receptionist looks up real open times per dentist before offering any.
// No "server-only": Vitest imports the parser. The calendar lookup is passed in by the caller.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

import { SERVICES, type Service } from "@/lib/booking";
import { manilaInstantMs, parseDateOnly } from "@/lib/calendar";
import { availabilityText, checkAvailability, DENTIST_NAMES, type CalendarEvent } from "@/lib/schedule";

export const checkAvailabilityTool: Anthropic.Beta.BetaTool = {
  name: "check_availability",
  description:
    "Look up the clinic's open appointment start times for one day and one service, per dentist on duty. " +
    "Call it before suggesting or agreeing to any specific time, for walk-in questions (today), and for urgent same-day cases. " +
    "Returns open start times; never offer a time that is not in the result.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      date: { type: "string", description: "Day to check, YYYY-MM-DD, in clinic time." },
      service: { type: "string", enum: [...SERVICES], description: "Service from the clinic list." },
      dentist: {
        anyOf: [{ type: "string", enum: [...DENTIST_NAMES] }, { type: "null" }],
        description: "A specific dentist (regular patient's attending dentist, or one the visitor asked for). null to see every dentist who does the service.",
      },
      checkup_first: {
        type: "boolean",
        description: "true when a 30-minute check-up must come right before the procedure (first-time patient, non-exempt service).",
      },
    },
    required: ["date", "service", "dentist", "checkup_first"],
    additionalProperties: false,
  },
};

const inputSchema = z
  .object({
    date: z.string(),
    service: z.enum(SERVICES),
    dentist: z.string().nullable(),
    checkup_first: z.boolean(),
  })
  .strict();

export type AvailabilityQuery = { date: string; service: Service; dentist: string | null; checkupFirst: boolean };

export function parseAvailabilityInput(input: unknown): AvailabilityQuery | null {
  const r = inputSchema.safeParse(input);
  if (!r.success) return null;
  return { date: r.data.date, service: r.data.service, dentist: r.data.dentist, checkupFirst: r.data.checkup_first };
}

/** Whole clinic day [00:00, 24:00) in Manila, for the calendar lookup. */
export function dayRangeMs(date: string): { fromMs: number; untilMs: number } | null {
  const p = parseDateOnly(date);
  if (!p) return null;
  const fromMs = manilaInstantMs(p.y, p.mo, p.d);
  return { fromMs, untilMs: fromMs + 86_400_000 };
}

/** Run the tool. `listBusy` returns null when the calendar is off or unreadable (then only clinic appointments count). */
export async function runCheckAvailability(
  input: unknown,
  listBusy: (fromMs: number, untilMs: number) => Promise<CalendarEvent[] | null>,
  now: Date,
): Promise<{ text: string; isError: boolean }> {
  const q = parseAvailabilityInput(input);
  if (!q) return { text: "Invalid check_availability input. Use date YYYY-MM-DD and a service from the list.", isError: true };
  const range = dayRangeMs(q.date);
  const events = range ? ((await listBusy(range.fromMs, range.untilMs)) ?? []) : [];
  return { text: availabilityText(checkAvailability(q, events, now), q.service), isError: false };
}
