"use client";

import { useId, useState, type ReactNode } from "react";
import { AdminDialog } from "@/components/admin/admin-dialog";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  typedConfirmation?: {
    word: string;
    label: string;
    hint?: string;
  };
  confirmTone?: "danger" | "primary";
  onConfirm: () => void;
  onCancel: () => void;
};

function ConfirmDialogContent({
  open,
  title,
  description,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  busy = false,
  typedConfirmation,
  confirmTone = "danger",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const descriptionId = useId();
  const inputId = useId();
  const [typed, setTyped] = useState("");
  const typedOk =
    !typedConfirmation || typed.trim() === typedConfirmation.word;
  const confirmClass =
    confirmTone === "primary"
      ? "bg-stone-900 hover:bg-stone-700 focus-visible:outline-stone-900"
      : "bg-red-600 hover:bg-red-700 focus-visible:outline-red-600";

  return (
    <AdminDialog
      open={open}
      onClose={onCancel}
      title={title}
      role="alertdialog"
      descriptionId={descriptionId}
      maxWidth={448}
      closeOnBackdrop
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            data-autofocus={typedConfirmation ? undefined : true}
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy || !typedOk}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${confirmClass}`}
          >
            {busy ? "Working..." : confirmLabel}
          </button>
        </>
      }
    >
      <div
        id={descriptionId}
        className="text-sm leading-6 text-stone-600"
      >
        {description}
      </div>
      {typedConfirmation ? (
        <div className="mt-4">
          <label
            htmlFor={inputId}
            className="block text-xs font-medium uppercase tracking-wide text-stone-500"
          >
            {typedConfirmation.label}
          </label>
          <input
            id={inputId}
            type="text"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            data-autofocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10"
          />
          {typedConfirmation.hint ? (
            <p className="mt-1 text-xs leading-5 text-stone-500">
              {typedConfirmation.hint}
            </p>
          ) : null}
        </div>
      ) : null}
    </AdminDialog>
  );
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  if (!props.open) {
    return null;
  }

  return <ConfirmDialogContent {...props} />;
}
