import "server-only";

import { ChatError, runChat, type ChatResult, type StreamEvent } from "@/lib/claude";
import { getClientIp, type ChatMessage } from "@/lib/limits";
import { availabilityRateLimiter, rateLimiter } from "@/lib/rate-limit";

export type ErrorCode =
  | "invalid_request"
  | "message_too_long"
  | "turn_limit"
  | "rate_limited"
  | "slot_taken"
  | "not_configured"
  | "offline"
  | "upstream_error";

export function errorResponse(status: number, code: ErrorCode, message: string, headers?: Record<string, string>): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

/** Per-IP rate limit; returns a 429 response when over the limit, else null. */
export { availabilityRateLimiter };

export function rateLimited(request: Request, limiter = rateLimiter): Response | null {
  const limit = limiter.check(getClientIp(request.headers));
  if (limit.allowed) return null;
  return errorResponse(
    429,
    "rate_limited",
    limit.scope === "day"
      ? "You've reached today's message limit. Please come back tomorrow."
      : "You're sending messages too quickly. Please wait a moment and try again.",
    { "Retry-After": String(Math.max(1, Math.ceil(limit.retryAfterSeconds))) },
  );
}

/** A reply decided on the server without calling Claude (closed chat, thanks). Same JSON shape as a no-text turn. */
export function fixedReply(reply: string, ended: boolean): Response {
  const result: ChatResult = { reply, booking: null, form: null, ended };
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}

type StreamOptions = { notes?: string[]; onResult?: (result: ChatResult) => void };

/** Run a chat turn and stream it as SSE (see docs/design.md). `onResult` runs once the turn finished. */
export async function streamChat(messages: ChatMessage[], opts: StreamOptions = {}): Promise<Response> {
  // Stream the reply as Server-Sent Events. Wait for the first token first, so an error before any
  // text (offline, upstream failure) still returns a normal JSON error with the right status code.
  const encoder = new TextEncoder();
  const sse = (data: object) => encoder.encode(`data: ${JSON.stringify(data)}\n\n`);
  const buffered: Uint8Array[] = [];
  let sink: ReadableStreamDefaultController<Uint8Array> | null = null;
  let signalFirst: () => void = () => {};
  const firstEvent = new Promise<void>((resolve) => (signalFirst = resolve));

  const run = runChat(messages, {
    notes: opts.notes,
    onEvent: (e: StreamEvent) => {
      const chunk = sse(e);
      if (sink) sink.enqueue(chunk);
      else buffered.push(chunk);
      signalFirst();
    },
  }).then((result) => {
    opts.onResult?.(result);
    return result;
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
