import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { checkAvailabilityTool, runCheckAvailability } from "@/lib/availability-tool";
import { parseBooking, requestBookingTool } from "@/lib/booking";
import { submitBooking } from "@/lib/booking-sink";
import { listBusy } from "@/lib/calendar-api";
import { CLOSING_LINES, endChatTool, parseEndChat, type EndReason } from "@/lib/end-chat";
import { showFreeCheckupFormTool } from "@/lib/free-checkup-service";
import type { ChatMessage } from "@/lib/limits";
import { clinicTimeNote } from "@/lib/clock";
import { buildSystemPrompt } from "@/lib/prompt";

const MODEL = "claude-opus-5-5";
const MAX_TOKENS = 2048;
// Availability lookups add a round trip, so a turn may need: check -> check another day -> book -> reply.
const MAX_ITERATIONS = 5;

export type ChatResult = {
  reply: string;
  booking: { reference: string; mode: "webhook" | "demo" } | null;
  /** Set when the receptionist asked the browser to show the free check-up form under this reply. */
  form: "free_checkup" | null;
  /** True when the receptionist closed the chat (end_chat). The reply is then a fixed closing line. */
  ended: boolean;
  /** Why the chat was ended (server-side use: only abuse/spam lock the visitor out of new chats). */
  endReason?: EndReason | "unknown";
};

export type ChatErrorCode = "not_configured" | "offline" | "upstream_error";

/** Shown when the API account can't serve requests (no key, out of credits, spend limit, revoked key). */
export const OFFLINE_MESSAGE = "The AI receptionist is offline right now. Please try again later.";

/** Error whose `message` is friendly and safe to show to the visitor. `reason` is for logs only. */
export class ChatError extends Error {
  readonly code: ChatErrorCode;
  readonly status: 502 | 503;
  readonly reason: string;

  constructor(code: ChatErrorCode, message: string, reason: string) {
    super(message);
    this.name = "ChatError";
    this.code = code;
    this.status = code === "upstream_error" ? 502 : 503;
    this.reason = reason;
  }
}

const REPLY = {
  refusal:
    "Sorry, I can't help with that here. I can answer questions about Sample Dental Clinic or help you send a booking request. For anything else, the clinic team can help at 0917 000 0000.",
  empty:
    "Sorry, I didn't catch that. Could you say it another way? I can help with clinic questions and booking requests.",
  formShown: "Just fill in the short form below to claim your free first check-up.",
  truncatedNote: "(Reply cut short. Ask me to continue if you need the rest.)",
  loopExhausted:
    "Sorry, I couldn't finish that just now. Please try again, or contact the clinic at 0917 000 0000 or hello@sampledental.example.",
} as const;

let client: Anthropic | null = null;

function getClient(): Anthropic {
  // Check before constructing the client so a missing key is a clean 503, never an SDK stack trace.
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new ChatError(
      "not_configured",
      OFFLINE_MESSAGE,
      "missing_api_key",
    );
  }
  client ??= new Anthropic({ maxRetries: 1, timeout: 20_000 });
  return client;
}

/** Streaming updates for the browser. `replace` resets the text shown so far (after a server-side fallback). */
export type StreamEvent = { type: "delta"; text: string } | { type: "replace"; text: string };

/** `notes`: extra per-turn system messages from the server (trusted), e.g. a form outcome. */
type RunOptions = { onEvent?: (e: StreamEvent) => void; now?: Date; notes?: string[] };

