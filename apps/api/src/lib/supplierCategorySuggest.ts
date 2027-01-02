import { normalizeHeader } from "@zayn/shared";

export type SuggestableCategory = {
  id: string;
  name: string;
  slug: string;
};

type CategoryLookup = Map<string, string>;

const NAME_BASED_CATEGORY_KEYS = new Set([
  "newarrival",
  "newarrivals",
  "specialty",
  "specialties",
  "specialtyitems",
]);

function singularizeWord(word: string): string {
  if (/ies$/i.test(word) && word.length > 3) {
    return `${word.slice(0, -3)}y`;
  }

  if (/(?:ches|shes|sses|xes)$/i.test(word)) {
    return word.slice(0, -2);
  }

  if (/s$/i.test(word) && !/ss$/i.test(word) && word.length > 1) {
    return word.slice(0, -1);
  }

  return word;
}

function phraseWords(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singularizeWord);
}

function phraseKey(value: string): string {
  return phraseWords(value).join("");
}

function buildCategoryLookup(categories: SuggestableCategory[]): CategoryLookup {
  const lookup: CategoryLookup = new Map();

  for (const category of categories) {
    for (const value of [category.slug, category.name]) {
      const normalized = normalizeHeader(value);
      const singular = phraseKey(value);

      if (normalized && !lookup.has(normalized)) {
        lookup.set(normalized, category.id);
      }

      if (singular && !lookup.has(singular)) {
        lookup.set(singular, category.id);
      }
    }
  }

  return lookup;
}

function resolveCategory(
  lookup: CategoryLookup,
  target: string,
): string | null {
  const normalized = normalizeHeader(target);

  if (normalized && lookup.has(normalized)) {
    return lookup.get(normalized) ?? null;
  }

  const singular = phraseKey(target);

  return singular ? lookup.get(singular) ?? null : null;
}

function hasWord(words: string[], word: string): boolean {
  return words.includes(singularizeWord(word.toLowerCase()));
}

function hasPhrase(words: string[], phrase: string): boolean {
  const target = phraseWords(phrase);

  if (target.length === 0) {
    return false;
  }

  for (let index = 0; index <= words.length - target.length; index += 1) {
    let matched = true;

    for (let offset = 0; offset < target.length; offset += 1) {
      if (words[index + offset] !== target[offset]) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return true;
    }
  }

  return false;
}

function hasCode(text: string, code: string): boolean {
  return new RegExp(`(?<![a-z])${code}(?![a-z])`, "i").test(text);
}

export function isNameBasedSupplierCategory(value: string): boolean {
  const parts = String(value ?? "")
    .split(">")
    .map((part) => normalizeHeader(part))
    .filter(Boolean);
  const meaningful = parts.filter((part) => part !== "home");

  return (
    meaningful.length > 0 &&
    meaningful.every((part) => NAME_BASED_CATEGORY_KEYS.has(part))
  );
}

