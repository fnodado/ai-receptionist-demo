// Free replies for thanks-only messages, so they never cost a model call.
// Pure module (no server-only): importable from Vitest.
import type { ChatLanguage } from "./end-chat";

type Msg = { role: "user" | "assistant"; content: string };

/** Whole-message thanks phrases after normalisation (lowercase, no punctuation or emoji). null = language from context. */
const PHRASES = new Map<string, ChatLanguage | null>();
const add = (lang: ChatLanguage | null, list: string[]) => list.forEach((p) => PHRASES.set(p, lang));

add("en", [
  "thanks", "thank you", "thankyou", "thank u", "thanks so much", "thank you so much", "thanks a lot",
  "thank you very much", "thanks very much", "many thanks", "thanks again", "thank you again",
  "ty", "tysm", "thx", "tnx", "tnks", "tks", "ok thanks", "okay thanks", "ok thank you", "okay thank you",
  "alright thanks", "thanks doc", "noted thanks", "noted thank you", "great thanks", "great thank you",
]);
add("ceb", [
  "daghang salamat", "daghang salamat kaayo", "salamat kaayo", "salamat kaau", "salamat kau", "salamat gyud",
  "salamat jud", "salamat sa imo", "salamat nimo", "salamat kaayo nimo", "lamat", "salamat kaayo ha",
]);
add("tl", [
  "maraming salamat", "maraming salamat po", "salamat po", "salamat po ulit", "salamat ng marami",
  "salamat sa iyo", "salamat sayo", "thank you po", "thanks po", "ty po", "tnx po", "sige salamat po",
]);
add(null, ["salamat", "salamat ha", "sige salamat", "ok salamat", "okay salamat", "salamat doc"]);

/** Emoji accepted as a whole-message thanks. Others (e.g. an angry face) are left to the model. */
const THANKS_EMOJI = new Set(["👍", "🙏", "❤", "♥", "😊", "🙂", "🥰"]);

const REPLIES: Record<ChatLanguage, readonly string[]> = {
  en: [
    "You're welcome! If anything else comes up, just message me here or call 0917 842 3910.",
    "Anytime! Feel free to message again if you have other questions about the clinic.",
    "Happy to help. Take care!",
  ],
  ceb: [
    "Walay sapayan! Chat lang balik kung naa pa kay pangutana.",
    "Walay sapayan, amping! Tawag lang sa 0917 842 3910 kung naa kay kinahanglan.",
    "Way problema! Naa ra ko diri kung naa pa kay pangutana bahin sa clinic.",
  ],
  tl: [
    "Walang anuman! Mag-message lang ulit kung may tanong pa kayo.",
    "Walang anuman po! Tumawag lang sa 0917 842 3910 kung may kailangan kayo.",
    "Walang problema! Nandito lang ako kung may tanong pa kayo tungkol sa clinic.",
  ],
};

const CEB_MARKERS = new Set([
  "unsa", "pila", "kaayo", "gyud", "jud", "akong", "imong", "nimo", "nako", "ug", "og", "dili", "naa", "asa",
  "karon", "ugma", "buntag", "ngipon", "palihug", "diay", "bitaw", "unya", "pud", "sab", "mahimo", "kini", "kana",
]);
const TL_MARKERS = new Set([
  "po", "opo", "ng", "magkano", "hindi", "ngayon", "bukas", "saan", "kailan", "yung", "naman", "ipin", "masakit",
  "natin", "namin", "sana", "talaga", "paano", "kasi", "pala", "ito", "iyan", "nasa", "rin", "din",
]);

function normalise(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\p{S}‍️]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Language of a thanks-only message: a language, "context" (word or emoji that fits any language),
 * or null when the message is anything more than thanks.
 */
export function matchThanks(text: string): ChatLanguage | "context" | null {
  if (/[?？]/.test(text)) return null;
  const core = normalise(text);
  if (core === "") {
    // Emoji-only: every symbol must be a thanks emoji (skin tones, variation selectors and joiners ignored).
    const symbols = [...text.replace(/[\s\p{P}‍️\u{1F3FB}-\u{1F3FF}]/gu, "")];
    return symbols.length > 0 && symbols.every((s) => THANKS_EMOJI.has(s)) ? "context" : null;
  }
  if (!PHRASES.has(core)) return null;
  return PHRASES.get(core) ?? "context";
}

/** Rough language of the chat so far from marker words; null when there is no clear signal. */
export function guessLanguage(messages: Msg[]): ChatLanguage | null {
  let ceb = 0;
  let tl = 0;
  for (const m of messages) {
    for (const w of normalise(m.content).split(" ")) {
      if (CEB_MARKERS.has(w)) ceb++;
      if (TL_MARKERS.has(w)) tl++;
    }
  }
  if (ceb === 0 && tl === 0) return null;
  if (ceb === tl) return null;
  return ceb > tl ? "ceb" : "tl";
}

/** True when the text ends with a question mark (ignoring trailing spaces, emoji, quotes and closing brackets). */
export function endsWithQuestion(text: string): boolean {
  const trimmed = text.replace(/[\s\p{S}\p{Pe}\p{Pf}"'*_‍️\u{1F3FB}-\u{1F3FF}]+$/u, "");
  return /[?？]$/.test(trimmed);
}

/**
 * Fixed reply when the latest visitor message is only a thanks and the previous assistant message did not
 * ask a question (so an answer is never swallowed). Null means: send the turn to the model as usual.
 */
export function smallTalkReply(messages: Msg[]): { reply: string; language: ChatLanguage } | null {
  const last = messages.at(-1);
  if (!last || last.role !== "user") return null;
  const match = matchThanks(last.content);
  if (match === null) return null;
  const prev = messages.at(-2);
  if (prev?.role === "assistant" && endsWithQuestion(prev.content)) return null;

  let language: ChatLanguage;
  if (match !== "context") {
    language = match;
  } else {
    // Filipino "salamat" defaults to Bisaya (Cebu clinic); emoji-only defaults to English.
    const fallback: ChatLanguage = /salamat/.test(normalise(last.content)) ? "ceb" : "en";
    language = guessLanguage(messages.slice(0, -1)) ?? fallback;
  }
  const turn = messages.filter((m) => m.role === "user").length;
  const variants = REPLIES[language];
  return { reply: variants[turn % variants.length], language };
}
