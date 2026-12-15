"use client";

import { useState, type FormEvent } from "react";
import {
  ADMIN_GENERIC_TOTP_ERROR,
  ADMIN_RATE_LIMIT_MESSAGE,
} from "@/lib/adminAuthMessages";
import { useHydrated } from "@/lib/useHydrated";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

function groupSecret(secret: string): string {
  return secret.match(/.{1,4}/g)?.join(" ") ?? secret;
}

export function EnrollTotpForm({
  secret,
  qrSvg,
  account,
  issuer,
}: {
  secret: string;
  qrSvg: string;
  account: string;
  issuer: string;
}) {
  const ready = useHydrated();
  const [stage, setStage] = useState<"setup" | "recovery">("setup");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const inFlight = useInFlightGuard();

  async function copyText(
    value: string,
    setCopied: (value: boolean) => void,
  ): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function handleConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!ready || loading || !inFlight.begin()) {
      return;
    }

    const value = code.trim();

    if (!/^\d{6}$/.test(value)) {
      setError(ADMIN_GENERIC_TOTP_ERROR);
      inFlight.end();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        "/api/admin-auth/totp/enroll/confirm",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: value }),
          cache: "no-store",
          credentials: "same-origin",
        },
      );
      const data = (await response.json().catch(() => null)) as
        | { error?: unknown; code?: unknown; recoveryCodes?: unknown }
        | null;

      if (response.ok) {
        const codes = Array.isArray(data?.recoveryCodes)
          ? data.recoveryCodes.filter(
              (item): item is string => typeof item === "string",
            )
          : [];

        if (codes.length !== 8) {
          throw new Error("We could not finish setup. Please try again.");
        }

        setRecoveryCodes(codes);
        setStage("recovery");
        setCode("");
        inFlight.end();
        setLoading(false);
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

      throw new Error("We could not finish setup. Please try again.");
    } catch (confirmFailure) {
      setError(
        confirmFailure instanceof Error
          ? confirmFailure.message
          : "We could not finish setup. Please try again.",
      );
      inFlight.end();
      setLoading(false);
    }
  }

  async function handleContinue() {
    if (!ready || loading || !saved || !inFlight.begin()) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        "/api/admin-auth/totp/enroll/complete",
        {
          method: "POST",
          cache: "no-store",
          credentials: "same-origin",
        },
      );
      const data = (await response.json().catch(() => null)) as
        | { error?: unknown; code?: unknown }
        | null;

      if (response.ok) {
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

      throw new Error(
        typeof data?.error === "string" && data.error
          ? data.error
          : "We could not finish setup. Please try again.",
      );
    } catch (completeFailure) {
      setError(
        completeFailure instanceof Error
          ? completeFailure.message
          : "We could not finish setup. Please try again.",
      );
      inFlight.end();
      setLoading(false);
    }
  }

  if (stage === "recovery") {
    return (
      <div className="space-y-2.5 sm:space-y-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-stone-900">
            Save your recovery codes
          </h2>
          <p className="mt-1 text-sm text-stone-600">
            These codes are shown once. Each code can be used once if you
            lose access to your authenticator app.
          </p>
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
          >
            {error}
          </p>
        ) : null}

        <ul
          aria-label="Recovery codes"
          className="grid grid-cols-2 gap-2"
        >
          {recoveryCodes.map((recoveryCode) => (
            <li
              key={recoveryCode}
              data-testid="recovery-code"
              className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1.5 text-center font-mono text-[13px] leading-5 tracking-widest text-stone-900 sm:px-3 sm:py-2 sm:text-sm"
            >
              {recoveryCode}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void copyText(recoveryCodes.join("\n"), setCopiedCodes)
            }
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-800 transition hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            {copiedCodes ? "Copied" : "Copy recovery codes"}
          </button>
          <span role="status" className="text-xs text-stone-500">
            {copiedCodes ? "Copied to clipboard." : ""}
          </span>
        </div>

        <label
          htmlFor="admin-recovery-saved"
          className="flex items-center gap-2 text-sm text-stone-800"
        >
          <input
            id="admin-recovery-saved"
            type="checkbox"
            checked={saved}
            onChange={(event) => setSaved(event.target.checked)}
          />
          <span>I have saved these codes</span>
        </label>

        <button
          type="button"
          onClick={() => void handleContinue()}
          disabled={!ready || loading || !saved}
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Continuing..." : "Continue"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      <div>
        <div
          aria-label="Authenticator QR code"
          role="img"
          className="mx-auto h-32 w-32 max-w-full [&_svg]:h-full [&_svg]:w-full sm:h-36 sm:w-36"
          dangerouslySetInnerHTML={{ __html: qrSvg }}
        />
        <p className="mt-1.5 text-center text-xs text-stone-500">
          Scan with your authenticator app
        </p>
      </div>

      <div>
        <p className="text-sm font-medium text-stone-800">Secret key</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <code
            data-testid="totp-secret"
            className="min-w-0 flex-1 break-all rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-mono text-sm tracking-wider text-stone-900"
          >
            {groupSecret(secret)}
          </code>
          <button
            type="button"
            onClick={() => void copyText(secret, setCopiedSecret)}
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-800 transition hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            {copiedSecret ? "Copied" : "Copy secret"}
          </button>
        </div>
        <p className="mt-1.5 text-xs text-stone-500">
          {issuer} · {account}
        </p>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
        >
          {error}
        </p>
      ) : null}

      <form
        onSubmit={handleConfirm}
        className="space-y-3 sm:space-y-4"
        noValidate
      >
        <div>
          <label
            htmlFor="admin-enroll-code"
            className="block text-sm font-medium text-stone-800"
          >
            Enter the 6-digit code from your authenticator app
          </label>
          <input
            id="admin-enroll-code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            required
            autoFocus
            value={code}
            onChange={(event) => setCode(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
            placeholder="6-digit code"
          />
        </div>

        <button
          type="submit"
          disabled={!ready || loading}
          className="flex w-full items-center justify-center rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Verifying..." : "Verify and continue"}
        </button>
      </form>
    </div>
  );
}
