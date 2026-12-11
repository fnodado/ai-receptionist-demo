// Booking request tool definition + server-side validation.
// No "server-only" here: Vitest imports this module. SDK is imported as a type only.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

import { DENTIST_NAMES } from "@/lib/schedule";

/** Must match the service names in src/data/clinic.md. */
export const SERVICES = [
  "Consultation / check-up",
  "Periapical X-ray",
  "Panoramic X-ray",
  "Cephalometric X-ray",
  "CBCT 3D X-ray",
  "Cleaning",
  "Deep cleaning",
  "Kids check-up and cleaning",
  "Fluoride varnish",
  "Pit and fissure sealant",
  "Ceramic filling (inlay/onlay)",
  "Simple extraction",
  "Surgical extraction",
  "Wisdom tooth removal",
  "Root canal treatment",
  "Dental implant",
  "Metal braces",
  "Self-ligating braces",
  "Invisalign",
  "Braces adjustment",
  "Bracket repair",
  "Retainers",
  "Teeth whitening (in-office)",
  "Dental crown",
  "Dentures",
  "TMJ consultation",
  "TMJ splint therapy",
  "Other / not sure",
] as const;

export type Service = (typeof SERVICES)[number];

const LIMITS = {
  nameMin: 2,
  nameMax: 80,
  emailMax: 254,
  datetimeMax: 80,
  notesMax: 300,
} as const;

// Strict tool use: every property required, additionalProperties false, optional fields nullable.
// minLength/maxLength are not supported by strict schemas, so limits live in the descriptions
// and are enforced by bookingSchema below.
export const requestBookingTool: Anthropic.Tool = {
  name: "request_booking",
  description:
    "Send a booking REQUEST to Sample Dental Clinic staff. This does not confirm an appointment; " +
    "the clinic confirms later by phone, SMS or email. Call only after you have collected the visitor's " +
    "name, at least one contact (phone or email), the service and a preferred date/time, read the details " +
    "back, and the visitor said yes to sending them to the clinic.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: `Visitor's full name as they gave it (${LIMITS.nameMin}-${LIMITS.nameMax} characters).`,
      },
      phone: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description:
          "Mobile or landline number as given, e.g. 0917 123 4567 or +63 917 123 4567. null if the visitor gave only an email.",
      },
      email: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description: "Email address as given. null if the visitor gave only a phone number.",
      },
      service: {
        type: "string",
        enum: [...SERVICES],
        description: "The service from the clinic list. Use 'Other / not sure' if unclear.",
      },
      preferred_datetime: {
        type: "string",
        description: `Preferred date/time in the visitor's own words, e.g. "next Tuesday morning" (max ${LIMITS.datetimeMax} characters).`,
      },
      start_local: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description:
          'The requested start as "YYYY-MM-DDTHH:MM" in clinic local time (Asia/Manila), worked out from the visitor\'s words and the current clinic time note. null if the visitor did not give a specific day AND time (e.g. "next week", "morning").',
      },
      notes: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description: `Optional short note for staff, e.g. HMO name or "first visit" (max ${LIMITS.notesMax} characters). No detailed health history. null if none.`,
      },
      dentist: {
        anyOf: [{ type: "string", enum: [...DENTIST_NAMES] }, { type: "null" }],
        description: "The dentist for this visit, taken from check_availability. null only if no specific time was chosen.",
      },
      checkup_first: {
        type: "boolean",
        description: "true when a 500 PHP check-up is booked right before the procedure (first-time patients, non-exempt services). The time slot then covers both.",
      },
    },
    required: ["name", "phone", "email", "service", "preferred_datetime", "start_local", "notes", "dentist", "checkup_first"],
    additionalProperties: false,
  },
};

/** Empty or whitespace-only strings count as "not given". */
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

// Loose PH-friendly phone check: optional leading +, digits/spaces/dashes/dots/parentheses, 7-15 digits.
const PHONE_CHARS = /^\+?[\d\s().-]+$/;

const phoneSchema = z
  .string()
  .trim()
  .max(25, "phone number is too long")
  .regex(PHONE_CHARS, "phone number may only contain digits, spaces, dashes, parentheses and a leading +")
  .refine((v) => {
    const digits = v.replace(/\D/g, "").length;
    return digits >= 7 && digits <= 15;
  }, "phone number should have 7 to 15 digits");

export const bookingSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(LIMITS.nameMin, `name must be at least ${LIMITS.nameMin} characters`)
      .max(LIMITS.nameMax, `name must be at most ${LIMITS.nameMax} characters`),
    phone: z.preprocess(blankToNull, phoneSchema.nullable()),
    email: z.preprocess(
      blankToNull,
      z.string().trim().max(LIMITS.emailMax, "email is too long").pipe(z.email("email address looks invalid")).nullable(),
    ),
    // The strict tool schema already limits the model to SERVICES; the server accepts any short
    // string so BookingRequest stays a plain shape for the sink and the n8n payload.
    service: z.string().trim().min(2, "service is missing").max(60, "service must be at most 60 characters"),
    preferred_datetime: z
      .string()
      .trim()
      .min(2, "preferred date/time is missing")
      .max(LIMITS.datetimeMax, `preferred date/time must be at most ${LIMITS.datetimeMax} characters`),
    // Machine-readable start for the calendar hold; the visitor's words stay in preferred_datetime.
    start_local: z.preprocess(
      blankToNull,
      z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'start_local must look like "YYYY-MM-DDTHH:MM"')
        .nullable(),
    ),
    notes: z.preprocess(
      blankToNull,
      z.string().trim().max(LIMITS.notesMax, `notes must be at most ${LIMITS.notesMax} characters`).nullable(),
    ),
    dentist: z
      .preprocess(blankToNull, z.string().trim().max(40, "dentist must be at most 40 characters").nullable())
      .optional(),
    checkup_first: z.boolean().optional(),
  })
  .strict()
  .refine((b) => b.phone !== null || b.email !== null, {
    message: "at least one contact is needed: a phone number or an email",
    path: ["phone"],
  });

export type BookingRequest = z.infer<typeof bookingSchema>;

export type ParseBookingResult =
  | { ok: true; booking: BookingRequest }
  | { ok: false; errors: string[] };

/** Validate untrusted tool input. Error strings are safe to send back to the model (no input values echoed). */
export function parseBooking(input: unknown): ParseBookingResult {
  const result = bookingSchema.safeParse(input);
  if (result.success) return { ok: true, booking: result.data };
  const errors = result.error.issues.map((issue) => {
    const field = issue.path.length > 0 ? issue.path.join(".") : "input";
    return `${field}: ${issue.message}`;
  });
  return { ok: false, errors };
}