/** Run one visitor turn: streamed Claude call + manual tool loop (max 3 model calls). */
export async function runChat(history: ChatMessage[], opts: RunOptions = {}): Promise<ChatResult> {
  const anthropic = getClient();
  const emit = opts.onEvent ?? (() => {});
  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    { type: "text", text: buildSystemPrompt(), cache_control: { type: "ephemeral" } },
  ];
  // Browser history is text only; thinking from earlier requests is dropped (allowed). The clinic time
  // goes in a mid-conversation system message after the latest visitor message, so the cached system
  // prompt stays byte-identical.
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((m) => ({ role: m.role, content: m.content })),
    { role: "system", content: clinicTimeNote(opts.now) },
    ...(opts.notes ?? []).map((content) => ({ role: "system" as const, content })),
  ];

  let booking: ChatResult["booking"] = null;
  let form: ChatResult["form"] = null;
  // Visible text across all iterations of this turn, exactly as streamed to the browser.
  let shown = "";

  for (let iteration = 1; iteration <= MAX_ITERATIONS; iteration++) {
    const before = shown;
    let response: Anthropic.Beta.BetaMessage;
    try {
      const stream = anthropic.beta.messages.stream({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system,
        // This clinic has no free check-up offer, so the sign-up form tool is not offered.
        tools: [checkAvailabilityTool, requestBookingTool, endChatTool],
        messages,
      });
      for await (const event of stream) {
        if (event.type === "content_block_start") {
          if (event.content_block.type === "fallback") {
            // The first model declined mid-turn; drop its partial text and let the fallback model answer.
            shown = before;
            emit({ type: "replace", text: shown });
          } else if (event.content_block.type === "text" && shown.length > 0) {
            shown += "\n\n";
            emit({ type: "delta", text: "\n\n" });
          }
        } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          shown += event.delta.text;
          emit({ type: "delta", text: event.delta.text });
        }
      }
      response = await stream.finalMessage();
    } catch (err) {
      throw toChatError(err);
    }

    logResponse(response, iteration);
    // Authoritative text for this turn so far (streamed separators may differ slightly).
    const visible = joinText(before, textOf(response));

    switch (response.stop_reason) {
      case "tool_use": {
        // end_chat wins over any other tool in the same response: fixed closing line, no further model call.
        const end = response.content.find(
          (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use" && b.name === endChatTool.name,
        );
        if (end) {
          const { reason, language } = parseEndChat(end.input);
          console.info(`[chat] ended reason=${reason}`);
          const reply = CLOSING_LINES[language];
          if (shown) emit({ type: "replace", text: reply });
          return { reply, booking, form: null, ended: true, endReason: reason };
        }
        // Append the full content (thinking, fallback and tool_use blocks unchanged).
        messages.push({ role: "assistant", content: response.content });
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== "tool_use") continue;
          if (block.name === showFreeCheckupFormTool.name) {
            form = "free_checkup";
            results.push({
              type: "tool_result",
              tool_use_id: block.id,
              content: "The form is now shown under your reply. Finish with one short, friendly sentence asking them to fill it in. Do not ask for their details in chat.",
            });
            continue;
          }
          if (block.name === checkAvailabilityTool.name) {
            const r = await runCheckAvailability(block.input, listBusy, opts.now ?? new Date());
            console.info(JSON.stringify({ evt: "availability_checked", tool_use_id: block.id, error: r.isError }));
            results.push({ type: "tool_result", tool_use_id: block.id, content: r.text, ...(r.isError ? { is_error: true } : {}) });
            continue;
          }
          const outcome = await handleToolUse(block, booking);
          if (outcome.booking) booking = outcome.booking;
          results.push(outcome.result);
        }
        if (results.length === 0) return { reply: visible || REPLY.loopExhausted, booking, form, ended: false };
        // All tool results go back in one user message.
        messages.push({ role: "user", content: results });
        shown = visible;
        continue;
      }

      case "pause_turn":
        // Only server tools pause; we have none, but continue the turn if it happens.
        messages.push({ role: "assistant", content: response.content });
        shown = visible;
        continue;

      case "refusal":
        // With fallbacks: "default" this only happens when the fallback model declined too.
        return { reply: REPLY.refusal, booking, form: null, ended: false };

      case "max_tokens":
        return { reply: visible ? joinText(visible, REPLY.truncatedNote) : REPLY.loopExhausted, booking, form, ended: false };

      default:
        // end_turn, stop_sequence, model_context_window_exceeded, compaction, null
        return { reply: visible || (booking ? bookingFallback(booking) : form ? REPLY.formShown : REPLY.empty), booking, form, ended: false };
    }
  }

  console.warn(JSON.stringify({ evt: "chat_loop_exhausted", iterations: MAX_ITERATIONS, booking: booking !== null }));
  return { reply: shown || (booking ? bookingFallback(booking) : REPLY.loopExhausted), booking, form, ended: false };
}

function joinText(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  return `${a}\n\n${b}`;
}

async function handleToolUse(
  block: Anthropic.Beta.BetaToolUseBlock,
  existing: ChatResult["booking"],
): Promise<{ result: Anthropic.Beta.BetaToolResultBlockParam; booking: ChatResult["booking"] }> {
  const toolResult = (content: string, isError = false): Anthropic.Beta.BetaToolResultBlockParam => ({
    type: "tool_result",
    tool_use_id: block.id,
    content,
    ...(isError ? { is_error: true } : {}),
  });

  if (block.name !== requestBookingTool.name) {
    return { result: toolResult(`Unknown tool "${block.name}".`, true), booking: null };
  }

  if (existing) {
    return {
      result: toolResult(
        `A request was already sent in this turn (reference ${existing.reference}). Do not send it again.`,
        true,
      ),
      booking: null,
    };
  }

  const parsed = parseBooking(block.input);
  if (!parsed.ok) {
    console.info(JSON.stringify({ evt: "booking_invalid", tool_use_id: block.id, error_count: parsed.errors.length }));
    return {
      result: toolResult(
        `The booking request was NOT sent. Ask the visitor to fix these and try again: ${parsed.errors.join("; ")}`,
        true,
      ),
      booking: null,
    };
  }

  try {
    const sent = await submitBooking(parsed.booking);
    if (!sent.ok && sent.reason === "slot_taken") {
      console.info(JSON.stringify({ evt: "booking_slot_taken", tool_use_id: block.id }));
      return {
        result: toolResult(
          "That time is not available any more (already booked, or that dentist is not on duty then). Nothing was sent. Tell the visitor kindly (do not say by whom), call check_availability again, offer open times from the result, then call request_booking with the new time.",
          true,
        ),
        booking: null,
      };
    }
    if (!sent.ok) {
      console.warn(JSON.stringify({ evt: "booking_submit_failed", tool_use_id: block.id, mode: sent.mode }));
      return {
        result: toolResult(
          "The booking request could not be sent right now. Apologise and give the clinic's phone number and email.",
          true,
        ),
        booking: null,
      };
    }
    console.info(JSON.stringify({ evt: "booking_submitted", tool_use_id: block.id, mode: sent.mode, reference: sent.reference }));
    return {
      result: toolResult(
        `Request received (not yet confirmed). Reference: ${sent.reference}. The clinic will confirm the time by phone, SMS or email.` +
          (sent.calendar === "created"
            ? " A tentative hold was placed for staff; still tell the visitor the clinic will confirm, never that the slot is reserved."
            : ""),
      ),
      booking: { reference: sent.reference, mode: sent.mode },
    };
  } catch (err) {
    console.error(JSON.stringify({ evt: "booking_submit_error", tool_use_id: block.id, error: errorName(err) }));
    return {
      result: toolResult(
        "The booking request could not be sent right now. Apologise and give the clinic's phone number and email.",
        true,
      ),
      booking: null,
    };
  }
}

