"use client";

import { useActionState } from "react";

import { login, type LoginState } from "../actions";

export function LoginForm({ hint }: { hint: string | null }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, null);

  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="space-y-1">
        <label htmlFor="password" className="block text-sm font-medium text-slate-800">
          Staff password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={state?.error ? true : undefined}
          aria-describedby={state?.error ? "login-error" : hint ? "login-hint" : undefined}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-base focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
        />
      </div>
      {state?.error && (
        <p id="login-error" role="alert" className="text-sm text-rose-700">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
      {hint && (
        <p id="login-hint" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Demo password: <span className="font-mono font-semibold">{hint}</span>
        </p>
      )}
    </form>
  );
}
