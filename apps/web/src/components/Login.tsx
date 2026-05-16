/**
 * @file apps/web/src/components/Login.tsx
 * @purpose Hephaestus ISA dashboard SPA module — UI, hooks, or tests colocated with components.
 * @connections apps/web/src/lib/api.ts, apps/api Worker routes, @fub-isa/shared
 * @owner ISA Dashboard / Cloudflare Pages
 * @last-reviewed 2026-05-15
 */

import { useState, type FormEvent } from "react";
import { api } from "../lib/api.js";
import { getErrorMessage } from "../lib/errors.js";

interface Props {
  onLoggedIn: () => void;
}

export function Login({ onLoggedIn }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.auth.login(email.trim(), password);
      onLoggedIn();
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(
        msg.includes("auth_unavailable")
          ? "Auth is not configured on the API (missing AUTH_COOKIE_SECRET / AUTH_USERS_JSON). For local dev, set ENVIRONMENT=development in apps/api/.dev.vars so the dashboard skips login."
          : msg.includes("invalid_credentials") || msg.includes("401")
            ? "Invalid email or password."
            : msg,
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl backdrop-blur"
      >
        <h1 className="text-xl font-semibold text-slate-100">
          ISA Live Transfer Dashboard
        </h1>
        <p className="mt-1 mb-6 text-sm text-slate-400">Sign in to continue</p>

        <label
          htmlFor="login-email"
          className="block text-xs uppercase tracking-wider text-slate-400"
        >
          Email
        </label>
        <input
          id="login-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 mb-4 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-slate-500"
        />

        <label
          htmlFor="login-password"
          className="block text-xs uppercase tracking-wider text-slate-400"
        >
          Password
        </label>
        <input
          id="login-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 mb-4 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-slate-500"
        />

        {error && (
          <p
            role="alert"
            className="mb-3 rounded-md border border-red-800 bg-red-950/60 px-3 py-2 text-sm text-red-200"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-lg bg-slate-100 px-4 py-2 font-medium text-slate-900 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
