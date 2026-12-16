"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { deliveryRestrictionForZip } from "@zayn/shared";
import { CloseIcon } from "./icons";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const ZIP_COOKIE = "zf-zip";

function readZipCookie(): string | null {
  try {
    const match = document.cookie
      .split("; ")
      .find((entry) => entry.startsWith(`${ZIP_COOKIE}=`));

    return match ? match.split("=")[1] : null;
  } catch {
    return null;
  }
}

function subscribeCookie(callback: () => void) {
  // Cookies have no change events; re-read when the window regains focus.
  window.addEventListener("focus", callback);
  return () => window.removeEventListener("focus", callback);
}

function getZipSnapshot(): string | null {
  return readZipCookie();
}

function getZipServerSnapshot(): string | null {
  return null;
}

/**
 * "Delivering to <ZIP>" utility control. POSTs the ZIP to /api/zip-check
 * (server-side proxy of the public delivery check) and stores the ZIP in a
 * cookie set by the route handler (only for ZIPs we can deliver to).
 * The ZIP value never appears in URLs.
 */
export function ZipControl({
  variant = "popover",
}: {
  variant?: "popover" | "sheet";
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const inFlight = useInFlightGuard();
  const savedZip = useSyncExternalStore(
    subscribeCookie,
    getZipSnapshot,
    getZipServerSnapshot,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const panelId = `${uid}-panel`;
  const inputId = `${uid}-input`;

  useEffect(() => {
    if (variant !== "popover") {
      return;
    }

    window.dispatchEvent(
      new CustomEvent("zf-zip-popover", { detail: { open } }),
    );
  }, [open, variant]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (variant === "sheet") {
          event.stopImmediatePropagation();
        }

        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    const capture = variant === "sheet";
    window.addEventListener("keydown", onKeyDown, capture);

    return () => window.removeEventListener("keydown", onKeyDown, capture);
  }, [open, variant]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ block: "nearest" });
    });

    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open || variant !== "sheet") {
      return;
    }

    const panel = panelRef.current;
    const viewport = window.visualViewport;

    if (!panel) {
      return;
    }

    function updateKeyboardOffset() {
      const current = window.visualViewport;
      const offset = current
        ? Math.max(
            0,
            window.innerHeight - current.height - current.offsetTop,
          )
        : 0;

      panel?.style.setProperty(
        "--zf-zip-keyboard-offset",
        `${Math.round(offset)}px`,
      );
    }

    updateKeyboardOffset();
    viewport?.addEventListener("resize", updateKeyboardOffset);
    viewport?.addEventListener("scroll", updateKeyboardOffset);
    window.addEventListener("resize", updateKeyboardOffset);

    return () => {
      viewport?.removeEventListener("resize", updateKeyboardOffset);
      viewport?.removeEventListener("scroll", updateKeyboardOffset);
      window.removeEventListener("resize", updateKeyboardOffset);
    };
  }, [open, variant]);

  function openPanel() {
    setNote("");
    setOpen(true);
  }

  function closePanel() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const zip = value.trim();

    if (!/^\d{5}$/.test(zip)) {
      setNote("Please enter a 5-digit ZIP code.");
      return;
    }

    const restriction = deliveryRestrictionForZip(zip);

    if (restriction) {
      setNote(restriction);
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setBusy(true);

    try {
      const response = await fetch("/api/zip-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ zip }),
      });

      if (!response.ok) {
        setNote(
          response.status === 400
            ? "Please enter a 5-digit ZIP code."
            : "Sorry, we could not check that ZIP. Please try again.",
        );
        return;
      }

      const data: { available?: boolean } = await response
        .json()
        .catch(() => ({}));

      if (data.available === true) {
        closePanel();
        return;
      }

      setNote(
        deliveryRestrictionForZip(zip) ?? "We don't deliver there yet.",
      );
    } catch {
      setNote("Sorry, we could not check that ZIP. Please try again.");
    } finally {
      inFlight.end();
      setBusy(false);
    }
  }

  const label = savedZip
    ? `Delivering to ${savedZip}`
    : "Delivering to ZIP";

  return (
    <div className="zf-zip">
      <button
        ref={triggerRef}
        type="button"
        className="zf-zip__trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? closePanel() : openPanel())}
      >
        {label}
      </button>

      <div
        ref={panelRef}
        id={panelId}
        className={`zf-zip__panel${open ? " is-open" : ""}${
          variant === "sheet" ? " zf-zip__panel--sheet" : ""
        }`}
        role="dialog"
        aria-label="Check delivery ZIP"
      >
        <div className="zf-zip__head">
          <span>Delivery ZIP</span>
          <button
            type="button"
            className="zf-icon-btn"
            aria-label="Close ZIP popover"
            onClick={closePanel}
          >
            <CloseIcon />
          </button>
        </div>

        <form className="zf-zip__form" onSubmit={onSubmit}>
          <label className="zf-sr-only" htmlFor={inputId}>
            5-digit ZIP code
          </label>
          <input
            ref={inputRef}
            id={inputId}
            name="zip"
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={5}
            placeholder="e.g. 20001"
            value={value}
            onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))}
            disabled={busy}
          />
          <button type="submit" disabled={busy}>
            Check
          </button>
        </form>

        <p aria-live="polite" className="zf-zip__note">
          {note || "Find out if we deliver to you."}
        </p>
      </div>
    </div>
  );
}
