// End-chat tool, fixed closing lines and the per-IP "ended" registry.
// Pure module (no server-only): importable from Vitest. SDK is imported as a type only.
import type Anthropic from "@anthropic-ai/sdk";

export const END_REASONS = ["off_topic", "abuse", "spam"] as const;
export type EndReason = (typeof END_REASONS)[number];

export const CHAT_LANGUAGES = ["en", "ceb", "tl"] as const;
export type ChatLanguage = (typeof CHAT_LANGUAGES)[number];

/** Fixed closing line per language. The model writes nothing when it ends a chat. */
export const CLOSING_LINES: Record<ChatLanguage, string> = {
  en: "I can only help with Bayside Dental Studio questions, so I'll stop here. If you'd like to visit or ask about our services, just start a new chat or call 0917-000-0000.",
  ceb: "Mga pangutana bahin sa Bayside Dental Studio ra akong matubag, mao nga hunongon na nako ni dinhi. Kung gusto ka mobisita o mangutana bahin sa among serbisyo, sugod lang og bag-ong chat o tawag sa 0917-000-0000.",
  tl: "Mga tanong lang tungkol sa Bayside Dental Studio ang kaya kong sagutin, kaya dito ko na ito tatapusin. Kung gusto mong bumisita o magtanong tungkol sa aming mga serbisyo, magsimula lang ng bagong chat o tumawag sa 0917-000-0000.",
};

export const endChatTool: Anthropic.Tool = {
  name: "end_chat",
  description:
    "End this chat with a fixed, polite closing line (you write nothing else). Call ONLY when the visitor was already " +
    "redirected to clinic topics at least twice in this chat and still keeps going off-topic, trolling or spamming, or " +
    "after one warning for abusive, sexual or harassing messages. Never for a single odd question, a nervous or confused " +
    "patient, a different language, or anything about health, prices, bookings, the free check-up or whether you are a bot.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      reason: {
        type: "string",
        enum: [...END_REASONS],
        description: "off_topic (keeps going off-topic or trolling), abuse (abusive, sexual or harassing), spam (junk or floods).",
      },
      language: {
        type: "string",
        enum: [...CHAT_LANGUAGES],
        description: "The visitor's language: en (English or unsure), ceb (Bisaya/Cebuano, Bislish), tl (Tagalog, Taglish).",
      },
    },
    additionalProperties: false,
    required: ["reason", "language"],
  },
};

/** Lenient parse of the (strict) tool input; unknown values fall back so the chat still ends cleanly. */
export function parseEndChat(input: unknown): { reason: EndReason | "unknown"; language: ChatLanguage } {
  const rec = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const reason = END_REASONS.find((r) => r === rec.reason) ?? "unknown";
  const language = CHAT_LANGUAGES.find((l) => l === rec.language) ?? "en";
  return { reason, language };
}

/** Language when the text is exactly one of the closing lines, else null. */
export function closingLanguage(text: string): ChatLanguage | null {
  const t = text.trim();
  return CHAT_LANGUAGES.find((l) => CLOSING_LINES[l] === t) ?? null;
}

/** Language of a closing line found in the history (assistant messages only), or null when there is none. */
export function closingLineInHistory(messages: { role: string; content: string }[]): ChatLanguage | null {
  for (const m of messages) {
    const lang = m.role === "assistant" ? closingLanguage(m.content) : null;
    if (lang) return lang;
  }
  return null;
}

export const ENDED_TTL_MS = 30 * 60_000;

/** Best-effort, per serverless instance. Bounded like the rate limiter: expired first, then oldest. */
export function createEndedRegistry(opts: { ttlMs?: number; maxKeys?: number; now?: () => number } = {}) {
  const ttl = opts.ttlMs ?? ENDED_TTL_MS;
  const maxKeys = opts.maxKeys ?? 10_000;
  const now = opts.now ?? Date.now;
  const ended = new Map<string, { until: number; language: ChatLanguage }>();

  return {
    mark(key: string, language: ChatLanguage): void {
      const t = now();
      ended.delete(key); // re-insert so the newest mark is evicted last
      if (ended.size >= maxKeys) {
        for (const [k, v] of ended) if (v.until <= t) ended.delete(k);
        while (ended.size >= maxKeys) {
          const oldest = ended.keys().next().value;
          if (oldest === undefined) break;
          ended.delete(oldest);
        }
      }
      ended.set(key, { until: t + ttl, language });
    },
    /** Language of the closing line when this key ended a chat within the TTL, else null. */
    check(key: string): ChatLanguage | null {
      const entry = ended.get(key);
      if (!entry) return null;
      if (entry.until <= now()) {
        ended.delete(key);
        return null;
      }
      return entry.language;
    },
    size: () => ended.size,
  };
}

export const endedRegistry = createEndedRegistry();
