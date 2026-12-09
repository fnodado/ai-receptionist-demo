import { ChatError, runChat, type ChatResult, type StreamEvent } from "@/lib/claude";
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

  // Stream the reply as Server-Sent Events. Wait for the first token first, so an error before any
  // text (offline, upstream failure) still returns a normal JSON error with the right status code.
  const encoder = new TextEncoder();
  const sse = (data: object) => encoder.encode(`data: ${JSON.stringify(data)}\n\n`);
  const buffered: Uint8Array[] = [];
  let sink: ReadableStreamDefaultController<Uint8Array> | null = null;
  let signalFirst: () => void = () => {};
  const firstEvent = new Promise<void>((resolve) => (signalFirst = resolve));

  const run = runChat(validation.messages, {
    onEvent: (e: StreamEvent) => {
      const chunk = sse(e);
      if (sink) sink.enqueue(chunk);
      else buffered.push(chunk);
      signalFirst();
    },
  });

  type Outcome = { kind: "streaming" } | { kind: "done"; result: ChatResult } | { kind: "error"; err: unknown };
  const outcome: Outcome = await Promise.race([
    firstEvent.then((): Outcome => ({ kind: "streaming" })),
    run.then(
      (result): Outcome => ({ kind: "done", result }),
      (err): Outcome => ({ kind: "error", err }),
    ),
  ]);

  if (outcome.kind === "error") return chatErrorResponse(outcome.err);
  if (outcome.kind === "done") return Response.json(outcome.result, { headers: { "Cache-Control": "no-store" } });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      sink = controller;
      for (const chunk of buffered) controller.enqueue(chunk);
      run.then(
        (result) => {
          controller.enqueue(sse({ type: "done", ...result }));
          controller.close();
        },
        (err) => {
          const e = toPublicError(err);
          controller.enqueue(sse({ type: "error", code: e.code, message: e.message }));
          controller.close();
        },
      );
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

function toPublicError(err: unknown): { status: number; code: ErrorCode; message: string } {
  if (err instanceof ChatError) return { status: err.status, code: err.code, message: err.message };
  // Unexpected (e.g. clinic data missing from the bundle). Log the type only, never content.
  console.error(JSON.stringify({ evt: "chat_route_error", error: err instanceof Error ? err.name : typeof err }));
  return { status: 502, code: "upstream_error", message: "Sorry, something went wrong. Please try again." };
}

function chatErrorResponse(err: unknown): Response {
  const e = toPublicError(err);
  return errorResponse(e.status, e.code, e.message);
}
