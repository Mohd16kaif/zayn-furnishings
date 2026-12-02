export const SKELETON_DELAY_MS = 300;

/**
 * Skeleton visibility rule: a loading placeholder only appears once loading
 * has lasted at least `delayMs`, so fast loads never flash a skeleton.
 */
export function isDelayedVisible(
  active: boolean,
  elapsedMs: number,
  delayMs: number = SKELETON_DELAY_MS,
): boolean {
  return active && elapsedMs >= delayMs;
}
