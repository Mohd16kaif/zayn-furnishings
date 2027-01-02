const TOKEN_EXPANSIONS: Readonly<Record<string, string>> = {
  PCRLS: "Power Console Reclining Loveseat",
  FPLC: "Fireplace",
  PRS: "Power Reclining Sofa",
  CRLS: "Console Reclining Loveseat",
  BRWN: "Brown",
  KBG: "King Bed Group",
  QBG: "Queen Bed Group",
  FBG: "Full Bed Group",
  TBG: "Twin Bed Group",
  PR: "Power Recliner",
  RS: "Reclining Sofa",
  R: "Recliner",
  PWR: "Power",
  CON: "Console",
  LS: "Loveseat",
  SPKR: "Speaker",
  DDT: "Drop-Down Table",
  EU: "Entertainment Unit",
  FP: "Fireplace",
  DWR: "Drawer",
  OTT: "Ottoman",
  RAF: "Right Arm Facing",
  SEC: "Sectional",
  CHS: "Chaise",
  REV: "Reversible",
  "W/O": "Without",
  "W/": "With",
  BLK: "Black",
  WHT: "White",
  GRY: "Grey",
  BRN: "Brown",
  DRK: "Dark",
  NAT: "Natural",
  CHAR: "Charcoal",
  DC: "Dining Chair",
  DT: "Dining Table",
  BS: "Bar Stool",
  BT: "Bar Table",
  NS: "Nightstand",
  DR: "Dresser",
  MR: "Mirror",
  CH: "Chest",
  QB: "Queen Bed",
  KB: "King Bed",
  FB: "Full Bed",
  TB: "Twin Bed",
  CT: "Coffee Table",
  ET: "End Table",
  PC: "Piece",
  LOVE: "Loveseat",
};

const TOKEN_KEYS = Object.keys(TOKEN_EXPANSIONS).sort(
  (left, right) => right.length - left.length,
);

const BOUNDARY_CHARACTERS = new Set(["+", "/", "-", "(", ")"]);

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  "accent-chairs": "Accent Chair",
  "bar-furniture": "Bar Furniture",
  "bar-stools": "Bar Stool",
  "bedroom-sets": "Bedroom Set",
  "bedroom-storage": "Bedroom Storage",
  "bedroom-vanities": "Bedroom Vanity",
  beds: "Bed",
  "buffets-and-sideboards": "Buffet and Sideboard",
  "coffee-tables": "Coffee Table",
  "dining-chairs": "Dining Chair",
  "dining-sets": "Dining Set",
  "dining-tables": "Dining Table",
  dressers: "Dresser",
  "end-tables": "End Table",
  "living-room-sets": "Living Room Set",
  mirrors: "Mirror",
  nightstands: "Nightstand",
  ottomans: "Ottoman",
  "reclining-furniture": "Reclining Furniture",
  sectionals: "Sectional",
  "sleeper-sofas": "Sleeper Sofa",
  "tv-stands": "TV Stand",
};

const COLOR_WORDS = new Set([
  "beige",
  "black",
  "blue",
  "brown",
  "brushed",
  "cappuccino",
  "charcoal",
  "chrome",
  "clear",
  "cool",
  "cream",
  "dark",
  "espresso",
  "gold",
  "gray",
  "green",
  "grey",
  "honey",
  "ivory",
  "java",
  "light",
  "lava",
  "merlot",
  "metallic",
  "mink",
  "natural",
  "navy",
  "nickel",
  "oak",
  "orange",
  "pink",
  "purple",
  "red",
  "silver",
  "tan",
  "taupe",
  "warm",
  "walnut",
  "white",
  "yellow",
]);

const TEXT_CODE_SOURCE =
  "(?:[A-Z]{1,3}\\d{1,5}[A-Za-z0-9]*|\\d{4})";
const NAME_CODE_SOURCE =
  "(?:[A-Z]{1,3}\\d{1,5}[A-Za-z0-9]*|\\d{2,4}[A-Z](?![A-Za-z])|\\d{4})";
const TEXT_CODE_PATTERN = new RegExp(
  `(?<![A-Za-z0-9])${TEXT_CODE_SOURCE}(?![A-Za-z0-9])`,
  "g",
);
const NAME_CODE_PATTERN = new RegExp(
  `(?<![A-Za-z0-9])${NAME_CODE_SOURCE}(?![A-Za-z0-9])`,
  "g",
);
const INCLUDES_LIST_PATTERN =
  /\s*Includes:\s*[\s\S]*?\bx\s+\d+\b[\s\S]*$/;
const VERB_AFTER_CODE =
  "(?:features|transforms|offers|brings|combines|delivers|provides|includes|takes|uses|refuses|becomes|doesn['’]t|don['’]t|isn['’]t|aren['’]t|is|are|has|have|makes|pairs|creates|adds|serves|stands|remains|adjusts|showcases|works|helps|keeps|comes|goes|lets|gives|sets|builds|blends|defines|redefines|elevates|enhances|ensures|continues|expands|measures|fits|seats|sleeps|holds|stores|opens|converts|functions|allows|requires|needs|means|looks|feels|sounds|sits|runs|meets|supports|starts|appears|seems|presents|introduces|a|an)";
