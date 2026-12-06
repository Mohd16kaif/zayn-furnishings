"use client";

import { useId, type ReactNode } from "react";
import { AdminDialog } from "@/components/admin/admin-dialog";

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const descriptionId = useId();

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
            data-autofocus
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50"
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
    </AdminDialog>
  );
}
