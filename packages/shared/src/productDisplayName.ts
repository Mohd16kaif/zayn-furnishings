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
    .replace(/(\s)[-+]+(?=\S)/g, "$1")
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

export function formatProductDisplayName(
  name: string,
  category?: string | null,
): string {
  if (!name) {
    return "";
  }

  const stripped = cleanStrippedName(name);

  if (!stripped) {
    return categoryDisplayLabel(category) ?? "Product";
  }

  const titleCase = /[a-z]/.test(stripped);
  let output = "";
  let index = 0;

  while (index < stripped.length) {
    const piece = matchPieceCount(stripped, index);

    if (piece) {
      output += `${piece.count}-${titleCase ? "Piece" : "PIECE"}`;
      index = piece.end;
      continue;
    }

    const token = matchToken(stripped, index);

    if (token) {
      const expansion = TOKEN_EXPANSIONS[token.token];
      output += titleCase ? expansion : expansion.toUpperCase();

      if (
        (token.token === "W/" || token.token === "W/O") &&
        stripped[token.end] !== undefined &&
        !/\s/.test(stripped[token.end])
      ) {
        output += " ";
      }

      index = token.end;
      continue;
    }

    output += stripped[index];
    index += 1;
  }

  const formatted = output
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s*\+\s*/g, " + ")
    .trim();
  const categoryLabel = categoryDisplayLabel(category);

  if (!hasMeaningfulNameText(formatted)) {
    return categoryLabel ?? "Product";
  }

  if (categoryLabel && isColorOrNumberColorName(formatted)) {
    const leadingCount = /^(\d+)\s+(.+)$/.exec(formatted);

    if (leadingCount && rawNameShowsChairCount(name, leadingCount[1])) {
      const count = leadingCount[1];
      const chairLabel = count === "1" ? "Chair" : "Chairs";
      return `${leadingCount[2]} ${categoryLabel} With ${count} ${chairLabel}`;
    }

    return `${formatted} ${categoryLabel}`;
  }

  return formatted;
}

export function formatProductDescription(description: string): string {
  if (!description) {
    return "";
  }

  let text = description.replace(INCLUDES_LIST_PATTERN, "");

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

  return text
    .replace(/\bD\s+(?=Dining\b)/g, "")
    .replace(/\s+\/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}