const ARTICLE_CODE_VERB_PATTERN = new RegExp(
  `\\b(The|the)\\s+${TEXT_CODE_SOURCE}(?=\\s+${VERB_AFTER_CODE}\\b)`,
  "g",
);
const ARTICLE_CODE_PREPOSITION_PATTERN = new RegExp(
  `\\b(The|the)\\s+${TEXT_CODE_SOURCE}(?=\\s+(?:from|by|with|for|in|on|at|of)\\b)`,
  "g",
);
const ARTICLE_CODE_PUNCTUATION_PATTERN = new RegExp(
  `\\b(The|the)\\s+${TEXT_CODE_SOURCE}(?=\\s*[,.;:!?])`,
  "g",
);

function isBoundary(value: string | undefined): boolean {
  return (
    value === undefined ||
    BOUNDARY_CHARACTERS.has(value) ||
    /\s/.test(value)
  );
}

function matchToken(
  input: string,
  index: number,
): { token: string; end: number } | null {
  for (const token of TOKEN_KEYS) {
    const end = index + token.length;

    if (end > input.length) {
      continue;
    }

    if (input.slice(index, end).toUpperCase() !== token) {
      continue;
    }

    if (token === "W/" || token === "W/O") {
      if (!isBoundary(input[index - 1])) {
        continue;
      }

      if (token === "W/O" && !isBoundary(input[end])) {
        continue;
      }

      return { token, end };
    }

    if (isBoundary(input[index - 1]) && isBoundary(input[end])) {
      return { token, end };
    }
  }

  return null;
}

function matchPieceCount(
  input: string,
  index: number,
): { end: number; count: string } | null {
  if (!isBoundary(input[index - 1]) || !/\d/.test(input[index] ?? "")) {
    return null;
  }

  const match = /^(\d+)[\s-]*PC(?![A-Za-z0-9])/i.exec(input.slice(index));

  if (!match) {
    return null;
  }

  return { count: match[1], end: index + match[0].length };
}

