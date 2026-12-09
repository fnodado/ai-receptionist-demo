import { ChatError, runChat } from "@/lib/claude";
import { getClientIp, validateChatRequest } from "@/lib/limits";
import { rateLimiter } from "@/lib/rate-limit";

// No `export const runtime = "nodejs"`: next.config has cacheComponents enabled, which rejects the
// `runtime` segment config. Route handlers run on Node.js by default (Edge is deprecated in Next 16).

type ErrorCode =
  | "invalid_request"
  | "message_too_long"
  | "turn_limit"
  | "rate_limited"
  | "not_configured"
  | "offline"
  | "upstream_error";

function errorResponse(status: number, code: ErrorCode, message: string, headers?: Record<string, string>): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

// Worst case: 3 model calls x 20 s timeout (+1 retry) is bounded by this cap on Vercel.
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  // Rate limit first, before parsing, so junk or oversized requests still count against the IP.
  const limit = rateLimiter.check(getClientIp(request.headers));
  if (!limit.allowed) {
    return errorResponse(
      429,
      "rate_limited",
      limit.scope === "day"
        ? "You've reached today's message limit for this demo. Please come back tomorrow."
        : "You're sending messages too quickly. Please wait a moment and try again.",
      { "Retry-After": String(Math.max(1, Math.ceil(limit.retryAfterSeconds))) },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "invalid_request", "Sorry, that request couldn't be read. Please try again.");
  }

  const validation = validateChatRequest(body);
  if (!validation.ok) {
    return errorResponse(validation.status, validation.code, validation.message);
  }

  try {
    const result = await runChat(validation.messages);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ChatError) {
      return errorResponse(err.status, err.code, err.message);
    }
    // Unexpected (e.g. clinic data missing from the bundle). Log the type only, never content.
    console.error(JSON.stringify({ evt: "chat_route_error", error: err instanceof Error ? err.name : typeof err }));
    return errorResponse(502, "upstream_error", "Sorry, something went wrong. Please try again.");
  }
}
