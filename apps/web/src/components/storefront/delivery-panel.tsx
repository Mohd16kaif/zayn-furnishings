"use client";

import Link from "next/link";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { deliveryRestrictionForZip } from "@zayn/shared";
import {
  formatDeliveryFee,
  getZipServerSnapshot,
  getZipSnapshot,
  requestDelivery,
  subscribeZipCookie,
  type DeliveryResult,
} from "@/lib/deliveryClient";

function deliveryMessage(
  zip: string,
  result: DeliveryResult,
): string {
  if (!result.available) {
    return deliveryRestrictionForZip(zip) ?? `We don't deliver to ${zip} yet.`;
  }

  if (result.is_free) {
    return `Delivering to ${zip}: Free delivery`;
  }

  if (result.fee_cents !== null) {
    const fee = `Delivering to ${zip}: ${formatDeliveryFee(result.fee_cents)} delivery`;

    if (
      !result.is_free &&
      result.free_over_cents !== null
    ) {
      return `${fee} · Free over ${formatDeliveryFee(result.free_over_cents)}`;
    }

    return fee;
  }

  return `Delivering to ${zip}: delivery available`;
}

export function DeliveryPanel({
  priceCents,
  showFaq,
}: {
  priceCents: number;
  showFaq: boolean;
}) {
  const savedZip = useSyncExternalStore(
    subscribeZipCookie,
    getZipSnapshot,
    getZipServerSnapshot,
  );
  const [zip, setZip] = useState<string | null>(null);
  const [result, setResult] = useState<DeliveryResult | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!savedZip) {
      return;
    }

    let cancelled = false;

    void (async () => {
      const outcome = await requestDelivery(savedZip, priceCents);

      if (cancelled) {
        return;
      }

      setResult(outcome.result);
      setError(outcome.error);
      setZip(savedZip);
      setValue(savedZip);
    })();

    return () => {
      cancelled = true;
    };
  }, [savedZip, priceCents]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = value.trim();

    if (!/^\d{5}$/.test(next)) {
      setError("Enter a 5-digit US ZIP code.");
      return;
    }

    setBusy(true);
    setError("");
    setEditing(false);

    const outcome = await requestDelivery(next, priceCents);

    setResult(outcome.result);
    setError(outcome.error);
    setZip(next);
    setValue(next);
    setBusy(false);
  }

  const activeZip = editing ? null : zip ?? savedZip;
  const showResult = Boolean(activeZip && result && !busy);
  const checking = Boolean(
    !busy && !showResult && !error && activeZip && !result,
  );

  return (
    <section className="zf-delivery" aria-labelledby="pdp-delivery-title">
      <h2 id="pdp-delivery-title" className="zf-delivery__title">
        Delivery
      </h2>

      {busy || checking ? (
        <p className="zf-delivery__note" aria-live="polite">
          Checking delivery…
        </p>
      ) : showResult && activeZip && result ? (
        <div className="zf-delivery__result">
          <p className="zf-delivery__message">
            {deliveryMessage(activeZip, result)}
          </p>
          <button
            type="button"
            className="zf-delivery__change"
            onClick={() => {
              setEditing(true);
              setValue(activeZip);
            }}
          >
            Change ZIP
          </button>
        </div>
      ) : (
        <form className="zf-delivery__form" onSubmit={onSubmit}>
          <label className="zf-delivery__label" htmlFor="pdp-zip">
            Enter your ZIP code
          </label>
          <div className="zf-delivery__row">
            <input
              id="pdp-zip"
              name="zip"
              inputMode="numeric"
              autoComplete="postal-code"
              maxLength={5}
              placeholder="e.g. 20001"
              value={value}
              disabled={busy}
              onChange={(event) => {
                setValue(event.target.value.replace(/\D/g, ""));
                setError("");
              }}
            />
            <button type="submit" disabled={busy}>
              Check
            </button>
          </div>
          {error ? (
            <p className="zf-delivery__note zf-delivery__note--error">
              {error}
            </p>
          ) : null}
        </form>
      )}

      <div className="zf-delivery__links">
        <Link href="/delivery" prefetch={false}>
          Delivery
        </Link>
        <Link href="/returns" prefetch={false}>
          Returns
        </Link>
        {showFaq ? (
          <Link href="/faq" prefetch={false}>
            FAQ
          </Link>
        ) : null}
      </div>
    </section>
  );
}