function cleanStrippedName(value: string): string {
  return value
    .replace(NAME_CODE_PATTERN, "")
    .replace(/^[\s/+-]+/, "")
    .replace(/(\s)[-]+(?=\S)/g, "$1")
    .replace(/[-+/\s]+$/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function hasMeaningfulNameText(value: string): boolean {
  const withoutStopWords = value.replace(
    /\b(?:and|or|the|with|of)\b/gi,
    "",
  );

  return /[A-Za-z]/.test(withoutStopWords);
}

function singularizeCategoryLabel(value: string): string {
  if (/ies$/i.test(value)) {
    return `${value.slice(0, -3)}y`;
  }

  if (/(?:ches|shes|sses|xes)$/i.test(value)) {
    return value.slice(0, -2);
  }

  if (/s$/i.test(value) && !/ss$/i.test(value)) {
    return value.slice(0, -1);
  }

  return value;
}

function categoryDisplayLabel(category?: string | null): string | null {
  const trimmed = category?.replace(/\s+/g, " ").trim();

  if (!trimmed) {
    return null;
  }

  const key = trimmed
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return CATEGORY_LABELS[key] ?? singularizeCategoryLabel(trimmed);
}

function isColorOrNumberColorName(value: string): boolean {
  const tokens = value
    .split(/[\s/&,-]+/)
    .map((token) => token.replace(/[^A-Za-z0-9]/g, ""))
    .filter((token) => token && !/^\d+$/.test(token));

  return (
    tokens.length > 0 &&
    tokens.every((token) => COLOR_WORDS.has(token.toLowerCase()))
  );
}

function rawNameShowsChairCount(name: string, count: string): boolean {
  const escapedCount = count.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const countToken = `(?<![A-Za-z0-9])${escapedCount}(?![A-Za-z0-9])`;
  const chairWord = new RegExp(
    `${countToken}\\s+(?:x\\s+)?(?:(?:dining|accent|office|side)\\s+)?chairs?\\b`,
    "i",
  );
  const chairCode = new RegExp(
    `${countToken}\\s+(?:x\\s+)?[A-Za-z]{1,4}\\d{1,5}[A-Za-z0-9]*DC(?![A-Za-z0-9])`,
    "i",
  );

  return chairWord.test(name) || chairCode.test(name);
}

const ATTACHED_SHORT_FORM_PATTERN =
  /\b([A-Z]{1,3}\d{1,5})(QB|KB|TB|NS|DR|MR|CH|PC|LOVE)\b/g;
const MARKER_PATTERN = /\(([^()]{1,30})\)/g;
const LEADING_MARKER_PATTERN =
  /^(?:\s*\(\s*\d+(?:\s*\/\s*\d+)?\s*\)\s*)+/;
const LINE_START_ONE_MARKER_PATTERN =
  /^[ \t]*\(1\)(?![0-9/])[ \t]*/gm;
const ROMAN_NUMERAL_PATTERN =
  /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
const SET_LIST_ONLY_TOKENS = new Set([
  "A",
  "S",
  "B",
  "QB",
  "KB",
  "TB",
  "NS",
  "DR",
  "MR",
  "CH",
  "LOVE",
  "PC",
  "FB",
  "DC",
  "DT",
  "BS",
  "BT",
  "CT",
  "ET",
  "LS",
  "RS",
  "PR",
  "FP",
  "EU",
  "OTT",
  "DWR",
  "RAF",
  "SEC",
  "CHS",
  "DDT",
  "SPKR",
  "CON",
  "PWR",
  "CRLS",
  "PRS",
  "PCRLS",
  "KBG",
  "QBG",
  "FBG",
  "TBG",
  "FPLC",
  "R",
  "REV",
]);
const SET_LIST_QUANTITY_CODE_PATTERN = /^\d+[SAB]$/i;
const SET_LIST_SEPARATOR_PATTERN =
  /\s*(?:[+,/;&]|\band\b)\s*/i;
const DEFAULT_SUPPLIER_BRANDS = [
  "Global Furniture USA",
  "Global Furniture",
  "Homelegance",
  "Furniture of America",
];
const ALLOWED_SHORT_TOKENS = new Set([
  "A",
  "AN",
  "AND",
  "ARE",
  "AS",
  "AT",
  "BOX",
  "BUT",
  "BY",
  "DID",
  "FOR",
  "GET",
  "HAD",
  "HAS",
  "HER",
  "HIM",
  "HIS",
  "HOW",
  "IN",
  "IS",
  "IT",
  "ITS",
  "LET",
  "MAN",
  "NO",
  "NOT",
  "NOW",
  "OF",
  "ON",
  "OR",
  "OUR",
  "OUT",
  "PUT",
  "SAY",
  "SEE",
  "SHE",
  "THE",
  "TO",
  "TOO",
  "UP",
  "USE",
  "WAS",
  "WAY",
  "WE",
  "WHO",
  "W",
  "O",
  "SET",
  "KIT",
  "NEW",
  "OLD",
  "ALL",
  "ANY",
  "ONE",
  "TWO",
  "SIX",
  "TEN",
  "TOP",
  "LOW",
  "MID",
  "BIG",
  "BAR",
  "BED",
  "END",
  "ARM",
  "TAN",
  "RED",
  "OAK",
  "ASH",
  "PU",
  "TV",
  "USB",
  "LED",
  "UV",
  "XL",
  "MDF",
  "USA",
  "INC",
  "LLC",
  "CAN",
  "HAS",
  "OFF",
  "OUT",
  "YES",
  "DRY",
  "WET",
  "SIT",
  "MAX",
  "MIN",
  "PRO",
  "SER",
]);

const RECOGNIZED_SHORT_TOKENS = new Set([
  ...Object.keys(TOKEN_EXPANSIONS),
  "TB",
  "PC",
  "LOVE",
  "S",
  "A",
  "B",
]);

const DESCRIPTION_SHORT_CODES: Readonly<Record<string, string>> = {
  QB: "Queen Bed",
  KB: "King Bed",
  NS: "Nightstand",
  DR: "Dresser",
  MR: "Mirror",
  CH: "Chest",
};

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function supplierBrandNames(supplierName?: string | null): string[] {
  const names = new Set(DEFAULT_SUPPLIER_BRANDS);
  const extra = supplierName?.replace(/\s+/g, " ").trim();

  if (extra) {
    names.add(extra);

    if (/^global furniture$/i.test(extra)) {
      names.add("Global Furniture USA");
    }
  }

  return [...names]
    .map((name) => name.trim())
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);
}

function stripSupplierBrands(
  value: string,
  supplierName?: string | null,
): string {
  let text = value;

  for (const name of supplierBrandNames(supplierName)) {
    const escaped = escapeRegExpLiteral(name);
    const withPreposition = new RegExp(
      `\\s+(?:by|from)\\s+${escaped}(?:\\s+USA)?(?![A-Za-z0-9])`,
      "gi",
    );
    const standalone = new RegExp(
      `(?<![A-Za-z0-9])${escaped}(?:\\s+USA)?(?![A-Za-z0-9])`,
      "gi",
    );

    text = text.replace(withPreposition, "").replace(standalone, " ");
  }

  return text;
}

function stripSkuMentions(value: string, sku?: string | null): string {
  const trimmed = sku?.trim();

  if (!trimmed) {
    return value;
  }

  const pattern = new RegExp(
    `(?<![A-Za-z0-9])${escapeRegExpLiteral(trimmed)}(?![A-Za-z0-9])`,
    "gi",
  );

  return value.replace(pattern, " ");
}

function separateAttachedShortForms(value: string): string {
  return value.replace(
    ATTACHED_SHORT_FORM_PATTERN,
    (_match, _model: string, suffix: string) => ` ${suffix} `,
  );
}

function hasTableSetContext(value: string): boolean {
  return (
    /(?<![a-z])tb\s*\+\s*\d+\s*[sa](?![a-z0-9])/i.test(value) ||
    /(?<![a-z])tb\s*\+\s*(?:\d+\s*)?[sab](?![a-z0-9])/i.test(value) ||
    /\bdinette\b/i.test(value) ||
    /\bdining(?:\s+room)?\s+(?:[\w-]+\s+){0,2}sets?\b/i.test(value) ||
    /\bcounter[\s_-]*height[\s_-]+sets?\b/i.test(value) ||
    /\b(?:dining|kitchen|pub|bar)\s+table\s+sets?\b/i.test(value) ||
    /\btable\s+sets?\b/i.test(value)
  );
}

function hasBedroomSetContext(value: string): boolean {
  return (
    /\b(?:nightstands?|night stands?|dressers?|mirrors?|chests?|bedroom|bed\s*frames?|bed\s*group|headboards?|bunk\s*beds?)\b/i.test(
      value,
    ) ||
    /(?<![A-Za-z])(?:NS|DR|MR|CH|QB|KB|FB)(?![A-Za-z])/.test(value)
  );
}

function resolveTbExpansion(value: string): string | null {
  const table = hasTableSetContext(value);
  const bedroom = hasBedroomSetContext(value);

  if (table && bedroom) {
    return /(?<![a-z])tb\s*\+\s*\d+\s*[sa](?![a-z0-9])/i.test(value)
      ? "Table"
      : null;
  }

  if (table) {
    return "Table";
  }

  if (bedroom) {
    return "Twin Bed";
  }

  return null;
}

function isCodeSeparator(value: string | undefined): boolean {
  return (
    value !== undefined &&
    ["+", "/", "&", ",", "|", ";"].includes(value)
  );
}

function previousNonSpace(value: string, index: number): string | undefined {
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    if (!/\s/.test(value[cursor] ?? "")) {
      return value[cursor];
    }
  }

  return undefined;
}

