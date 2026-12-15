"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ADMIN_FORGOT_RESPONSE_MESSAGE } from "@/lib/adminAuthMessages";
import { useHydrated } from "@/lib/useHydrated";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

export function ForgotPasswordForm() {
  const ready = useHydrated();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useInFlightGuard();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!ready || loading || !inFlight.begin()) {
      return;
    }

    const address = email.trim().toLowerCase();

    if (!address) {
      setError("Enter your email address.");
      inFlight.end();
      return;
    }

    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      await fetch("/api/admin-auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch {
      // Always answer with the same neutral message.
    } finally {
      setMessage(ADMIN_FORGOT_RESPONSE_MESSAGE);
      inFlight.end();
      setLoading(false);
    }
  }

  return (
    <div>
      {message ? (
        <p
          role="status"
          className="mb-3 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-700"
        >
          {message}
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
        >
          {error}
        </p>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="space-y-3 sm:space-y-4"
        noValidate
      >
        <div>
          <label
            htmlFor="admin-forgot-email"
            className="block text-sm font-medium text-stone-800"
          >
            Email address
          </label>
          <input
            id="admin-forgot-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
            placeholder="Email address"
          />
        </div>

        <button
          type="submit"
          disabled={!ready || loading}
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Sending..." : "Send reset link"}
        </button>

        <div className="text-center text-sm">
          <Link
            href="/admin/login"
            className="font-medium text-stone-700 underline-offset-4 hover:underline"
          >
            Back to sign in
          </Link>
        </div>
      </form>
    </div>
  );
}
