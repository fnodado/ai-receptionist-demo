import { errorResponse, fixedReply, rateLimited, streamChat } from "@/lib/chat-http";
import { CLOSING_LINES, closingLanguage, closingLineInHistory, endedRegistry } from "@/lib/end-chat";
import { getClientIp, validateChatRequest } from "@/lib/limits";
import { smallTalkReply } from "@/lib/small-talk";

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
  const messages = validation.messages;

  // A closed chat stays closed without calling Claude: per IP for 30 minutes, and whenever the history
  // already holds a closing line (a modified client can't keep the conversation going).
  const ip = getClientIp(request.headers);
  const endedLanguage = endedRegistry.check(ip);
  if (endedLanguage) {
    console.info("[chat] blocked ended_ip");
    return fixedReply(CLOSING_LINES[endedLanguage], true);
  }
  const historyLanguage = closingLineInHistory(messages);
  if (historyLanguage) {
    console.info("[chat] blocked ended_history");
    return fixedReply(CLOSING_LINES[historyLanguage], true);
  }

  // A thanks-only message (when no question is pending) gets a fixed friendly reply.
  const thanks = smallTalkReply(messages);
  if (thanks) {
    console.info(`[chat] small_talk lang=${thanks.language}`);
    return fixedReply(thanks.reply, false);
  }

  return streamChat(messages, {
    onResult: (result) => {
      // Off-topic only ends this chat; abuse/spam also block new chats from this visitor for a while,
      // so a wrong off-topic call never locks a real patient out.
      if (!result.ended || result.endReason === "off_topic") return;
      endedRegistry.mark(ip, closingLanguage(result.reply) ?? "en");
    },
  });
}
