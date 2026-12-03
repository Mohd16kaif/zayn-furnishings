export const SKIPPED_PRICE_DISPLAY = "—";

type PriceChangeDisplayRow = {
  status: string;
  new_price_cents: number;
  new_sale_price_cents: number | null;
};

/**
 * A preview row is only "new price" when it will actually change. Blocked and
 * unchanged rows may carry a negative or otherwise meaningless computed amount,
 * so the table must never show that number.
 */
export function newPriceDisplay(row: PriceChangeDisplayRow): string {
  return row.status === "ok"
    ? formatCents(row.new_price_cents)
    : SKIPPED_PRICE_DISPLAY;
}

export function newSalePriceDisplay(
  row: PriceChangeDisplayRow,
): string | null {
  if (row.status !== "ok" || row.new_sale_price_cents === null) {
    return null;
  }

  return formatCents(row.new_sale_price_cents);
}

export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) {
    return "";
  }

  const rounded = Math.round(cents);
  const sign = rounded < 0 ? "-" : "";
  const absolute = Math.abs(rounded);
  const dollars = Math.floor(absolute / 100);
  const remainder = (absolute % 100).toString().padStart(2, "0");

  return `${sign}$${dollars.toLocaleString("en-US")}.${remainder}`;
}

export function centsToDollarInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) {
    return "";
  }

  const rounded = Math.round(cents);
  const sign = rounded < 0 ? "-" : "";
  const absolute = Math.abs(rounded);
  const dollars = Math.floor(absolute / 100);
  const remainder = (absolute % 100).toString().padStart(2, "0");

  return `${sign}${dollars}.${remainder}`;
}

export function dollarsToCents(value: string): number | null {
  const trimmed = value.trim().replace(/[$,]/g, "");

  if (!trimmed) {
    return null;
  }

  const parsed = Number(trimmed);

  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }

  return Math.round(parsed * 100);
}
