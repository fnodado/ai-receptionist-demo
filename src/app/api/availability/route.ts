import { availabilityRateLimiter, errorResponse, rateLimited } from "@/lib/chat-http";
import { computeDayAvailability, manilaInstantMs, parseDateOnly } from "@/lib/calendar";
import { listBusy } from "@/lib/calendar-api";

export const maxDuration = 15;

/**
 * GET /api/availability?date=YYYY-MM-DD (clinic date, Asia/Manila). Slot grid with taken slots marked
 * unavailable. Never returns event titles or any other calendar detail.
 */
export async function GET(request: Request): Promise<Response> {
  const limited = rateLimited(request, availabilityRateLimiter);
  if (limited) return limited;

  const date = new URL(request.url).searchParams.get("date") ?? "";
  const day = parseDateOnly(date);
  if (!day) return errorResponse(400, "invalid_request", "Please send a valid date as YYYY-MM-DD.");

  const now = new Date();
  // Closed days (Sunday, past, too far) never need a calendar lookup.
  const closed = computeDayAvailability(date, null, now);
  if (!closed || closed.closed) return json(closed);

  const from = manilaInstantMs(day.y, day.mo, day.d);
  const busy = await listBusy(from, from + 24 * 3600_000);
  return json(computeDayAvailability(date, busy, now));
}

const json = (body: unknown) => Response.json(body, { headers: { "Cache-Control": "no-store" } });
