export function applyItemPatch<T extends { id: string }>(
  items: readonly T[],
  id: string,
  patch: Partial<T>,
): T[] {
  return items.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export function restoreItemSnapshot<T extends { id: string }>(
  items: readonly T[],
  snapshot: T,
): T[] {
  return items.map((item) => (item.id === snapshot.id ? snapshot : item));
}

export function insertItemAt<T>(
  items: readonly T[],
  item: T,
  index: number,
): T[] {
  const next = [...items];
  const safeIndex = Number.isFinite(index)
    ? Math.max(0, Math.min(Math.trunc(index), next.length))
    : 0;

  next.splice(safeIndex, 0, item);

  return next;
}