function nextNonSpace(value: string, index: number): string | undefined {
  for (let cursor = index; cursor < value.length; cursor += 1) {
    if (!/\s/.test(value[cursor] ?? "")) {
      return value[cursor];
    }
  }

  return undefined;
}

function isRomanNumeral(value: string): boolean {
  return value.length > 0 && ROMAN_NUMERAL_PATTERN.test(value);
}

function isUnclearMarkerContent(content: string): boolean {
  if (isRomanNumeral(content)) {
    return false;
  }

  return (
    /^\d+(?:\s*\/\s*\d+)?$/.test(content) ||
    /^[A-Z0-9]{1,2}(?:\s*\/\s*\d+)?$/.test(content)
  );
}

function stripLeadingNumericMarkers(value: string): string {
  return value.replace(LEADING_MARKER_PATTERN, "");
}

function stripLineStartQuantityMarkers(value: string): string {
  return value.replace(LINE_START_ONE_MARKER_PATTERN, "");
}

function collectMarkerIssues(value: string): string[] {
  const issues = new Set<string>();

  for (const match of value.matchAll(MARKER_PATTERN)) {
    const content = (match[1] ?? "").trim();

    if (isUnclearMarkerContent(content)) {
      issues.add(`Unclear marker "(${content})"`);
    }
  }

  return [...issues];
}

function collectUnknownCodeIssues(
  value: string,
  options: { flagSingleLetters: boolean },
): string[] {
  const masked = value.replace(MARKER_PATTERN, (match, content: string) =>
    isUnclearMarkerContent(content.trim()) ? " " : match,
  );
  const issues = new Set<string>();

  for (const token of masked.match(/[A-Za-z0-9]+/g) ?? []) {
    if (!/[A-Za-z]/.test(token)) {
      continue;
    }

    if (token !== token.toUpperCase()) {
      continue;
    }

    if (isRomanNumeral(token)) {
      continue;
    }

    if (!options.flagSingleLetters && token.length === 1) {
      continue;
    }

    if (token.length > 3) {
      continue;
    }

    if (/^\d+[A-Z]$/.test(token)) {
      continue;
    }

    if (RECOGNIZED_SHORT_TOKENS.has(token)) {
      continue;
    }

    if (ALLOWED_SHORT_TOKENS.has(token)) {
      continue;
    }

    issues.add(`Unknown code "${token}"`);
  }

  return [...issues];
}

function pieceLetterPhrase(letter: string): string {
  if (letter === "S") {
    return "Side Chair";
  }

  if (letter === "A") {
    return "Arm Chair";
  }

  return "Bench";
}

function pluralPiecePhrase(phrase: string, count?: string): string {
  if (count === "1") {
    return phrase;
  }

  if (phrase === "Bench") {
    return "Benches";
  }

  return `${phrase}s`;
}

