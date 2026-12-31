export const FLEXIBLE_IMPORT_MAX_BYTES = 20 * 1024 * 1024;
export const FLEXIBLE_IMPORT_MAX_ROWS = 5000;
export const FLEXIBLE_IMPORT_SAMPLE_ROWS = 200;
export const FLEXIBLE_IMPORT_SAMPLE_VALUES = 3;

export const FLEXIBLE_TARGET_FIELDS = [
  "sku",
  "name",
  "description",
  "price",
  "category",
  "colour",
  "material",
  "style",
  "width",
  "depth",
  "height",
  "dimensions_text",
  "key_feature",
  "image",
  "assembly_required",
  "ignore",
] as const;

export type FlexibleTargetField =
  (typeof FLEXIBLE_TARGET_FIELDS)[number];

export const FLEXIBLE_TARGET_LABELS: Record<
  FlexibleTargetField,
  string
> = {
  sku: "SKU",
  name: "Name",
  description: "Description",
  price: "Price",
  category: "Category",
  colour: "Colour",
  material: "Material",
  style: "Style",
  width: "Width",
  depth: "Depth",
  height: "Height",
  dimensions_text: "Dimensions text",
  key_feature: "Key feature",
  image: "Image",
  assembly_required: "Assembly required",
  ignore: "Ignore",
};

export type FlexibleConfidence = "sure" | "guess" | "none";

export type FlexibleColumnSuggestion = {
  header: string;
  index: number;
  target: FlexibleTargetField;
  confidence: FlexibleConfidence;
  reason: string;
};

export type FlexibleImportOptions = {
  convertAllCaps: boolean;
  priceUnit: "dollars" | "cents";
  dimensionUnit: "inches" | "centimeters";
  includePieces: boolean;
  useNameAsSku: boolean;
};

export type FlexibleImportConfig = {
  columnMapping: Record<string, FlexibleTargetField>;
  options: FlexibleImportOptions;
  categoryMapping: Record<string, string | null>;
  sheet?: string | null;
};

export type FlexibleSheetOption = {
  name: string;
  rowCount: number;
  headers: string[];
};

export type FlexibleCategorySuggestion = {
  value: string;
  rows: number;
  suggestedSlug: string | null;
};

export const AUTO_COFFEE_END = "auto:coffee-end";
export const AUTO_COFFEE_END_LABEL =
  "Coffee Tables or End Tables (match name)";

export const DEFAULT_FLEXIBLE_OPTIONS: FlexibleImportOptions = {
  convertAllCaps: false,
  priceUnit: "dollars",
  dimensionUnit: "inches",
  includePieces: false,
  useNameAsSku: false,
};

const KEEP_UPPERCASE = new Set([
  "TV",
  "LED",
  "USB",
  "UV",
  "XL",
]);

const SIZE_WORDS: Record<string, string> = {
  QUEEN: "Queen",
  KING: "King",
  TWIN: "Twin",
  FULL: "Full",
};

const ABBREVIATIONS = new Set([
  "BK",
  "BLK",
  "BN",
  "BRWN",
  "BS",
  "BT",
  "CH",
  "CHS",
  "CON",
  "CRLS",
  "DC",
  "DDT",
  "DR",
  "DRK",
  "ENT",
  "FB",
  "FP",
  "GL",
  "GR",
  "GRY",
  "HB",
  "IS",
  "KG",
  "KB",
  "L",
  "LS",
  "LT",
  "MR",
  "MVP",
  "N",
  "NAT",
  "NS",
  "OTT",
  "PCRLS",
  "PHR",
  "PO",
  "PR",
  "PRS",
  "PU",
  "PWR",
  "REC",
  "QB",
  "R",
  "RS",
  "SEC",
  "SPKR",
  "SR",
  "SS",
  "TB",
  "WHT",
  "WC",
]);

