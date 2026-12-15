"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ADMIN_GENERIC_TOTP_ERROR,
  ADMIN_RATE_LIMIT_MESSAGE,
} from "@/lib/adminAuthMessages";
import { useHydrated } from "@/lib/useHydrated";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

type VerifyMode = "totp" | "recovery";

export function VerifyTotpForm({
  mode,
  email,
}: {
  mode: VerifyMode;
  email: string;
}) {
  const ready = useHydrated();
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remainingRecoveryCodes, setRemainingRecoveryCodes] = useState<
    number | null
  >(null);
  const inFlight = useInFlightGuard();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!ready || loading || !inFlight.begin()) {
      return;
    }

    const value = code.trim();

    if (
      (mode === "totp" && !/^\d{6}$/.test(value)) ||
      (mode === "recovery" && !value)
    ) {
      setError(ADMIN_GENERIC_TOTP_ERROR);
      inFlight.end();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        mode === "totp"
          ? "/api/admin-auth/totp/verify"
          : "/api/admin-auth/totp/recovery",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: value }),
          cache: "no-store",
          credentials: "same-origin",
        },
      );
      const data = (await response.json().catch(() => null)) as
        | {
            error?: unknown;
            code?: unknown;
            remainingRecoveryCodes?: unknown;
          }
        | null;

      if (response.ok) {
        if (mode === "recovery") {
          setRemainingRecoveryCodes(
            typeof data?.remainingRecoveryCodes === "number"
              ? data.remainingRecoveryCodes
              : 0,
          );
          inFlight.end();
          setLoading(false);
          return;
        }

        window.location.replace("/admin");
        return;
      }

      if (response.status === 429) {
        throw new Error(ADMIN_RATE_LIMIT_MESSAGE);
      }

      if (data?.code === "challenge_expired") {
        window.location.replace("/admin/login");
        return;
      }

      if (response.status === 400 || response.status === 401) {
        throw new Error(
          typeof data?.error === "string" && data.error
            ? data.error
            : ADMIN_GENERIC_TOTP_ERROR,
        );
      }

      throw new Error("We could not verify your code. Please try again.");
    } catch (verifyFailure) {
      setError(
        verifyFailure instanceof Error
          ? verifyFailure.message
          : "We could not verify your code. Please try again.",
      );
      inFlight.end();
      setLoading(false);
    }
  }

  if (remainingRecoveryCodes !== null) {
    return (
      <div className="space-y-3 sm:space-y-4">
        <p
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800"
        >
          Recovery code accepted.{" "}
          {remainingRecoveryCodes === 1
            ? "1 recovery code remains."
            : `${remainingRecoveryCodes} recovery codes remain.`}
        </p>
        <p className="text-sm text-stone-600">
          Store the remaining codes safely. Each code can be used once.
        </p>
        <button
          type="button"
          onClick={() => window.location.replace("/admin")}
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
        >
          Continue
        </button>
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
            htmlFor={
              mode === "totp" ? "admin-totp-code" : "admin-recovery-code"
            }
            className="block text-sm font-medium text-stone-800"
          >
            {mode === "totp"
              ? "Enter the 6-digit code from your authenticator app"
              : "Recovery code"}
          </label>
          <input
            id={
              mode === "totp" ? "admin-totp-code" : "admin-recovery-code"
            }
            name="code"
            type="text"
            inputMode={mode === "totp" ? "numeric" : "text"}
            autoComplete={mode === "totp" ? "one-time-code" : "off"}
            pattern={mode === "totp" ? "[0-9]*" : undefined}
            maxLength={mode === "totp" ? 6 : 32}
            required
            autoFocus
            value={code}
            onChange={(event) => setCode(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
            placeholder={mode === "totp" ? "6-digit code" : "Recovery code"}
          />
          <p className="mt-1 text-xs text-stone-500">Signed in as {email}</p>
        </div>

        <button
          type="submit"
          disabled={!ready || loading}
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading
            ? "Verifying..."
            : mode === "totp"
              ? "Verify"
              : "Use recovery code"}
        </button>

        <div className="space-y-1.5 text-center text-sm">
          {mode === "totp" ? (
            <div>
              <Link
                href="/admin/login/verify?recovery=1"
                prefetch={false}
                className="font-medium text-stone-700 underline-offset-4 hover:underline"
              >
                Use a recovery code
              </Link>
            </div>
          ) : (
            <div>
              <Link
                href="/admin/login/verify"
                prefetch={false}
                className="font-medium text-stone-700 underline-offset-4 hover:underline"
              >
                Use an authenticator code
              </Link>
            </div>
          )}
          <div>
            <Link
              href="/admin/login"
              prefetch={false}
              className="font-medium text-stone-700 underline-offset-4 hover:underline"
            >
              Back to sign in
            </Link>
          </div>
        </div>
      </form>
    </div>
  );
}