function formatCountedPiece(
  count: string,
  letter: string,
  titleCase: boolean,
): string {
  const phrase = pluralPiecePhrase(pieceLetterPhrase(letter), count);

  return `${count} ${titleCase ? phrase : phrase.toUpperCase()}`;
}

function styleExpansion(expansion: string, titleCase: boolean): string {
  return titleCase ? expansion : expansion.toUpperCase();
}

type SetListDecodeContext = {
  contextText: string;
  titleCase: boolean;
};

function isSetListDecodableToken(token: string): boolean {
  const upper = token.toUpperCase();

  if (SET_LIST_QUANTITY_CODE_PATTERN.test(token)) {
    return true;
  }

  if (upper === "A" || upper === "S" || upper === "B") {
    return true;
  }

  return TOKEN_EXPANSIONS[upper] !== undefined;
}

function isSetListItemToken(token: string): boolean {
  return (
    /^[A-Za-z0-9]+$/.test(token) &&
    isSetListDecodableToken(token)
  );
}

function isRestrictedSetListToken(token: string): boolean {
  const upper = token.toUpperCase();

  return (
    SET_LIST_QUANTITY_CODE_PATTERN.test(token) ||
    SET_LIST_ONLY_TOKENS.has(upper)
  );
}

function decodeSetListToken(
  token: string,
  context: SetListDecodeContext,
): string {
  const upper = token.toUpperCase();
  const quantity = /^(\d+)([SAB])$/.exec(upper);

  if (quantity) {
    return formatCountedPiece(
      quantity[1],
      quantity[2],
      context.titleCase,
    );
  }

  if (upper === "A" || upper === "S" || upper === "B") {
    return styleExpansion(
      pieceLetterPhrase(upper),
      context.titleCase,
    );
  }

  if (upper === "TB") {
    const resolved = resolveTbExpansion(context.contextText);

    return resolved
      ? styleExpansion(resolved, context.titleCase)
      : token;
  }

  const expansion = TOKEN_EXPANSIONS[upper];

  return expansion
    ? styleExpansion(expansion, context.titleCase)
    : token;
}

function decodeSetListContent(
  content: string,
  context: SetListDecodeContext,
): string {
  return content.replace(/[A-Za-z0-9]+/g, (token) =>
    isSetListDecodableToken(token)
      ? decodeSetListToken(token, context)
      : token,
  );
}

function isSetListContent(content: string): boolean {
  const trimmed = content.trim();

  if (!trimmed) {
    return false;
  }

  const parts = trimmed
    .split(SET_LIST_SEPARATOR_PATTERN)
    .map((part) => part.trim())
    .filter(Boolean);

  return parts.length >= 2 && parts.every(isSetListItemToken);
}

function decodeParenthesizedSetLists(
  text: string,
  context: SetListDecodeContext,
): string {
  return text.replace(/\(([^()]*)\)/g, (match, content: string) =>
    isSetListContent(content)
      ? `(${decodeSetListContent(content, context)})`
      : match,
  );
}

function decodePlusSetLists(
  text: string,
  context: SetListDecodeContext,
): string {
  return text.replace(
    /(?<![A-Za-z0-9])([A-Za-z0-9]+(?:\s*\+\s*[A-Za-z0-9]+)+)(?![A-Za-z0-9])/g,
    (match) => {
      const parts = match.split(/\s*\+\s*/).map((part) => part.trim());

      if (parts.length < 2) {
        return match;
      }

      const allItems = parts.every(isSetListItemToken);
      const hasRestrictedMulti = parts.some(
        (part) =>
          isRestrictedSetListToken(part) && part.length >= 2,
      );

      if (!allItems && !hasRestrictedMulti) {
        return match;
      }

      if (!parts.some(isSetListDecodableToken)) {
        return match;
      }

      return parts
        .map((part) =>
          isSetListDecodableToken(part)
            ? decodeSetListToken(part, context)
            : part,
        )
        .join(" + ");
    },
  );
}

function decodeSetLists(
  text: string,
  context: SetListDecodeContext,
): string {
  return decodePlusSetLists(
    decodeParenthesizedSetLists(text, context),
    context,
  );
}

