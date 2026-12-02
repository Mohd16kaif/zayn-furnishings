"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ADMIN_ERROR_TOAST_DURATION_MS,
  ADMIN_TOAST_DURATION_MS,
} from "@/lib/toastTiming";

export type ToastKind = "success" | "error" | "info";

export type ToastAction = {
  label: string;
  onClick: () => void | Promise<void>;
};

export type ToastMessage = {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
  durationMs: number;
};

type ToastOptions = {
  action?: ToastAction;
  durationMs?: number;
};

const MAX_VISIBLE_TOASTS = 5;

export function useAdminToast() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const nextIdRef = useRef(0);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback(
    (
      kind: ToastKind,
      message: string,
      options: ToastOptions = {},
    ) => {
      const id = nextIdRef.current;
      nextIdRef.current += 1;

      setToasts((current) =>
        [
          ...current,
          {
            id,
            kind,
            message,
            action: options.action,
            durationMs:
              options.durationMs ??
              (kind === "error"
                ? ADMIN_ERROR_TOAST_DURATION_MS
                : ADMIN_TOAST_DURATION_MS),
          },
        ].slice(-MAX_VISIBLE_TOASTS),
      );

      return id;
    },
    [],
  );

  return { toasts, showToast, dismissToast };
}

export function AdminToast({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      className="zf-admin-toast-stack"
      aria-label="Admin notifications"
    >
      {toasts.map((toast) => (
        <AdminToastItem
          key={toast.id}
          toast={toast}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}

function AdminToastItem({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: (id: number) => void;
}) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.durationMs);
  const startedAtRef = useRef(0);

  useEffect(() => {
    if (paused) {
      return;
    }

    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, remainingRef.current);

    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - startedAtRef.current),
      );
    };
  }, [paused, onDismiss, toast.id]);

  const action = toast.action;

  return (
    <div
      role={toast.kind === "error" ? "alert" : "status"}
      aria-live={toast.kind === "error" ? "assertive" : "polite"}
      className={`zf-admin-toast zf-admin-toast--${toast.kind}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
    >
      <span className="zf-admin-toast__icon" aria-hidden="true">
        {toast.kind === "error" ? (
          <svg viewBox="0 0 20 20" fill="none" width="20" height="20">
            <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M10 6v4.5M10 13.5v.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        ) : toast.kind === "info" ? (
          <svg viewBox="0 0 20 20" fill="none" width="20" height="20">
            <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M10 9v5M10 6.5v.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <svg viewBox="0 0 20 20" fill="none" width="20" height="20">
            <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="m6.5 10.2 2.2 2.2 4.8-4.8"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      <p className="zf-admin-toast__message">{toast.message}</p>
      <div className="zf-admin-toast__actions">
        {action ? (
          <button
            type="button"
            onClick={() => {
              onDismiss(toast.id);
              void action.onClick();
            }}
            aria-label={`${action.label}: ${toast.message}`}
            className="zf-admin-toast__action"
          >
            {action.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label="Dismiss message"
          className="zf-admin-toast__close"
        >
          Close
        </button>
      </div>
    </div>
  );
}
