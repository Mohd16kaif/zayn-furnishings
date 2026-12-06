export const DEFAULT_FOCAL_X = 50;
export const DEFAULT_FOCAL_Y = 50;

export function clampFocal(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_FOCAL_X;
  }

  return Math.min(100, Math.max(0, Math.round(value)));
}

export function focalObjectPosition(
  x: number | null | undefined,
  y: number | null | undefined,
): string {
  return `${clampFocal(x)}% ${clampFocal(y)}%`;
}