function nameScanResult(
  value: string,
  options: {
    collectIssues: boolean;
    strictContext: boolean;
    contextText: string;
  },
): { output: string; issues: string[] } {
  const issues = new Set<string>();
  const titleCase = /[a-z]/.test(value);
  let output = "";
  let index = 0;

  while (index < value.length) {
    const piece = matchPieceCount(value, index);

    if (piece) {
      output += `${piece.count}-${titleCase ? "Piece" : "PIECE"}`;
      index = piece.end;
      continue;
    }

    const char = value[index];
    const token = matchToken(value, index);

    if (token) {
      if (
        options.strictContext &&
        SET_LIST_ONLY_TOKENS.has(token.token)
      ) {
        if (token.token === "TB" && options.collectIssues) {
          issues.add('Unclear code "TB"');
        }

        output += value.slice(index, token.end);
        index = token.end;
        continue;
      }

      let expansion = TOKEN_EXPANSIONS[token.token];

      if (token.token === "TB") {
        const resolved = resolveTbExpansion(options.contextText);

        if (resolved) {
          expansion = resolved;
        } else if (options.strictContext) {
          if (options.collectIssues) {
            issues.add('Unclear code "TB"');
          }

          output += value.slice(index, token.end);
          index = token.end;
          continue;
        }
      }

      output += styleExpansion(expansion, titleCase);

      if (
        (token.token === "W/" || token.token === "W/O") &&
        value[token.end] !== undefined &&
        !/\s/.test(value[token.end])
      ) {
        output += " ";
      }

      index = token.end;
      continue;
    }

    output += char;
    index += 1;
  }

  return { output, issues: [...issues] };
}

function transformProductName(
  name: string,
  options: {
    category?: string | null;
    supplierName?: string | null;
    sku?: string | null;
    collectIssues: boolean;
    strictContext: boolean;
  },
): { value: string; issues: string[]; fallbackUsed: boolean } {
  if (!name) {
    return { value: "", issues: [], fallbackUsed: false };
  }

  const issues = new Set<string>();
  let working = stripLeadingNumericMarkers(name);

  working = stripSupplierBrands(working, options.supplierName);
  working = stripSkuMentions(working, options.sku);
  working = separateAttachedShortForms(working);

  const setListContextText = working;

  working = decodeSetLists(working, {
    contextText: setListContextText,
    titleCase: /[a-z]/.test(setListContextText),
  });

  if (options.collectIssues) {
    for (const issue of collectMarkerIssues(working)) {
      issues.add(issue);
    }
  }

  const stripped = cleanStrippedName(working);

  if (options.collectIssues && stripped) {
    for (const issue of collectUnknownCodeIssues(stripped, {
      flagSingleLetters: true,
    })) {
      issues.add(issue);
    }
  }

  if (!stripped) {
    const categoryLabel = categoryDisplayLabel(options.category);

    if (options.collectIssues) {
      issues.add("No readable words remain after removing codes");
    }

    return {
      value: categoryLabel ?? "Product",
      issues: [...issues],
      fallbackUsed: true,
    };
  }

  const scanned = nameScanResult(stripped, {
    collectIssues: options.collectIssues,
    strictContext: options.strictContext,
    contextText: working,
  });

  for (const issue of scanned.issues) {
    issues.add(issue);
  }

  const formatted = scanned.output
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s*\+\s*/g, " + ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s/+\-]+/, "")
    .replace(/[\s/+]+$/, "")
    .trim();
  const categoryLabel = categoryDisplayLabel(options.category);

  if (!hasMeaningfulNameText(formatted)) {
    if (options.collectIssues) {
      issues.add("No readable words remain after removing codes");
    }

    return {
      value: categoryLabel ?? "Product",
      issues: [...issues],
      fallbackUsed: true,
    };
  }

  if (categoryLabel && isColorOrNumberColorName(formatted)) {
    const leadingCount = /^(\d+)\s+(.+)$/.exec(formatted);

    if (leadingCount && rawNameShowsChairCount(name, leadingCount[1])) {
      const count = leadingCount[1];
      const chairLabel = count === "1" ? "Chair" : "Chairs";

      return {
        value: `${leadingCount[2]} ${categoryLabel} With ${count} ${chairLabel}`,
        issues: [...issues],
        fallbackUsed: false,
      };
    }

    return {
      value: `${formatted} ${categoryLabel}`,
      issues: [...issues],
      fallbackUsed: false,
    };
  }

  return { value: formatted, issues: [...issues], fallbackUsed: false };
}

