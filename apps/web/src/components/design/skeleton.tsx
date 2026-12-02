"use client";

import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { SKELETON_DELAY_MS } from "@/lib/delayedVisibility";

export function useDelayedVisible(
  active: boolean,
  delayMs: number = SKELETON_DELAY_MS,
): boolean {
  const cycle = useMemo(
    () => Symbol(`skeleton-${active ? "active" : "inactive"}`),
    [active],
  );
  const [visibleCycle, setVisibleCycle] = useState<symbol | null>(null);

  useEffect(() => {
    if (!active || delayMs <= 0) {
      return;
    }

    const timer = window.setTimeout(
      () => setVisibleCycle(cycle),
      delayMs,
    );

    return () => window.clearTimeout(timer);
  }, [active, delayMs, cycle]);

  return active && (delayMs <= 0 || visibleCycle === cycle);
}

export function Skeleton({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden="true"
      className={
        className ?? "rounded bg-stone-200 motion-safe:animate-pulse"
      }
      style={style}
    />
  );
}

export function SkeletonRegion({
  active,
  label,
  className,
  children,
}: {
  active: boolean;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const visible = useDelayedVisible(active);

  return (
    <div aria-busy={active} aria-live="polite" className={className}>
      {visible ? children : null}
      {active ? <span className="sr-only">{label}</span> : null}
    </div>
  );
}
