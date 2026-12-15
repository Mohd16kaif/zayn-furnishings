"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ADMIN_GENERIC_LOGIN_ERROR,
  ADMIN_RATE_LIMIT_MESSAGE,
} from "@/lib/adminAuthMessages";
import { useHydrated } from "@/lib/useHydrated";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const RATE_LIMIT_MESSAGE = ADMIN_RATE_LIMIT_MESSAGE;

export function LoginForm({
  expired,
  passwordUpdated,
}: {
  expired: boolean;
  passwordUpdated: boolean;
}) {
  const ready = useHydrated();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useInFlightGuard();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!ready || loading || !inFlight.begin()) {
      return;
    }

    const address = email.trim().toLowerCase();

    if (!address || !password) {
      setError(ADMIN_GENERIC_LOGIN_ERROR);
      inFlight.end();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/admin-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, password }),
        cache: "no-store",
        credentials: "same-origin",
      });

      if (response.ok) {
        const data = (await response.json().catch(() => null)) as
          | { next?: unknown }
          | null;
        window.location.replace(
          data?.next === "enroll"
            ? "/admin/login/enroll"
            : "/admin/login/verify",
        );
        return;
      }

      if (response.status === 429) {
        throw new Error(RATE_LIMIT_MESSAGE);
      }

      if (response.status === 400 || response.status === 401) {
        throw new Error(ADMIN_GENERIC_LOGIN_ERROR);
      }

      throw new Error("We could not sign you in. Please try again.");
    } catch (loginFailure) {
      setError(
        loginFailure instanceof Error
          ? loginFailure.message
          : "We could not sign you in. Please try again.",
      );
      inFlight.end();
      setLoading(false);
    }
  }

  return (
    <div>
      {passwordUpdated ? (
        <p
          role="status"
          className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800"
        >
          Password updated. Sign in with your new password.
        </p>
      ) : null}

      {expired ? (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800"
        >
          Your session has expired. Sign in again to continue.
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
            htmlFor="admin-email"
            className="block text-sm font-medium text-stone-800"
          >
            Email address
          </label>
          <input
            id="admin-email"
            name="email"
            type="email"
            autoComplete="username"
            required
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
            placeholder="Email address"
          />
        </div>

        <div>
          <label
            htmlFor="admin-password"
            className="block text-sm font-medium text-stone-800"
          >
            Password
          </label>
          <input
            id="admin-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
            placeholder="Password"
          />
        </div>

        <button
          type="submit"
          disabled={!ready || loading}
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Signing in..." : "Sign in"}
        </button>

        <div className="text-center text-sm">
          <Link
            href="/admin/forgot-password"
            className="font-medium text-stone-700 underline-offset-4 hover:underline"
          >
            Forgot password?
          </Link>
        </div>
      </form>
    </div>
  );
}