export function suggestCategoryForSupplierCategory(
  value: string,
  categories: SuggestableCategory[],
): string | null {
  const text = String(value ?? "").trim();

  if (!text || isNameBasedSupplierCategory(text)) {
    return null;
  }

  const lookup = buildCategoryLookup(categories);
  const pathParts = text
    .split(">")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => normalizeHeader(part) !== "home");
  const leaf = pathParts[pathParts.length - 1] ?? text;
  const words = pathParts.flatMap(phraseWords);
  const has = (word: string) => hasWord(words, word);
  const hasP = (phrase: string) => hasPhrase(words, phrase);
  const resolve = (slug: string) => resolveCategory(lookup, slug);

  if (has("youth")) {
    if (
      has("bed") ||
      has("bedroom") ||
      has("bedframe") ||
      has("crib")
    ) {
      return resolve("kids-bedroom");
    }

    return resolve("kids-furniture");
  }

  if (has("kid") || has("child") || has("children")) {
    if (has("bed") || has("bedroom") || has("bedframe") || has("crib")) {
      return resolve("kids-bedroom");
    }

    if (has("furniture")) {
      return resolve("kids-furniture");
    }
  }

  if (has("sectional") || has("sec")) {
    return resolve("sectionals");
  }

  if (has("armless")) {
    return resolve("sectionals");
  }

  if (has("corner") && !has("table") && !has("tv") && !has("stand")) {
    return resolve("sectionals");
  }

  if (hasP("end chair") && has("reclining")) {
    return resolve("sectionals");
  }

  if (
    has("recliner") ||
    has("reclining") ||
    (has("lift") && has("chair"))
  ) {
    return resolve("reclining-furniture");
  }

  if (has("sleeper") && (has("sofa") || has("couch"))) {
    return resolve("sleeper-sofas");
  }

  if (
    (has("sofa") || has("couch")) &&
    (has("loveseat") || hasP("love seat") || has("love"))
  ) {
    return resolve("living-room-sets");
  }

  if (has("bed") || has("bedframe") || hasP("bed frame")) {
    return resolve("beds");
  }

  if (has("chest")) {
    return resolve("bedroom-storage");
  }

  if (has("dresser") && has("mirror")) {
    return resolve("dressers");
  }

  if (has("dresser")) {
    return resolve("dressers");
  }

  if (has("mirror")) {
    return resolve("mirrors");
  }

  if (
    has("dinette") ||
    hasP("dining set") ||
    hasP("dining collection") ||
    hasP("counter height set") ||
    (has("dining") && (has("set") || has("collection")))
  ) {
    return resolve("dining-sets");
  }

  if (
    (has("counter") && (has("chair") || has("stool"))) ||
    (has("bar") && (has("stool") || has("chair")))
  ) {
    return resolve("bar-stools");
  }

  if (
    has("bar") &&
    (has("table") || has("collection") || has("furniture"))
  ) {
    return resolve("bar-furniture");
  }

  const hasCoffee = has("coffee") || has("cocktail");
  const hasEndTable =
    hasP("end table") ||
    hasP("sofa table") ||
    hasP("console table") ||
    hasP("side table") ||
    has("console");

  if (hasCoffee && hasEndTable) {
    return null;
  }

  if (hasCoffee) {
    return resolve("coffee-tables");
  }

  if (hasEndTable) {
    return resolve("end-tables");
  }

  if (
    has("server") ||
    has("buffet") ||
    has("sideboard") ||
    (has("china") && has("cabinet"))
  ) {
    return resolve("buffets-and-sideboards");
  }

  if (has("extendable") && has("table")) {
    return resolve("extendable-tables");
  }

  if (has("dining") && has("table")) {
    return resolve("dining-tables");
  }

  if (has("dining") && has("chair")) {
    return resolve("dining-chairs");
  }

  if (has("dining") && has("bench")) {
    return resolve("dining-benches");
  }

  if (has("loveseat") || hasP("love seat") || (has("love") && has("seat"))) {
    return resolve("loveseats");
  }

  if (has("sofa") || has("couch")) {
    return resolve("sofas");
  }

  if ((has("accent") && has("chair")) || has("lounger")) {
    return resolve("accent-chairs");
  }

  if (has("nightstand") || hasP("night stand")) {
    return resolve("nightstands");
  }

  if (has("headboard")) {
    return resolve("headboards");
  }

  if (has("vanity")) {
    return resolve("bedroom-vanities");
  }

  if (has("bedroom") && (has("set") || has("collection"))) {
    return resolve("bedroom-sets");
  }

  if ((has("tv") && has("stand")) || (has("entertainment") && has("unit"))) {
    return resolve("tv-stands");
  }

  if (has("ottoman")) {
    return resolve("ottomans");
  }

  if (has("office") && has("chair")) {
    return resolve("office-chairs");
  }

  if (has("desk")) {
    return resolve("desks");
  }

  if (has("bookcase") || has("bookshelf")) {
    return resolve("bookcases");
  }

  const leafSingular = phraseKey(leaf);

  if (leafSingular && lookup.has(leafSingular)) {
    return lookup.get(leafSingular) ?? null;
  }

  const leafNormalized = normalizeHeader(leaf);

  if (leafNormalized && lookup.has(leafNormalized)) {
    return lookup.get(leafNormalized) ?? null;
  }

  return null;
}

function matchesTableSetName(name: string): boolean {
  const lower = name.toLowerCase();

  return (
    /(?<![a-z])tb\s*\+\s*\d+\s*[sa](?![a-z0-9])/i.test(lower) ||
    /\bdinette\b/i.test(lower) ||
    /\bdining(?:\s+room)?\s+(?:[\w-]+\s+){0,2}sets?\b/i.test(lower) ||
    /\bcounter[\s_-]*height[\s_-]+sets?\b/i.test(lower)
  );
}

