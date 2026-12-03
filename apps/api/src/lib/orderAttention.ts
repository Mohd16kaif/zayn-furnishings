export const STALE_PENDING_AFTER_MS = 24 * 60 * 60 * 1000;

export function stalePendingCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - STALE_PENDING_AFTER_MS);
}

export const DELIVERY_UNSCHEDULED_ORDER_STATUSES = [
  "paid",
  "processing",
] as const;

export const TAX_PENDING_ORDER_STATUSES = [
  "paid",
  "processing",
  "out_for_delivery",
  "delivered",
  "partially_refunded",
] as const;
