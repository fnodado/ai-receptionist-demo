// Staff login for the Front desk view. Pure helpers (no "server-only"), so Vitest imports them.
// Demo setup: the password is shown on the login page. A real clinic sets STAFF_PASSWORD and
// STAFF_SESSION_SECRET in Vercel (and moves to per-person staff accounts).
import { createHmac, timingSafeEqual } from "node:crypto";

import { createRateLimiter } from "@/lib/rate-limit";

export const DEMO_STAFF_PASSWORD = "frontdesk2026";
export const STAFF_COOKIE = "staff_session";
export const SESSION_HOURS = 8;

/** Wrong-password guard: 5 tries a minute, 30 a day per IP (per serverless instance). */
export const loginRateLimiter = createRateLimiter({ perMinute: 5, perDay: 30 });

export function staffPassword(): string {
  return process.env.STAFF_PASSWORD || DEMO_STAFF_PASSWORD;
}

/** True when the demo password is in use, so the login page may show it as a hint. */
export function usingDemoPassword(): boolean {
  return !process.env.STAFF_PASSWORD;
}

function secret(): string {
  return process.env.STAFF_SESSION_SECRET || `demo-session:${staffPassword()}`;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkPassword(input: unknown): boolean {
  return typeof input === "string" && input.length <= 200 && safeEqual(input.trim(), staffPassword());
}

/** Cookie value: "<expiry ms>.<signature>". */
export function createSessionToken(now: number = Date.now()): string {
  const exp = String(now + SESSION_HOURS * 3_600_000);
  return `${exp}.${sign(`staff:${exp}`)}`;
}

export function isValidSession(token: string | undefined, now: number = Date.now()): boolean {
  if (!token) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) <= now) return false;
  return safeEqual(sig, sign(`staff:${exp}`));
}
