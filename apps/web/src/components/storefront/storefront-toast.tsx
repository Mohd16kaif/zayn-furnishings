"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { STOREFRONT_TOAST_DURATION_MS } from "@/lib/toastTiming";

export type StorefrontToastAction = {
  label: string;
  onClick: () => void | Promise<void>;
};

export type StorefrontToastMessage = {
  key: number;
  message: string;
  role?: "status" | "alert";
  action?: StorefrontToastAction;
  link?: { href: string; label: string };
};

type StorefrontToastContent = Omit<StorefrontToastMessage, "key">;

export function useStorefrontToast(
  defaultDurationMs: number = STOREFRONT_TOAST_DURATION_MS,
) {
  const [toast, setToast] = useState<StorefrontToastMessage | null>(null);
  const timerRef = useRef<number | null>(null);

  const dismissToast = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    setToast(null);
  }, []);

  const showToast = useCallback(
    (content: StorefrontToastContent, durationMs = defaultDurationMs) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      setToast({ ...content, key: Date.now() });
      timerRef.current = window.setTimeout(() => {
        setToast(null);
        timerRef.current = null;
      }, durationMs);
    },
    [defaultDurationMs],
  );

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  return { toast, showToast, dismissToast };
}

export function StorefrontToast({
  toast,
  onDismiss,
}: {
  toast: StorefrontToastMessage | null;
  onDismiss: () => void;
}) {
  const action = toast?.action ?? null;
  const link = toast?.link ?? null;

  if (!toast) {
    return null;
  }

  return (
    <div className="zf-toast" role={toast.role ?? "status"}>
      <span>{toast.message}</span>
      {action ? (
        <button
          type="button"
          className="zf-toast__action"
          onClick={() => {
            onDismiss();
            void action.onClick();
          }}
        >
          {action.label}
        </button>
      ) : null}
      {link ? (
        <Link className="zf-toast__link" href={link.href}>
          {link.label}
        </Link>
      ) : null}
      <button
        type="button"
        className="zf-toast__close"
        aria-label="Dismiss notification"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}
