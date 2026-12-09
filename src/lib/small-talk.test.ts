import { describe, expect, it } from "vitest";

import { endsWithQuestion, guessLanguage, matchThanks, smallTalkReply } from "./small-talk";

type M = { role: "user" | "assistant"; content: string };
const u = (content: string): M => ({ role: "user", content });
const a = (content: string): M => ({ role: "assistant", content });

describe("matchThanks", () => {
  it.each([
    ["thanks", "en"],
    ["Thank you!", "en"],
    ["THANK YOU SO MUCH!!!", "en"],
    ["ty", "en"],
    ["tnx", "en"],
    ["thx 😊", "en"],
    ["ok thanks", "en"],
    ["  Thanks.  ", "en"],
    ["salamat kaayo", "ceb"],
    ["Daghang salamat!", "ceb"],
    ["salamat kaayo 🙏", "ceb"],
    ["maraming salamat po", "tl"],
    ["Salamat po!", "tl"],
    ["thank you po", "tl"],
    ["salamat", "context"],
    ["Salamat!!", "context"],
    ["👍", "context"],
    ["🙏🏽", "context"],
    ["❤️", "context"],
    ["👍👍", "context"],
  ])("%s -> %s", (text, lang) => {
    expect(matchThanks(text)).toBe(lang);
  });

  it.each([
    "ok",
    "okay",
    "yes",
    "oo",
    "sige",
    "opo",
    "thanks, how much is cleaning?",
    "thanks?",
    "salamat, pila ang limpyo",
    "thank you for nothing",
    "no thanks",
    "thanks but I want to book",
    "😡",
    "👍😡",
    "",
    "   ",
    "hello",
  ])("not small talk: %j", (text) => {
    expect(matchThanks(text)).toBeNull();
  });
});

describe("endsWithQuestion", () => {
  it.each([
    ["Is this correct, and is it OK to send these details to the clinic?", true],
    ["Anything else? 😊", true],
    ['Pwede ba ang Sabado?"', true],
    ["(Is that okay?)", true],
    ["Your request was received. Reference: BDS-ABC123.", false],
    ["See you soon!", false],
  ])("%s -> %s", (text, expected) => {
    expect(endsWithQuestion(text)).toBe(expected);
  });
});

describe("guessLanguage", () => {
  it("detects Bisaya and Tagalog from marker words, null when unclear", () => {
    expect(guessLanguage([u("Pila ang limpyo sa ngipon?")])).toBe("ceb");
    expect(guessLanguage([u("Magkano po ang cleaning?")])).toBe("tl");
    expect(guessLanguage([u("How much is a cleaning?")])).toBeNull();
  });
});

describe("smallTalkReply", () => {
  it("answers a thanks after a statement, in the matched language", () => {
    const r = smallTalkReply([u("book me"), a("Your request was received. Reference: BDS-ABC123."), u("salamat kaayo")]);
    expect(r?.language).toBe("ceb");
    expect(r?.reply).toMatch(/Walay sapayan|Way problema/);
  });

  it("never swallows an answer to a question", () => {
    expect(
      smallTalkReply([u("book me"), a("Is it OK to send these details to the clinic?"), u("thanks")]),
    ).toBeNull();
  });

  it("first message 'thanks' with no history gets a reply", () => {
    expect(smallTalkReply([u("thank you")])?.language).toBe("en");
  });

  it("ambiguous 'salamat' follows the chat language, defaulting to Bisaya", () => {
    expect(smallTalkReply([u("Magkano po ang cleaning?"), a("1,200 - 1,800 PHP po."), u("salamat")])?.language).toBe("tl");
    expect(smallTalkReply([u("How much is cleaning?"), a("1,200 - 1,800 PHP."), u("salamat")])?.language).toBe("ceb");
  });

  it("emoji-only follows the chat language, defaulting to English", () => {
    expect(smallTalkReply([u("How much is cleaning?"), a("1,200 - 1,800 PHP."), u("👍")])?.language).toBe("en");
    expect(smallTalkReply([u("Pila ang limpyo?"), a("1,200 - 1,800 PHP."), u("🙏")])?.language).toBe("ceb");
  });

  it("picks variants deterministically by turn count and never ends with a question", () => {
    const one = smallTalkReply([u("thanks")]);
    const two = smallTalkReply([u("hi"), a("Hello."), u("thanks")]);
    expect(one?.reply).not.toBe(two?.reply);
    expect(smallTalkReply([u("thanks")])).toEqual(one);
    for (const r of [one, two]) expect(endsWithQuestion(r!.reply)).toBe(false);
  });

  it("ignores messages that are more than thanks", () => {
    expect(smallTalkReply([u("thanks, how much is cleaning?")])).toBeNull();
    expect(smallTalkReply([u("ok")])).toBeNull();
  });
});