function decodeDescriptionShortForms(
  value: string,
  issues: Set<string>,
  collectIssues: boolean,
  strictContext: boolean,
): string {
  const titleCase = /[a-z]/.test(value);
  let text = value;

  if (!strictContext) {
    const tbExpansion = resolveTbExpansion(value);

    text = text.replace(
      /(?<![A-Za-z0-9])TB(?![A-Za-z0-9])/gi,
      (match) => {
        if (tbExpansion) {
          return styleExpansion(tbExpansion, titleCase);
        }

        if (collectIssues) {
          issues.add('Unclear code "TB"');
        }

        return match;
      },
    );
  }

  text = text.replace(
    /(?<![A-Za-z0-9])(\d+)\s*[-]?\s*(PC|PCS)(?![A-Za-z0-9])/gi,
    (_match, count: string, unit: string) =>
      `${count}-${
        unit.toLowerCase() === "pcs"
          ? titleCase
            ? "pieces"
            : "PIECES"
          : titleCase
            ? "piece"
            : "PIECE"
      }`,
  );

  if (!strictContext) {
    text = text.replace(
      /(?<![A-Za-z0-9])(PC|PCS)(?![A-Za-z0-9])/g,
      (match) =>
        styleExpansion(
          match === "PCS" ? "Pieces" : "Piece",
          titleCase,
        ),
    );

    text = text.replace(
      /(?<![A-Za-z])(Love|LOVE)[\s-]+(Seat|SEAT|seat)(s?)(?![A-Za-z0-9])/g,
      (_match, _love: string, _seat: string, plural: string) =>
        styleExpansion(plural ? "Loveseats" : "Loveseat", titleCase),
    );

    text = text.replace(
      /(?<![A-Za-z0-9])(Love|LOVE)(?![A-Za-z0-9])/g,
      () => styleExpansion("Loveseat", titleCase),
    );

    text = text.replace(
      /(?<![A-Za-z0-9])(qb|kb|ns|dr|mr|ch)(?![A-Za-z0-9])/gi,
      (match, token: string, offset: number, full: string) => {
        const normalized = token.toUpperCase();
        const expansion = DESCRIPTION_SHORT_CODES[normalized];

        if (!expansion) {
          return match;
        }

        if (
          token.toLowerCase() === "dr" &&
          match !== "DR" &&
          full[offset + match.length] === "."
        ) {
          return match;
        }

        return styleExpansion(expansion, titleCase);
      },
    );

    text = text.replace(
      /(?<![A-Za-z0-9])(\d+)\s*([SAB])(?![A-Za-z0-9])/g,
      (_match, count: string, letter: string) =>
        `${count} ${
          titleCase
            ? pluralPiecePhrase(pieceLetterPhrase(letter), count)
            : pluralPiecePhrase(
                pieceLetterPhrase(letter),
                count,
              ).toUpperCase()
        }`,
    );

    text = text.replace(
      /(?<![A-Za-z0-9])([SAB])(?![A-Za-z0-9])/g,
      (match, letter: string, offset: number, full: string) => {
        const before = previousNonSpace(full, offset - 1);
        const after = nextNonSpace(full, offset + match.length);

        if (isCodeSeparator(before) || isCodeSeparator(after)) {
          const phrase = pieceLetterPhrase(letter);

          return titleCase ? phrase : phrase.toUpperCase();
        }

        return match;
      },
    );
  }

  return text;
}

