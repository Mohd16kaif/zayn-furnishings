"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ADMIN_INVALID_RESET_TOKEN_MESSAGE,
  ADMIN_RESET_TOKEN_INVALID_CODE,
} from "@/lib/adminAuthMessages";
import { useHydrated } from "@/lib/useHydrated";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const RATE_LIMIT_MESSAGE =
  "Too many attempts. Please wait a few minutes and try again.";

export function ResetPasswordForm({ token }: { token: string }) {
  const ready = useHydrated();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidToken, setInvalidToken] = useState(false);
  const inFlight = useInFlightGuard();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!ready || loading || !inFlight.begin()) {
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      inFlight.end();
      return;
    }

    const length = Array.from(password).length;

    if (length < 12 || length > 128) {
      setError("Password must be 12 to 128 characters.");
      inFlight.end();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/admin-auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = (await response.json().catch(() => null)) as
        | { error?: string; code?: string }
        | null;

      if (response.ok) {
        window.location.replace("/admin/login?reason=updated");
        return;
      }

      if (
        response.status === 400 &&
        data?.code === ADMIN_RESET_TOKEN_INVALID_CODE
      ) {
        setInvalidToken(true);
        inFlight.end();
        setLoading(false);
        return;
      }

      if (response.status === 429) {
        throw new Error(RATE_LIMIT_MESSAGE);
      }

      throw new Error(
        data?.error ?? "We could not update your password. Please try again.",
      );
    } catch (resetFailure) {
      setError(
        resetFailure instanceof Error
          ? resetFailure.message
          : "We could not update your password. Please try again.",
      );
      inFlight.end();
      setLoading(false);
    }
  }

  if (invalidToken) {
    return (
      <div className="space-y-3 sm:space-y-4">
        <p
          role="alert"
          className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-700"
        >
          {ADMIN_INVALID_RESET_TOKEN_MESSAGE}
        </p>
        <Link
          href="/admin/forgot-password"
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
        >
          Request a new reset link
        </Link>
        <div className="text-center text-sm">
          <Link
            href="/admin/login"
            className="font-medium text-stone-700 underline-offset-4 hover:underline"
          >
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div>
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
            htmlFor="admin-new-password"
            className="block text-sm font-medium text-stone-800"
          >
            New password
          </label>
          <input
            id="admin-new-password"
            name="new-password"
            type="password"
            autoComplete="new-password"
            required
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
            placeholder="New password"
          />
          <p className="mt-1.5 text-xs text-stone-500">
            Use 12 to 128 characters.
          </p>
        </div>

        <div>
          <label
            htmlFor="admin-confirm-password"
            className="block text-sm font-medium text-stone-800"
          >
            Confirm new password
          </label>
          <input
            id="admin-confirm-password"
            name="confirm-password"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
            placeholder="Confirm new password"
          />
        </div>

        <button
          type="submit"
          disabled={!ready || loading}
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Updating..." : "Update password"}
        </button>
      </form>
    </div>
  );
}