/** Text blocks after the last fallback block (text before it came from a model that declined). */
function textOf(response: Anthropic.Beta.BetaMessage): string {
  const lastFallback = response.content.map((b) => b.type).lastIndexOf("fallback");
  return response.content
    .slice(lastFallback + 1)
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function bookingFallback(b: NonNullable<ChatResult["booking"]>): string {
  return `Your request was received. Reference: ${b.reference}. The clinic will confirm the time by phone, SMS or email.`;
}

/** Ids, stop reason, usage and fallback flag only. Never message text or PII. */
function logResponse(response: Anthropic.Beta.BetaMessage, iteration: number): void {
  const u = response.usage;
  const fallbackServed = u.iterations?.some((it) => it.type === "fallback_message") ?? false;
  console.info(
    JSON.stringify({
      evt: "claude_response",
      id: response.id,
      iteration,
      model: response.model,
      stop_reason: response.stop_reason,
      refusal_category: response.stop_reason === "refusal" ? (response.stop_details?.category ?? null) : undefined,
      fallback_served: fallbackServed,
      usage: {
        input_tokens: u.input_tokens,
        output_tokens: u.output_tokens,
        cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
        cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
      },
    }),
  );
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

/**
 * True when the API refused because the account has no credit or hit its spend limit.
 * The API reports this as error type `billing_error` (402, or 400 on some accounts) or,
 * historically, a 400 whose message mentions the credit balance.
 */
function isBillingError(err: unknown): boolean {
  if (err instanceof Anthropic.PaymentRequiredError) return true;
  if (!(err instanceof Anthropic.BadRequestError)) return false;
  const body = err.error as { error?: { type?: unknown; message?: unknown } } | undefined;
  const type = body?.error?.type;
  const message = typeof body?.error?.message === "string" ? body.error.message.toLowerCase() : "";
  return type === "billing_error" || message.includes("credit balance") || message.includes("spend limit");
}

/** Map typed SDK errors (most specific first) to a ChatError with a friendly message. */
function toChatError(err: unknown): ChatError {
  const log = (reason: string) => {
    const status = err instanceof Anthropic.APIError ? (err.status ?? null) : null;
    const requestId = err instanceof Anthropic.APIError ? (err.requestID ?? null) : null;
    console.error(JSON.stringify({ evt: "claude_error", reason, status, request_id: requestId, error: errorName(err) }));
  };
  const upstream = (reason: string, message: string) => {
    log(reason);
    return new ChatError("upstream_error", message, reason);
  };

  const offline = (reason: string) => {
    log(reason);
    return new ChatError("offline", OFFLINE_MESSAGE, reason);
  };

  if (err instanceof ChatError) return err;
  // Account-level problems: out of credits / spend limit reached, or the key was revoked.
  if (isBillingError(err)) return offline("billing");
  if (err instanceof Anthropic.AuthenticationError) return offline("auth");
  if (err instanceof Anthropic.PermissionDeniedError) return offline("permission_denied");
  if (err instanceof Anthropic.RateLimitError)
    return upstream("rate_limited", "The assistant is busy right now. Please try again in a minute.");
  if (err instanceof Anthropic.BadRequestError)
    return upstream(
      "bad_request",
      "Sorry, something went wrong with that message. Please try again, or start a new chat.",
    );
  if (err instanceof Anthropic.InternalServerError)
    return upstream("server_error", "The AI service is busy right now. Please try again shortly.");
  if (err instanceof Anthropic.APIConnectionTimeoutError)
    return upstream("timeout", "The assistant took too long to reply. Please try again.");
  if (err instanceof Anthropic.APIConnectionError)
    return upstream("connection", "Couldn't reach the AI service. Please check your connection and try again.");
  if (err instanceof Anthropic.APIError)
    return upstream("api_error", "Sorry, something went wrong. Please try again.");
  return upstream("unknown", "Sorry, something went wrong. Please try again.");
}