export function suggestCategoryFromProductName(
  name: string,
  categories: SuggestableCategory[],
): string | null {
  const text = String(name ?? "").trim();

  if (!text) {
    return null;
  }

  const lookup = buildCategoryLookup(categories);
  const lower = text.toLowerCase();
  const words = phraseWords(text);
  const has = (word: string) => hasWord(words, word);
  const hasP = (phrase: string) => hasPhrase(words, phrase);
  const code = (token: string) => hasCode(lower, token);
  const resolve = (slug: string) => resolveCategory(lookup, slug);

  if (matchesTableSetName(text)) {
    return resolve("dining-sets");
  }

  const hasBedroomPiece =
    ["ns", "dr", "mr", "ch"].some((token) => code(token)) ||
    has("nightstand") ||
    has("dresser") ||
    has("mirror") ||
    has("chest");
  const hasBedSize =
    ["qb", "kb", "tb"].some((token) => code(token)) ||
    (code("full") && !/\bfull[\s-]+length\b/i.test(lower)) ||
    ((has("queen") || has("king") || has("twin") || has("full")) &&
      has("bed"));

  if (hasBedroomPiece && hasBedSize) {
    return resolve("bedroom-sets");
  }

  if (hasP("bedroom set") || hasP("bedroom collection")) {
    return resolve("bedroom-sets");
  }

  if (has("sectional") || code("sec")) {
    return resolve("sectionals");
  }

  if (has("armless")) {
    return resolve("sectionals");
  }

  if (has("corner") && !has("table") && !has("tv") && !has("stand")) {
    return resolve("sectionals");
  }

  if (has("console")) {
    if (
      !has("table") &&
      !has("sofa") &&
      !has("loveseat") &&
      !has("recliner") &&
      !has("reclining") &&
      !has("tv") &&
      !has("stand")
    ) {
      return resolve("sectionals");
    }
  }

  if (
    hasP("end chair") &&
    (has("reclining") ||
      has("sectional") ||
      has("corner") ||
      has("armless") ||
      has("console"))
  ) {
    return resolve("sectionals");
  }

  const hasSofa = has("sofa") || has("couch");
  const hasLove = has("loveseat") || hasP("love seat") || has("love");

  if (
    hasSofa &&
    hasLove &&
    !has("recliner") &&
    !has("reclining")
  ) {
    return resolve("living-room-sets");
  }

  if (
    has("recliner") ||
    has("reclining") ||
    (has("lift") && has("chair"))
  ) {
    return resolve("reclining-furniture");
  }

  if (has("sleeper") && hasSofa) {
    return resolve("sleeper-sofas");
  }

  const hasEndTable =
    hasP("end table") ||
    hasP("sofa table") ||
    hasP("console table") ||
    hasP("side table");
  const hasCoffee = has("coffee") || has("cocktail");

  if (hasEndTable && !hasCoffee) {
    return resolve("end-tables");
  }

  if (hasCoffee) {
    return resolve("coffee-tables");
  }

  if (hasEndTable) {
    return resolve("end-tables");
  }

  if (has("extendable") && has("table")) {
    return resolve("extendable-tables");
  }

  if (has("dining") && has("table")) {
    return resolve("dining-tables");
  }

  if (has("dining") && has("chair")) {
    return resolve("dining-chairs");
  }

  if (has("dining") && has("bench")) {
    return resolve("dining-benches");
  }

  if (
    (has("counter") && (has("chair") || has("stool"))) ||
    (has("bar") && (has("stool") || has("chair")))
  ) {
    return resolve("bar-stools");
  }

  if (has("bar") && (has("table") || has("furniture"))) {
    return resolve("bar-furniture");
  }

  if (
    has("buffet") ||
    has("sideboard") ||
    has("server") ||
    (has("china") && has("cabinet"))
  ) {
    return resolve("buffets-and-sideboards");
  }

  if ((has("office") && has("chair")) || (has("desk") && has("chair"))) {
    return resolve("office-chairs");
  }

  if (
    (has("accent") && has("chair")) ||
    (has("swivel") && has("chair")) ||
    (has("lounge") && has("chair"))
  ) {
    return resolve("accent-chairs");
  }

  if (has("chair")) {
    return resolve("accent-chairs");
  }

  if (has("nightstand") || hasP("night stand")) {
    return resolve("nightstands");
  }

  if (has("dresser") && has("mirror")) {
    return resolve("dressers");
  }

  if (has("dresser")) {
    return resolve("dressers");
  }

  if (has("mirror")) {
    return resolve("mirrors");
  }

  if (has("chest")) {
    return resolve("bedroom-storage");
  }

  if (has("bed") || has("bedframe") || hasP("bed frame")) {
    return resolve("beds");
  }

  if (has("headboard")) {
    return resolve("headboards");
  }

  if (has("ottoman")) {
    return resolve("ottomans");
  }

  if ((has("tv") && has("stand")) || (has("entertainment") && has("unit"))) {
    return resolve("tv-stands");
  }

  if (has("vanity")) {
    return resolve("bedroom-vanities");
  }

  if (has("desk")) {
    return resolve("desks");
  }

  if (has("bookcase") || has("bookshelf")) {
    return resolve("bookcases");
  }

  if (has("loveseat") || hasP("love seat")) {
    return resolve("loveseats");
  }

  if (has("sofa") || has("couch")) {
    return resolve("sofas");
  }

  if (has("rug") && !has("table")) {
    return resolve("area-rugs");
  }

  return null;
}
