import { errorResponse, rateLimited, streamChat } from "@/lib/chat-http";
import { validateChatRequest } from "@/lib/limits";

// No `export const runtime = "nodejs"`: next.config has cacheComponents enabled, which rejects the
// `runtime` segment config. Route handlers run on Node.js by default (Edge is deprecated in Next 16).

// Worst case: 3 model calls x 20 s timeout (+1 retry) is bounded by this cap on Vercel.
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  // Rate limit first, before parsing, so junk or oversized requests still count against the IP.
  const limited = rateLimited(request);
  if (limited) return limited;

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

  return streamChat(validation.messages);
}
