"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { getClientIp } from "@/lib/limits";
import { checkPassword, createSessionToken, loginRateLimiter, SESSION_HOURS, STAFF_COOKIE } from "@/lib/staff-auth";

export type LoginState = { error: string } | null;

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const ip = getClientIp(await headers());
  const limit = loginRateLimiter.check(ip);
  if (!limit.allowed) {
    return { error: `Too many tries. Please wait ${limit.retryAfterSeconds} seconds and try again.` };
  }
  if (!checkPassword(form.get("password"))) {
    console.info("[staff] login failed");
    return { error: "That password isn't right." };
  }
  (await cookies()).set(STAFF_COOKIE, createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/schedule",
    maxAge: SESSION_HOURS * 3600,
  });
  console.info("[staff] login ok");
  redirect("/schedule");
}

export async function logout(): Promise<void> {
  (await cookies()).delete({ name: STAFF_COOKIE, path: "/schedule" });
  redirect("/schedule/login");
}
