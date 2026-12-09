import { errorResponse, rateLimited, streamChat } from "@/lib/chat-http";
import { parseFreeCheckup } from "@/lib/free-checkup";
import { outcomeNote, submitFreeCheckup } from "@/lib/free-checkup-service";
import { validateChatRequest } from "@/lib/limits";

export const maxDuration = 60;

/**
 * Free first check-up form. Body: { messages, form }.
 * Validates the form, checks the sheet for an earlier claim (same mobile or email), saves the row, then
 * streams the receptionist's reply about the outcome (same SSE format as /api/chat).
 */
export async function POST(request: Request): Promise<Response> {
  const limited = rateLimited(request);
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "invalid_request", "Sorry, that request couldn't be read. Please try again.");
  }
  if (typeof body !== "object" || body === null) {
    return errorResponse(400, "invalid_request", "Sorry, that request looked invalid. Please try again.");
  }

  const parsed = parseFreeCheckup((body as { form?: unknown }).form);
  if (!parsed.ok) return errorResponse(400, "invalid_request", parsed.errors.join(" "));

  const validation = validateChatRequest({ messages: (body as { messages?: unknown }).messages });
  if (!validation.ok) return errorResponse(validation.status, validation.code, validation.message);

  const outcome = await submitFreeCheckup(parsed.form);
  if (outcome.status === "slot_taken") {
    return errorResponse(409, "slot_taken", "Sorry, that time was just taken. Please pick another time.");
  }
  const response = await streamChat(validation.messages, { notes: [outcomeNote(outcome, parsed.form)] });
  return response;
}