const CATEGORY_MAP: Record<string, string | null> = {
  "bedroom|bedroomcollections": "bedroom-sets",
  "bedroom|beds": "beds",
  "bedroom|chests": "bedroom-storage",
  "bedroom|dressers": "dressers",
  "bedroom|mirrors": "mirrors",
  "bedroom|nightstands": "nightstands",
  "bedroom|vanities": "bedroom-vanities",
  "diningroom|barcollections": "bar-furniture",
  "diningroom|barstools": "bar-stools",
  "diningroom|bartables": "bar-furniture",
  "diningroom|buffetsandservers": "buffets-and-sideboards",
  "diningroom|diningchairsandbenches": "dining-chairs",
  "diningroom|diningcollections": "dining-sets",
  "diningroom|diningtables": "dining-tables",
  "decor|fireplace": "tv-stands",
  "livingroom|loungers": "accent-chairs",
  "livingroom|ottomans": "ottomans",
  "livingroom|recliners": "reclining-furniture",
  "livingroom|recliningcollections": "reclining-furniture",
  "livingroom|recliningloveseats": "reclining-furniture",
  "livingroom|recliningsofas": "reclining-furniture",
  "livingroom|sectionals": "sectionals",
  "livingroom|sleepersofas": "sleeper-sofas",
  "occasional|coffeeandendtables": AUTO_COFFEE_END,
  "occasional|occasionalcollections": "living-room-sets",
  "bedroom|benches": null,
};

