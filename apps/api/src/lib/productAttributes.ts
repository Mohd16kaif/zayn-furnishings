export type ProductAttributeKind = "material" | "color";

// Supplier values store several items in one string. Materials are
// comma-separated ("Chip Board,Glass,LVL,MDF,Rubberwood"). Colors also use
// slashes for some pairs ("Grey/Black"); materials do not, and the only
// material value containing a slash is the placeholder "N/A".
const ATTRIBUTE_SPLIT_PATTERNS: Record<ProductAttributeKind, RegExp> = {
  material: /,/,
  color: /[,/]/,
};

export function normalizeProductAttributeItem(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

export function splitProductAttributeValue(
  value: string,
  kind: ProductAttributeKind,
): string[] {
  const seen = new Set<string>();
  const items: string[] = [];

  for (const part of value.split(ATTRIBUTE_SPLIT_PATTERNS[kind])) {
    const item = part.replace(/\s+/g, " ").trim();

    if (!item) {
      continue;
    }

    const key = item.toLowerCase();

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    items.push(item);
  }

  return items;
}

/** Old URLs can still carry one raw stored value, so treat it as its items. */
export function parseProductAttributeQuery(
  value: string,
  kind: ProductAttributeKind,
): string[] {
  return splitProductAttributeValue(value, kind);
}

export function productAttributeMatches(
  storedValue: string | null | undefined,
  selectedItem: string,
  kind: ProductAttributeKind,
): boolean {
  const selected = normalizeProductAttributeItem(selectedItem);

  if (!storedValue || !selected) {
    return false;
  }

  return splitProductAttributeValue(storedValue, kind).some(
    (item) => normalizeProductAttributeItem(item) === selected,
  );
}

function titleCase(value: string): string {
  return value.replace(
    /\S+/g,
    (word) => word.charAt(0).toUpperCase() + word.slice(1),
  );
}

/**
 * One label per item across all stored values, case-insensitively merged.
 * The most common casing wins; a tie falls back to Title Case.
 */
export function buildProductAttributeFacets(
  values: Iterable<string | null | undefined>,
  kind: ProductAttributeKind,
): string[] {
  const casingsByItem = new Map<string, Map<string, number>>();

  for (const value of values) {
    if (!value) {
      continue;
    }

    for (const item of splitProductAttributeValue(value, kind)) {
      const key = item.toLowerCase();
      const casings = casingsByItem.get(key) ?? new Map<string, number>();
      casings.set(item, (casings.get(item) ?? 0) + 1);
      casingsByItem.set(key, casings);
    }
  }

  const labels: string[] = [];

  for (const [key, casings] of casingsByItem) {
    let bestLabel: string | null = null;
    let bestCount = 0;
    let tied = false;

    for (const [label, count] of casings) {
      if (count > bestCount) {
        bestLabel = label;
        bestCount = count;
        tied = false;
      } else if (count === bestCount) {
        tied = true;
      }
    }

    labels.push(!tied && bestLabel ? bestLabel : titleCase(key));
  }

  return labels.sort(
    (a, b) =>
      a.localeCompare(b, "en", { sensitivity: "base" }) ||
      a.localeCompare(b, "en"),
  );
}