function transformProductDescription(
  description: string,
  options: {
    supplierName?: string | null;
    sku?: string | null;
    collectIssues: boolean;
    strictContext?: boolean;
  },
): { value: string; issues: string[] } {
  if (!description) {
    return { value: "", issues: [] };
  }

  const issues = new Set<string>();
  const source = stripLeadingNumericMarkers(
    stripLineStartQuantityMarkers(description),
  );

  if (options.collectIssues) {
    for (const issue of collectMarkerIssues(source)) {
      issues.add(issue);
    }
  }

  let text = source.replace(INCLUDES_LIST_PATTERN, "");

  text = separateAttachedShortForms(text);
  text = stripSkuMentions(text, options.sku);

  const setListContextText = text;

  text = decodeSetLists(text, {
    contextText: setListContextText,
    titleCase: /[a-z]/.test(setListContextText),
  });
  text = text
    .replace(ARTICLE_CODE_PREPOSITION_PATTERN, (_match, article: string) =>
      article === "The" ? "The piece" : "the piece",
    )
    .replace(ARTICLE_CODE_VERB_PATTERN, (_match, article: string) =>
      article === "The" ? "It" : "it",
    )
    .replace(ARTICLE_CODE_PUNCTUATION_PATTERN, (_match, article: string) =>
      article === "The" ? "It" : "it",
    );

  text = text.replace(TEXT_CODE_PATTERN, "");
  text = stripSupplierBrands(text, options.supplierName);
  text = decodeDescriptionShortForms(
    text,
    issues,
    options.collectIssues,
    options.strictContext === true,
  );
  text = text
    .replace(/\bD\s+(?=Dining\b)/g, "")
    .replace(/\s*\+\s*/g, " + ")
    .replace(/\s+\/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (options.collectIssues && text) {
    for (const issue of collectUnknownCodeIssues(text, {
      flagSingleLetters: false,
    })) {
      issues.add(issue);
    }
  }

  if (options.collectIssues && source.trim() && !text) {
    issues.add("No readable words remain after removing codes");
  }

  return { value: text, issues: [...issues] };
}

export type CleanedProductText = {
  value: string;
  issues: string[];
};

export type ProductTextCleanupField =
  | "name"
  | "description"
  | "seo_title"
  | "seo_description"
  | "key_features";

export type ProductTextCleanupDetailed = {
  name: CleanedProductText;
  description: CleanedProductText | null;
  seoTitle: CleanedProductText | null;
  seoDescription: CleanedProductText | null;
  keyFeatures: CleanedProductText[] | null;
  reviewReasons: string[];
  changedFields: ProductTextCleanupField[];
};

export type CleanProductTextInput = {
  name: string;
  description?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  keyFeatures?: string[] | null;
  sku?: string | null;
  category?: string | null;
  supplierName?: string | null;
};

export function cleanProductName(
  name: string,
  options: {
    sku?: string | null;
    category?: string | null;
    supplierName?: string | null;
  } = {},
): CleanedProductText {
  const result = transformProductName(name, {
    ...options,
    collectIssues: true,
    strictContext: true,
  });

  return { value: result.value, issues: result.issues };
}

export function cleanProductDescription(
  description: string,
  options: {
    sku?: string | null;
    supplierName?: string | null;
  } = {},
): CleanedProductText {
  return transformProductDescription(description, {
    ...options,
    collectIssues: true,
    strictContext: true,
  });
}

function nullableCleanedText(
  input: string | null | undefined,
  cleaned: CleanedProductText,
): string | null {
  if (input === null || input === undefined) {
    return null;
  }

  return cleaned.value ? cleaned.value : null;
}

export function cleanProductText(
  input: CleanProductTextInput,
): ProductTextCleanupDetailed {
  const nameResult = transformProductName(input.name, {
    sku: input.sku,
    category: input.category,
    supplierName: input.supplierName,
    collectIssues: true,
    strictContext: true,
  });
  const name: CleanedProductText = {
    value: nameResult.value,
    issues: nameResult.issues,
  };
  const description =
    input.description === null || input.description === undefined
      ? null
      : transformProductDescription(input.description, {
          sku: input.sku,
          supplierName: input.supplierName,
          collectIssues: true,
          strictContext: true,
        });
  const seoTitle =
    input.seoTitle === null || input.seoTitle === undefined
      ? null
      : (() => {
          const result = transformProductName(input.seoTitle, {
            sku: input.sku,
            category: null,
            supplierName: input.supplierName,
            collectIssues: true,
            strictContext: true,
          });

          if (result.fallbackUsed) {
            return { value: "", issues: result.issues };
          }

          return { value: result.value, issues: result.issues };
        })();
  const seoDescription =
    input.seoDescription === null || input.seoDescription === undefined
      ? null
      : transformProductDescription(input.seoDescription, {
          sku: input.sku,
          supplierName: input.supplierName,
          collectIssues: true,
          strictContext: true,
        });
  const keyFeatures =
    input.keyFeatures === null || input.keyFeatures === undefined
      ? null
      : input.keyFeatures.map((feature) => {
          const result = transformProductDescription(feature, {
            sku: input.sku,
            supplierName: input.supplierName,
            collectIssues: true,
            strictContext: true,
          });

          if (feature.trim() && !result.value) {
            return { value: feature, issues: result.issues };
          }

          return result;
        });
  const reviewReasons: string[] = [];

  const addIssues = (label: string, issues: string[]) => {
    for (const issue of issues) {
      reviewReasons.push(`${label}: ${issue}`);
    }
  };

  addIssues("Name", name.issues);

  if (description) {
    addIssues("Description", description.issues);
  }

  if (seoTitle) {
    addIssues("SEO title", seoTitle.issues);
  }

  if (seoDescription) {
    addIssues("SEO description", seoDescription.issues);
  }

  if (keyFeatures) {
    keyFeatures.forEach((feature, index) => {
      addIssues(`Key feature ${index + 1}`, feature.issues);
    });
  }

  const changedFields: ProductTextCleanupField[] = [];
  const oldDescription = input.description ?? null;
  const oldSeoTitle = input.seoTitle ?? null;
  const oldSeoDescription = input.seoDescription ?? null;
  const oldKeyFeatures = input.keyFeatures ?? null;
  const newDescription = description
    ? nullableCleanedText(input.description, description)
    : null;
  const newSeoTitle = seoTitle
    ? nullableCleanedText(input.seoTitle, seoTitle)
    : null;
  const newSeoDescription = seoDescription
    ? nullableCleanedText(input.seoDescription, seoDescription)
    : null;
  const newKeyFeatures = keyFeatures
    ? keyFeatures.map((feature) => feature.value)
    : null;

  if (name.value !== input.name) {
    changedFields.push("name");
  }

  if (oldDescription !== newDescription) {
    changedFields.push("description");
  }

  if (oldSeoTitle !== newSeoTitle) {
    changedFields.push("seo_title");
  }

  if (oldSeoDescription !== newSeoDescription) {
    changedFields.push("seo_description");
  }

  if (
    JSON.stringify(oldKeyFeatures) !== JSON.stringify(newKeyFeatures)
  ) {
    changedFields.push("key_features");
  }

  return {
    name,
    description,
    seoTitle,
    seoDescription,
    keyFeatures,
    reviewReasons,
    changedFields,
  };
}

export function formatProductDisplayName(
  name: string,
  category?: string | null,
): string {
  return transformProductName(name, {
    category,
    collectIssues: false,
    strictContext: false,
  }).value;
}

export function formatProductDescription(
  description: string,
  supplierName?: string | null,
): string {
  return transformProductDescription(description, {
    supplierName,
    collectIssues: false,
  }).value;
}