export function normalizeHeader(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normalizedWords(value: string): string {
  return normalizeSupplierText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const SKU_SYNONYMS = [
  "sku",
  "item",
  "itemnumber",
  "itemcode",
  "partnumber",
  "productcode",
  "model",
  "itemid",
];

const SIMPLE_SYNONYMS: Array<[string[], FlexibleTargetField]> = [
  [SKU_SYNONYMS, "sku"],
  [
    [
      "displayname",
      "productname",
      "itemname",
      "title",
      "producttitle",
    ],
    "name",
  ],
  [["description", "productdescription", "productromance"], "description"],
  [
    [
      "price",
      "cost",
      "retailprice",
      "wholesaleprice",
      "dealerprice",
      "suppliercost",
      "unitprice",
      "amount",
    ],
    "price",
  ],
  [["color", "colour", "finish"], "colour"],
  [["material", "materials", "fabricfinish"], "material"],
  [["style", "designstyle"], "style"],
  [["itemwidth", "width", "productwidth", "widthin"], "width"],
  [
    ["itemlength", "length", "depth", "itemdepth", "productdepth", "depthin"],
    "depth",
  ],
  [["itemheight", "height", "productheight", "heightin"], "height"],
  [["dimensionstext", "dimensions", "productdimensions"], "dimensions_text"],
  [
    ["category", "subcategory", "room", "productcategory", "categoryslug"],
    "category",
  ],
  [["assemblyrequired", "assembly"], "assembly_required"],
];

function hasExplicitSkuHeader(headers: string[]): boolean {
  return headers.some((header) =>
    SKU_SYNONYMS.includes(normalizeHeader(header)),
  );
}

function isIgnoredHeader(normalized: string): boolean {
  return normalized === "msrp" || normalized.includes("msrp");
}

function synonymTarget(
  header: string,
  hasExplicitSku: boolean,
): { target: FlexibleTargetField; confidence: FlexibleConfidence } | null {
  const normalized = normalizeHeader(header);

  if (isIgnoredHeader(normalized)) {
    return { target: "ignore", confidence: "none" };
  }

  if (normalized === "name") {
    return hasExplicitSku
      ? { target: "name", confidence: "sure" }
      : { target: "sku", confidence: "sure" };
  }

  for (const [names, target] of SIMPLE_SYNONYMS) {
    if (names.includes(normalized)) {
      return { target, confidence: "sure" };
    }
  }

  if (/^keyfeatures?\d*$/.test(normalized) || normalized === "features") {
    return { target: "key_feature", confidence: "sure" };
  }

  if (
    /^(mainproductimage|productimage\d*|image\d*|imageurls?|imageurl\d*|photo\d*|picture\d*|photourl\d*)$/.test(
      normalized,
    )
  ) {
    return { target: "image", confidence: "sure" };
  }

  if (normalized.includes("sku") || normalized.includes("itemnumber")) {
    return { target: "sku", confidence: "guess" };
  }

  if (
    (normalized.includes("price") || normalized.includes("cost")) &&
    !normalized.includes("msrp")
  ) {
    return { target: "price", confidence: "guess" };
  }

  if (normalized.includes("image") || normalized.includes("photo")) {
    return { target: "image", confidence: "guess" };
  }

  if (normalized.includes("category") || normalized.includes("subcategory")) {
    return { target: "category", confidence: "guess" };
  }

  return null;
}

function isMemberHeader(header: string): boolean {
  return /^member\s*item/i.test(header.trim());
}

function isTypeHeader(header: string): boolean {
  return normalizeHeader(header) === "type";
}

function sampleRatio(
  values: string[],
  check: (value: string) => boolean,
): number {
  const nonEmpty = values.filter((value) => value.trim() !== "");

  if (nonEmpty.length === 0) {
    return 0;
  }

  return nonEmpty.filter(check).length / nonEmpty.length;
}

function looksLikeUrl(value: string): boolean {
  const trimmed = value.trim();

  return /^https?:\/\/[^\s]+$/i.test(trimmed);
}

function looksLikeImageUrl(value: string): boolean {
  const trimmed = value.trim();

  if (!looksLikeUrl(trimmed)) {
    return false;
  }

  if (/\.(jpe?g|png|webp|gif|avif)(?:[?#]|$)/i.test(trimmed)) {
    return true;
  }

  return /image|photo|media|picture|img/i.test(trimmed);
}

function looksLikePrice(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  return /^\$?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$/.test(
    trimmed,
  ) || /^\$?\s*-?\d+(?:\.\d{1,2})?$/.test(trimmed);
}

function isDateOrQuantityHeader(header: string): boolean {
  const normalized = normalizeHeader(header);

  return (
    normalized.includes("date") ||
    normalized.includes("timestamp") ||
    normalized.includes("quantity") ||
    normalized.includes("qty")
  );
}

function looksLikeDate(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  return (
    /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:[T\s].*)?$/.test(trimmed) ||
    /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(trimmed) ||
    /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4}$/i.test(
      trimmed,
    )
  );
}

function looksLikeQuantity(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  return /^-?\d+(?:\.\d+)?\s*(?:pcs|pc|units?|items?|pieces?|boxes?|sets?)$/i.test(
    trimmed,
  );
}

function looksLikeText(value: string): boolean {
  const trimmed = value.trim();

  return trimmed.length >= 120 && !looksLikeUrl(trimmed);
}

function isMostlyUpperCase(value: string): boolean {
  const letters = value.replace(/[^A-Za-z]/g, "");

  return letters.length > 2 && letters === letters.toUpperCase();
}

function isIdLikeHeader(header: string): boolean {
  const normalized = normalizeHeader(header);

  return (
    /(^|_)(id|sku|code|item|reference|ref|number)($|_)/.test(header) ||
    /id$|code$|sku$|number$/.test(normalized) ||
    normalized === "id" ||
    normalized === "code" ||
    normalized === "reference"
  );
}

function isIntegerMoneyValue(value: string): boolean {
  const trimmed = value.trim();

  if (!/^\$?\s*\d{1,3}(?:,\d{3})*$/.test(trimmed) && !/^\$?\s*\d+$/.test(trimmed)) {
    return false;
  }

  const amount = Number(trimmed.replace(/^\$\s*/, "").replace(/,/g, ""));

  return Number.isFinite(amount) && amount >= 1 && amount <= 1000000;
}

function looksLikeCodeValue(value: string): boolean {
  const trimmed = value.trim();

  return (
    /^[A-Za-z0-9._/-]{2,100}$/.test(trimmed) &&
    /[A-Za-z]/.test(trimmed) &&
    !looksLikePrice(trimmed)
  );
}

export function detectFlexibleMapping(
  headers: string[],
  samples: string[][],
): FlexibleColumnSuggestion[] {
  const hasExplicitSku = hasExplicitSkuHeader(headers);
  const base: FlexibleColumnSuggestion[] = headers.map(
    (header, index) => {
      const values = samples
        .map((row) => row[index] ?? "")
        .slice(0, FLEXIBLE_IMPORT_SAMPLE_ROWS);
      const nonEmpty = values.filter((value) => value.trim() !== "");
      const synonym = synonymTarget(header, hasExplicitSku);
      const normalized = normalizeHeader(header);

      if (
        isMemberHeader(header) ||
        isTypeHeader(header) ||
        normalized === "internalid"
      ) {
        return {
          header,
          index,
          target: "ignore",
          confidence: "none",
          reason: "Helper or non-product column",
        };
      }

      if (synonym) {
        return {
          header,
          index,
          target: synonym.target,
          confidence: synonym.confidence,
          reason:
            synonym.target === "ignore"
              ? "Retail or helper column; not imported"
              : synonym.confidence === "sure"
                ? "Matched the column name"
                : "Matched part of the column name",
        };
      }

      if (sampleRatio(values, looksLikeImageUrl) >= 0.5) {
        return {
          header,
          index,
          target: "image",
          confidence: "guess",
          reason: "Most sample values are image links",
        };
      }

      const priceRatio = sampleRatio(values, looksLikePrice);

      if (
        nonEmpty.length > 0 &&
        priceRatio >= 0.7 &&
        !isDateOrQuantityHeader(header) &&
        !isIdLikeHeader(header) &&
        !isIgnoredHeader(normalized)
      ) {
        const hasMoneyFormat = nonEmpty.some((value) =>
          /[$.,]/.test(value.trim()),
        );
        const allIntegerMoney = nonEmpty.every((value) =>
          isIntegerMoneyValue(value),
        );
        const headerHintsPrice =
          /price|cost|amount|msrp|retail|wholesale|dealer|warehouse/i.test(
            normalized,
          );

        if (hasMoneyFormat || allIntegerMoney || headerHintsPrice) {
          return {
            header,
            index,
            target: "price",
            confidence: "guess",
            reason: "Most sample values look like prices",
          };
        }
      }

      if (
        nonEmpty.length > 0 &&
        sampleRatio(values, looksLikeText) >= 0.5
      ) {
        return {
          header,
          index,
          target: "description",
          confidence: "guess",
          reason: "Most sample values are long text",
        };
      }

      return {
        header,
        index,
        target: "ignore",
        confidence: "none",
        reason: "No clear match",
      };
    },
  );

  const hasName = base.some((item) => item.target === "name");
  const hasSku = base.some((item) => item.target === "sku");

  if (!hasName) {
    const descriptionColumn = base.find(
      (item) =>
        item.target === "description" &&
        normalizeHeader(item.header) === "description",
    );

    if (descriptionColumn) {
      descriptionColumn.target = "name";
      descriptionColumn.confidence = "guess";
      descriptionColumn.reason =
        "No name column; using Description as the product name";
    } else {
      const candidate = base.find((item) => {
        if (
          item.target !== "ignore" ||
          isDateOrQuantityHeader(item.header) ||
          isIdLikeHeader(item.header)
        ) {
          return false;
        }

        const values = samples
          .map((row) => row[item.index] ?? "")
          .slice(0, FLEXIBLE_IMPORT_SAMPLE_ROWS)
          .filter((value) => value.trim() !== "");

        return values.some(
          (value) =>
            value.trim().length > 2 &&
            !looksLikePrice(value) &&
            !looksLikeDate(value) &&
            !looksLikeQuantity(value) &&
            !looksLikeUrl(value),
        );
      });

      if (candidate) {
        candidate.target = "name";
        candidate.confidence = "guess";
        candidate.reason = "Short text could be the product name";
      }
    }
  }

  if (!hasSku) {
    const candidate = base.find((item) => {
      if (
        item.target !== "ignore" ||
        isDateOrQuantityHeader(item.header) ||
        isIgnoredHeader(normalizeHeader(item.header))
      ) {
        return false;
      }

      const values = samples
        .map((row) => row[item.index] ?? "")
        .slice(0, FLEXIBLE_IMPORT_SAMPLE_ROWS);

      return (
        sampleRatio(values, looksLikePrice) < 0.5 &&
        sampleRatio(values, looksLikeCodeValue) >= 0.8
      );
    });

    if (candidate) {
      candidate.target = "sku";
      candidate.confidence = "guess";
      candidate.reason = "Sample values look like item codes";
    }
  }

  return base;
}

export function allCapsDefault(
  headers: string[],
  rows: string[][],
  mapping: FlexibleColumnSuggestion[],
): boolean {
  const nameColumn = mapping.find((item) => item.target === "name");

  if (!nameColumn) {
    return false;
  }

  const index = headers.indexOf(nameColumn.header);
  const values = rows
    .slice(0, FLEXIBLE_IMPORT_SAMPLE_ROWS)
    .map((row) => row[index] ?? "")
    .filter((value) => value.trim() !== "");

  if (values.length === 0) {
    return false;
  }

  const upper = values.filter(isMostlyUpperCase).length;

  return upper / values.length > 0.6;
}

export function hasMemberItemColumns(headers: string[]): boolean {
  return headers.some((header) => /^member\s*item\s*\d+$/i.test(header.trim()));
}

export function headerFingerprint(headers: string[]): string {
  const input = headers
    .map(normalizeHeader)
    .filter(Boolean)
    .sort()
    .join("\u0001");
  let hash = 0x811c9dc5;

  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return hash.toString(16).padStart(8, "0");
}

const MOJIBAKE_REPLACEMENTS: Array<[string, string]> = [
  ["\u00c3\u00a9", "\u00e9"],
  ["\u00e2\u20ac\u2122", "'"],
  ["\u00e2\u20ac\u02dc", "'"],
  ["\u00e2\u20ac\u0153", '"'],
  ["\u00e2\u20ac\u009d", '"'],
  ["\u00e2\u20ac\u201d", "-"],
  ["\u00e2\u20ac\u201c", "-"],
  ["\u00e2\u20ac\u00a6", "..."],
  ["\u00e2\u20ac\u008b", ""],
  ["\u00c2\u00a0", " "],
];

const CHAR_TRANSLATION: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u2013": "-",
  "\u2014": "-",
  "\u2026": "...",
  "\u00a0": " ",
  "\u2122": "",
  "\u00ae": "",
  "\u00a9": "",
  "\u00bc": "1/4",
  "\u00bd": "1/2",
  "\u00be": "3/4",
  "\uff0c": ",",
  "`": "",
};

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    );
}

