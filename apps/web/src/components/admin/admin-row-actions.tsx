import type { ReactNode } from "react";

export const ADMIN_ROW_ACTIONS_GRID = "grid grid-cols-2 gap-2";
export const ADMIN_ROW_ACTIONS_WRAP = "flex flex-wrap items-center gap-2";

export const adminRowActionButtonClass =
  "flex min-h-11 items-center justify-center rounded-lg border border-stone-300 px-2 py-1.5 text-center text-xs font-medium leading-tight text-stone-700 hover:bg-stone-100";

export const adminRowActionDangerClass =
  "flex min-h-11 items-center justify-center rounded-lg border border-red-200 px-2 py-1.5 text-center text-xs font-medium leading-tight text-red-700 hover:bg-red-50";

export const adminRowActionDisabledClass =
  "disabled:cursor-not-allowed disabled:opacity-40";

export const adminRowActionWrapButtonClass =
  "rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100";

export const adminRowActionWrapDangerClass =
  "rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50";

export function AdminRowActions({
  layout = "grid",
  className = "",
  children,
}: {
  layout?: "grid" | "wrap";
  className?: string;
  children: ReactNode;
}) {
  const base =
    layout === "wrap" ? ADMIN_ROW_ACTIONS_WRAP : ADMIN_ROW_ACTIONS_GRID;

  return (
    <div className={className ? `${base} ${className}` : base}>
      {children}
    </div>
  );
}
