"use client";

import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const dialogStack: symbol[] = [];
let bodyLockCount = 0;
let bodyOverflowBeforeLock = "";

function lockBodyScroll(): void {
  if (bodyLockCount === 0) {
    bodyOverflowBeforeLock = document.body.style.overflow;
  }

  bodyLockCount += 1;
  document.body.style.overflow = "hidden";
}

function unlockBodyScroll(): void {
  bodyLockCount = Math.max(0, bodyLockCount - 1);

  if (bodyLockCount === 0) {
    document.body.style.overflow = bodyOverflowBeforeLock;
  }
}

function visibleFocusable(dialog: HTMLDivElement | null): HTMLElement[] {
  if (!dialog) {
    return [];
  }

  return Array.from(
    dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter((element) => element.getClientRects().length > 0);
}

export function useAdminDialogA11y({
  open,
  onClose,
  canClose = true,
  dialogRef,
}: {
  open: boolean;
  onClose: () => void;
  canClose?: boolean;
  dialogRef: RefObject<HTMLDivElement | null>;
}): void {
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    canCloseRef.current = canClose;
  }, [canClose]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const dialog = dialogRef.current;
    const stackId = Symbol("admin-dialog");

    dialogStack.push(stackId);
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    lockBodyScroll();

    const autofocus = dialog?.querySelector<HTMLElement>("[data-autofocus]");
    const initial = autofocus ?? visibleFocusable(dialog)[0] ?? dialog;
    initial?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (dialogStack[dialogStack.length - 1] !== stackId) {
        return;
      }

      if (event.key === "Escape") {
        if (canCloseRef.current) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const focusable = visibleFocusable(dialog);

      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const inside =
        active instanceof HTMLElement && Boolean(dialog?.contains(active));

      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus();
        }
        return;
      }

      if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const index = dialogStack.indexOf(stackId);

      if (index !== -1) {
        dialogStack.splice(index, 1);
      }

      unlockBodyScroll();
      previouslyFocused.current?.focus();
      previouslyFocused.current = null;
    };
  }, [open, dialogRef]);
}

export function AdminDialog({
  open,
  onClose,
  title,
  headerExtra,
  role = "dialog",
  descriptionId,
  children,
  footer,
  maxWidth = 720,
  bodyClassName = "",
  closeOnBackdrop = false,
  canClose = true,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  headerExtra?: ReactNode;
  role?: "dialog" | "alertdialog";
  descriptionId?: string;
  children: ReactNode;
  footer: ReactNode;
  maxWidth?: number;
  bodyClassName?: string;
  closeOnBackdrop?: boolean;
  canClose?: boolean;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const generatedId = useId();
  const titleId = `zf-admin-dialog-title-${generatedId}`;

  useAdminDialogA11y({ open, onClose, canClose, dialogRef });

  if (!open) {
    return null;
  }

  return (
    <div
      className="zf-admin-dialog-overlay"
      onMouseDown={(event) => {
        if (
          closeOnBackdrop &&
          canClose &&
          event.target === event.currentTarget
        ) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="zf-admin-dialog outline-none"
        style={{ maxWidth }}
      >
        <div className="zf-admin-dialog__header">
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-lg font-semibold text-stone-900"
            >
              {title}
            </h2>
            {headerExtra}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={!canClose}
            className="rounded-lg border border-stone-300 px-3 py-1 text-sm text-stone-600 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Close
          </button>
        </div>
        <div className={`zf-admin-dialog__body ${bodyClassName}`}>
          {children}
        </div>
        <div className="zf-admin-dialog__footer">{footer}</div>
      </div>
    </div>
  );
}