function stripHtml(value: string): string {
  return value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ");
}

export function normalizeSupplierText(value: string): string {
  if (!value) {
    return "";
  }

  let text = value;

  for (const [bad, good] of MOJIBAKE_REPLACEMENTS) {
    text = text.split(bad).join(good);
  }

  text = decodeHtmlEntities(stripHtml(text));
  text = text
    .split("")
    .map((character) => CHAR_TRANSLATION[character] ?? character)
    .join("")
    .replace(/''/g, "");

  const cleaned: string[] = [];

  for (const character of text) {
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(character)) {
      cleaned.push(" ");
      continue;
    }

    if (/[\p{Cf}\p{Cs}]/u.test(character)) {
      cleaned.push(" ");
      continue;
    }

    if (/\p{So}/u.test(character) && character !== "\u00b0") {
      continue;
    }

    cleaned.push(character);
  }

  return cleaned.join("").replace(/\s+/g, " ").trim();
}

function expandShortWith(value: string): string {
  return value
    .replace(/(?<![A-Za-z0-9])W\/\s*/g, "With ")
    .replace(/(?<![A-Za-z0-9])W\/O(?![A-Za-z0-9])/g, "Without")
    .replace(/(?<![A-Za-z0-9])W(?![A-Za-z0-9])/g, "With");
}

function caseWord(word: string): string {
  if (!word) {
    return word;
  }

  const upper = word.toUpperCase();

  if (KEEP_UPPERCASE.has(upper)) {
    return upper;
  }

  if (SIZE_WORDS[upper]) {
    return SIZE_WORDS[upper];
  }

  if (ABBREVIATIONS.has(upper)) {
    return upper;
  }

  if (/[\d"]/.test(word)) {
    return word;
  }

  return word.slice(0, 1).toUpperCase() + word.slice(1).toLowerCase();
}

export function readableName(value: string): string {
  const text = expandShortWith(normalizeSupplierText(value));
  const parts = text.split(/(\s+|\/|&|\+|,|-)/);

  return parts
    .map((part) => {
      if (!part || /^\s+$/.test(part) || ["/", "&", "+", ",", "-"].includes(part)) {
        return part;
      }

      return caseWord(part);
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export function sentenceCase(value: string): string {
  const text = normalizeSupplierText(value);

  if (!text || /[a-z]/.test(text)) {
    return text;
  }

  const expanded = expandShortWith(text);
  const parts = expanded.split(/(\s+|\/|&|\+|,|-)/);
  let atStart = true;

  return parts
    .map((part) => {
      if (!part) {
        return part;
      }

      if (/^\s+$/.test(part) || ["/", "&", "+", ",", "-"].includes(part)) {
        return part;
      }

      const upper = part.toUpperCase();

      if (KEEP_UPPERCASE.has(upper) || ABBREVIATIONS.has(upper)) {
        atStart = false;
        return upper;
      }

      const word = part.toLowerCase();

      if (atStart && /[a-z]/i.test(word)) {
        atStart = false;
        return word.slice(0, 1).toUpperCase() + word.slice(1);
      }

      if (/[a-z]/i.test(word)) {
        atStart = false;
      }

      return word;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export function truncateWordwise(value: string, limit: number): string {
  if (value.length <= limit) {
    return value;
  }

  const cut = value.slice(0, limit);

  if (cut.includes(" ")) {
    const wordCut = cut.slice(0, cut.lastIndexOf(" ")).trimEnd();

    if (wordCut) {
      return wordCut;
    }
  }

  return cut.trimEnd();
}

export function priceToCents(
  value: string,
  unit: "dollars" | "cents",
): { ok: true; cents: number } | { ok: false; reason: string } {
  const raw = value.trim();

  if (!raw) {
    return { ok: true, cents: 0 };
  }

  const normalized = raw.replace(/^\$\s*/, "").replace(/,/g, "").trim();
  const amount = Number(normalized);

  if (!Number.isFinite(amount)) {
    return {
      ok: false,
      reason:
        "Price must be a number, for example 404, 404.00 or $1,299.00.",
    };
  }

  const cents =
    unit === "cents" ? Math.round(amount) : Math.round(amount * 100);

  if (!Number.isSafeInteger(cents) || cents < 0) {
    return { ok: false, reason: "Price must be zero or more." };
  }

  if (cents > 100000 * 100) {
    return { ok: false, reason: "Price must be $100,000.00 or less." };
  }

  return { ok: true, cents };
}

export function dimensionToInches(
  value: string,
  unit: "inches" | "centimeters",
): { ok: true; value: number | null } | { ok: false; reason: string } {
  const raw = value.trim();

  if (!raw) {
    return { ok: true, value: null };
  }

  const amount = Number(raw.replace(/,/g, ""));

  if (!Number.isFinite(amount)) {
    return { ok: false, reason: "Dimensions must be numbers." };
  }

  const inches =
    unit === "centimeters" ? amount / 2.54 : amount;

  if (inches < 0) {
    return { ok: false, reason: "Dimensions must be zero or more." };
  }

  if (inches > 9999.99) {
    return {
      ok: false,
      reason: "Dimensions must be 9,999.99 inches or less.",
    };
  }

  return {
    ok: true,
    value: Math.round(inches * 100) / 100,
  };
}

export function cleanImageUrl(value: string): string | null {
  const raw = decodeHtmlEntities(value.trim())
    .split("")
    .filter((character) => character.charCodeAt(0) >= 32)
    .join("")
    .trim();

  if (!raw) {
    return null;
  }

  if (!/^https:\/\/[^/?#\s]+(?:[/?#]|$)/i.test(raw)) {
    return null;
  }

  return raw;
}

export function splitImageCell(value: string): string[] {
  const seen = new Set<string>();

  return value
    .split(/[|;,]|\s{2,}/)
    .map((part) => cleanImageUrl(part))
    .filter((url): url is string => {
      if (!url || seen.has(url)) {
        return false;
      }

      seen.add(url);
      return true;
    });
}

export function memberSentence(
  row: Record<string, string>,
  headers: string[],
): string {
  const pieces: string[] = [];

  for (let index = 1; index <= 10; index += 1) {
    const itemHeader = headers.find(
      (header) =>
        normalizeHeader(header) === `memberitem${index}`,
    );
    const quantityHeader = headers.find(
      (header) =>
        normalizeHeader(header) === `memberitemquantity${index}`,
    );
    const item = itemHeader
      ? normalizeSupplierText(row[itemHeader] ?? "")
      : "";
    const quantity = quantityHeader
      ? normalizeSupplierText(row[quantityHeader] ?? "")
      : "";

    if (item) {
      pieces.push(`${item} x ${quantity || "1"}`);
    }
  }

  return pieces.length > 0
    ? `Includes: ${pieces.join(", ")}.`
    : "";
}

export function categoryPairKey(
  category: string,
  subcategory: string,
): string {
  return `${normalizeHeader(category)}|${normalizeHeader(subcategory)}`;
}

export function suggestCategorySlug(
  value: string,
  categories: Array<{ slug: string; name: string }>,
): string | null {
  const parts = value
    .split(" / ")
    .map((part) => normalizeSupplierText(part))
    .filter(Boolean);

  if (parts.length >= 2) {
    const mapped = CATEGORY_MAP[categoryPairKey(parts[0], parts[1])];

    if (mapped !== undefined) {
      return mapped;
    }
  }

  for (const part of parts) {
    const normalized = normalizeHeader(part);
    const match = categories.find(
      (category) =>
        normalizeHeader(category.slug) === normalized ||
        normalizeHeader(category.name) === normalized,
    );

    if (match) {
      return match.slug;
    }
  }

  return null;
}

export function resolveCategorySlug(
  value: string | undefined,
  mapping: Record<string, string | null>,
  displayName: string,
): string | null {
  if (!value) {
    return null;
  }

  const mapped = mapping[value];

  if (mapped === AUTO_COFFEE_END) {
    const upper = displayName.toUpperCase();

    return upper.includes("END") && !upper.includes("COFFEE")
      ? "end-tables"
      : "coffee-tables";
  }

  return mapped ?? null;
}

export function isFlexibleTarget(
  value: unknown,
): value is FlexibleTargetField {
  return (
    typeof value === "string" &&
    (FLEXIBLE_TARGET_FIELDS as readonly string[]).includes(value)
  );
}
