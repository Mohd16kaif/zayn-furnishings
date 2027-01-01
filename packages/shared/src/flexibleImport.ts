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
  "product_page_url",
  "assembly_required",
  "quantity",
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
  product_page_url: "Product page URL",
  assembly_required: "Assembly required",
  quantity: "Quantity (not imported)",
  ignore: "Ignore",
};

export type FlexibleConfidence = "sure" | "guess" | "none";

export type FlexibleColumnSuggestion = {
  header: string;
  index: number;
  target: FlexibleTargetField;
  confidence: FlexibleConfidence;
  reason: string;
  needsChoice?: boolean;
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

const SKU_SYNONYMS = new Set([
  "sku",
  "item",
  "itemno",
  "itemnumber",
  "itemcode",
  "itemid",
  "model",
  "modelno",
  "modelnumber",
  "code",
  "part",
  "partno",
  "partnumber",
  "productcode",
]);

const EXPLICIT_NAME_HEADERS = new Set([
  "name",
  "displayname",
  "productname",
  "itemname",
  "title",
  "producttitle",
  "product",
]);

const DESCRIPTION_HEADERS = new Set([
  "description",
  "desc",
  "productdescription",
  "productromance",
]);

const PRICE_SYNONYMS = new Set([
  "price",
  "cost",
  "unitprice",
  "dealerprice",
  "whse",
  "warehouse",
  "njwarehouse",
  "wholesaleprice",
  "suppliercost",
  "amount",
]);

const CATEGORY_NAMES = new Set([
  "category",
  "subcategory",
  "room",
  "productcategory",
  "categoryslug",
  "cat",
]);

const COLOUR_NAMES = new Set(["color", "colour", "clr", "finish"]);
const MATERIAL_NAMES = new Set(["material", "materials", "fabricfinish", "mat"]);
const WIDTH_NAMES = new Set([
  "width",
  "itemwidth",
  "productwidth",
  "widthin",
  "w",
]);
const DEPTH_NAMES = new Set([
  "depth",
  "length",
  "itemlength",
  "itemdepth",
  "productdepth",
  "depthin",
  "d",
]);
const HEIGHT_NAMES = new Set([
  "height",
  "itemheight",
  "productheight",
  "heightin",
  "h",
]);
const DIMENSIONS_NAMES = new Set([
  "dimensionstext",
  "dimensions",
  "productdimensions",
  "dimension",
  "dim",
  "dims",
  "wdh",
]);
const STYLE_NAMES = new Set(["style", "designstyle"]);
const ASSEMBLY_NAMES = new Set(["assemblyrequired", "assembly"]);
const PRODUCT_PAGE_URL_NAMES = new Set([
  "productpageurl",
  "productpage",
  "producturl",
  "pageurl",
]);

const QUANTITY_HEADER_NAMES = new Set([
  "qty",
  "quantity",
  "njqty",
  "onhand",
  "oh",
  "avail",
  "available",
  "qtyavailable",
  "qtyonhand",
]);

const IGNORED_HEADER_NAMES = new Set([
  "msrp",
  "retail",
  "retailprice",
  "originalprice",
  "original",
  "wt",
  "weight",
]);

const SINGLE_VALUE_TARGETS = new Set<FlexibleTargetField>([
  "sku",
  "name",
  "price",
  "colour",
  "material",
  "style",
  "width",
  "depth",
  "height",
  "dimensions_text",
  "assembly_required",
  "product_page_url",
]);

function isQuantityHeaderName(normalized: string): boolean {
  return (
    QUANTITY_HEADER_NAMES.has(normalized) ||
    normalized.includes("qty") ||
    normalized.includes("quantity") ||
    normalized.includes("onhand") ||
    normalized.includes("avail")
  );
}

function isIgnoredHeader(normalized: string): boolean {
  return (
    IGNORED_HEADER_NAMES.has(normalized) ||
    normalized.includes("msrp") ||
    normalized.includes("retail") ||
    normalized.includes("originalprice") ||
    normalized === "wt" ||
    normalized.includes("weight")
  );
}

function hasExplicitNameHeader(headers: string[]): boolean {
  return headers.some((header) =>
    EXPLICIT_NAME_HEADERS.has(normalizeHeader(header)),
  );
}

function ignoredHeaderReason(normalized: string): string {
  if (normalized === "wt" || normalized.includes("weight")) {
    return "Weight is not imported";
  }

  return "Retail or original price; not imported";
}

type HeaderMatch = {
  target: FlexibleTargetField;
  confidence: FlexibleConfidence;
  reason: string;
};

function synonymTarget(
  header: string,
  hasExplicitName: boolean,
): HeaderMatch | null {
  const normalized = normalizeHeader(header);

  if (isQuantityHeaderName(normalized)) {
    return {
      target: "quantity",
      confidence: "sure",
      reason: "Quantity column; not imported, stock is unchanged",
    };
  }

  if (isIgnoredHeader(normalized)) {
    return {
      target: "ignore",
      confidence: "none",
      reason: ignoredHeaderReason(normalized),
    };
  }

  if (SKU_SYNONYMS.has(normalized)) {
    return {
      target: "sku",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (EXPLICIT_NAME_HEADERS.has(normalized)) {
    return {
      target: "name",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (DESCRIPTION_HEADERS.has(normalized)) {
    if (normalized !== "productromance" && !hasExplicitName) {
      return {
        target: "name",
        confidence: "guess",
        reason: "No name column; using Description as the product name",
      };
    }

    return {
      target: "description",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (PRICE_SYNONYMS.has(normalized)) {
    return {
      target: "price",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (CATEGORY_NAMES.has(normalized)) {
    return {
      target: "category",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (COLOUR_NAMES.has(normalized)) {
    return {
      target: "colour",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (MATERIAL_NAMES.has(normalized)) {
    return {
      target: "material",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (WIDTH_NAMES.has(normalized)) {
    return {
      target: "width",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (DEPTH_NAMES.has(normalized)) {
    return {
      target: "depth",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (HEIGHT_NAMES.has(normalized)) {
    return {
      target: "height",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (DIMENSIONS_NAMES.has(normalized)) {
    return {
      target: "dimensions_text",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (STYLE_NAMES.has(normalized)) {
    return {
      target: "style",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (ASSEMBLY_NAMES.has(normalized)) {
    return {
      target: "assembly_required",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (PRODUCT_PAGE_URL_NAMES.has(normalized)) {
    return {
      target: "product_page_url",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (/^keyfeatures?\d*$/.test(normalized) || normalized === "features") {
    return {
      target: "key_feature",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (
    /^(mainproductimage|productimage\d*|image\d*|imageurls?|imageurl\d*|photo\d*|picture\d*|photourl\d*)$/.test(
      normalized,
    )
  ) {
    return {
      target: "image",
      confidence: "sure",
      reason: "Matched the column name",
    };
  }

  if (
    normalized.includes("sku") ||
    normalized.includes("itemnumber") ||
    normalized.includes("itemno")
  ) {
    return {
      target: "sku",
      confidence: "guess",
      reason: "Matched part of the column name",
    };
  }

  if (
    (normalized.includes("price") || normalized.includes("cost")) &&
    !isIgnoredHeader(normalized)
  ) {
    return {
      target: "price",
      confidence: "guess",
      reason: "Matched part of the column name",
    };
  }

  if (normalized.includes("image") || normalized.includes("photo")) {
    return {
      target: "image",
      confidence: "guess",
      reason: "Matched part of the column name",
    };
  }

  if (
    normalized.includes("category") ||
    normalized.includes("subcategory") ||
    normalized.includes("description") ||
    normalized.includes("desc")
  ) {
    if (normalized.includes("desc")) {
      return {
        target: hasExplicitName ? "description" : "name",
        confidence: "guess",
        reason: "Matched part of the column name",
      };
    }

    return {
      target: "category",
      confidence: "guess",
      reason: "Matched part of the column name",
    };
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
    isQuantityHeaderName(normalized)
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

function looksLikeFormattedMoney(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  return (
    /^\$/.test(trimmed) ||
    /^\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$/.test(trimmed) &&
      /[.,]/.test(trimmed) ||
    /^\d+\.\d{1,2}$/.test(trimmed)
  );
}

function looksLikeNumericValue(value: string): boolean {
  return /^-?\d+(?:\.\d+)?$/.test(value.trim());
}

function looksLikeProseValue(value: string): boolean {
  const trimmed = value.trim();

  return (
    trimmed.length > 5 &&
    /[A-Za-z]/.test(trimmed) &&
    /\s/.test(trimmed) &&
    !looksLikeUrl(trimmed) &&
    !looksLikePrice(trimmed)
  );
}

function evaluateValueCompatibility(
  target: FlexibleTargetField,
  values: string[],
): { ok: boolean; reason?: string } {
  const nonEmptyCount = values.filter(
    (value) => value.trim() !== "",
  ).length;

  if (
    nonEmptyCount === 0 ||
    target === "ignore" ||
    target === "key_feature" ||
    target === "image" ||
    target === "style" ||
    target === "assembly_required"
  ) {
    return { ok: true };
  }

  const priceRatio = sampleRatio(values, looksLikePrice);
  const formattedMoneyRatio = sampleRatio(
    values,
    looksLikeFormattedMoney,
  );
  const numericRatio = sampleRatio(values, looksLikeNumericValue);
  const longTextRatio = sampleRatio(values, looksLikeText);
  const dateRatio = sampleRatio(values, looksLikeDate);
  const quantityValueRatio = sampleRatio(
    values,
    (value) =>
      looksLikeQuantity(value) || looksLikeNumericValue(value),
  );
  const urlRatio = sampleRatio(values, looksLikeUrl);
  const proseRatio = sampleRatio(values, looksLikeProseValue);
  const codeRatio = sampleRatio(values, looksLikeCodeValue);

  switch (target) {
    case "quantity":
      return quantityValueRatio >= 0.5
        ? { ok: true }
        : {
            ok: false,
            reason: "Sample values do not look like quantities.",
          };
    case "price":
      return priceRatio >= 0.5
        ? { ok: true }
        : {
            ok: false,
            reason: "Sample values do not look like prices.",
          };
    case "sku":
      return formattedMoneyRatio >= 0.5 ||
        longTextRatio >= 0.5 ||
        urlRatio >= 0.5 ||
        (proseRatio >= 0.5 && codeRatio < 0.5)
        ? {
            ok: false,
            reason:
              "Sample values look like prices or names, not item codes.",
          }
        : { ok: true };
    case "name":
      return priceRatio >= 0.5 ||
        numericRatio >= 0.5 ||
        dateRatio >= 0.5 ||
        urlRatio >= 0.5 ||
        (codeRatio >= 0.8 && proseRatio < 0.2)
        ? {
            ok: false,
            reason:
              "Sample values look like prices, dates or item codes, not product names.",
          }
        : { ok: true };
    case "width":
    case "depth":
    case "height":
      return numericRatio >= 0.5
        ? { ok: true }
        : {
            ok: false,
            reason: "Sample values are not numbers.",
          };
    case "dimensions_text":
      return sampleRatio(values, (value) => /\d/.test(value)) >= 0.5
        ? { ok: true }
        : {
            ok: false,
            reason: "Sample values do not look like dimensions.",
          };
    case "colour":
    case "material":
    case "category":
    case "description":
      return priceRatio >= 0.7 || urlRatio >= 0.7
        ? {
            ok: false,
            reason: "Sample values do not match this column type.",
          }
        : { ok: true };
    case "product_page_url":
      return urlRatio >= 0.5
        ? { ok: true }
        : {
            ok: false,
            reason: "Sample values do not look like web links.",
          };
    default:
      return { ok: true };
  }
}

export function detectFlexibleMapping(
  headers: string[],
  samples: string[][],
): FlexibleColumnSuggestion[] {
  const hasExplicitName = hasExplicitNameHeader(headers);
  const base: FlexibleColumnSuggestion[] = headers.map(
    (header, index) => {
      const values = samples
        .map((row) => row[index] ?? "")
        .slice(0, FLEXIBLE_IMPORT_SAMPLE_ROWS);
      const nonEmpty = values.filter((value) => value.trim() !== "");
      const synonym = synonymTarget(header, hasExplicitName);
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
          needsChoice: false,
        };
      }

      if (synonym) {
        let confidence = synonym.confidence;
        let reason = synonym.reason;
        let needsChoice = false;

        if (synonym.target !== "ignore") {
          const compatibility = evaluateValueCompatibility(
            synonym.target,
            values,
          );

          if (!compatibility.ok && compatibility.reason) {
            confidence = "guess";
            needsChoice = true;
            reason = `${reason}; ${compatibility.reason} Choose the correct mapping.`;
          }
        }

        return {
          header,
          index,
          target: synonym.target,
          confidence,
          reason,
          needsChoice,
        };
      }

      if (sampleRatio(values, looksLikeImageUrl) >= 0.5) {
        return {
          header,
          index,
          target: "image",
          confidence: "guess",
          reason: "Most sample values are image links",
          needsChoice: true,
        };
      }

      if (sampleRatio(values, looksLikeUrl) >= 0.5) {
        return {
          header,
          index,
          target: "product_page_url",
          confidence: "guess",
          reason: "Most sample values are web links",
          needsChoice: true,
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
          /price|cost|amount|wholesale|dealer|warehouse|whse/i.test(
            normalized,
          );

        if (hasMoneyFormat || allIntegerMoney || headerHintsPrice) {
          return {
            header,
            index,
            target: "price",
            confidence: "guess",
            reason: "Most sample values look like prices",
            needsChoice: true,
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
          needsChoice: true,
        };
      }

      return {
        header,
        index,
        target: "ignore",
        confidence: "none",
        reason: "No clear match",
        needsChoice: false,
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
      descriptionColumn.needsChoice = true;
      descriptionColumn.reason =
        "No name column; using Description as the product name";
    } else {
      const candidate = base.find((item) => {
        if (
          item.target !== "ignore" ||
          isDateOrQuantityHeader(item.header) ||
          isIgnoredHeader(normalizeHeader(item.header)) ||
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
        candidate.needsChoice = true;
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
      candidate.needsChoice = true;
      candidate.reason = "Sample values look like item codes";
    }
  }

  const byTarget = new Map<
    FlexibleTargetField,
    FlexibleColumnSuggestion[]
  >();

  for (const suggestion of base) {
    if (!SINGLE_VALUE_TARGETS.has(suggestion.target)) {
      continue;
    }

    const group = byTarget.get(suggestion.target) ?? [];
    group.push(suggestion);
    byTarget.set(suggestion.target, group);
  }

  for (const [target, group] of byTarget.entries()) {
    if (group.length < 2) {
      continue;
    }

    for (const suggestion of group) {
      suggestion.confidence = "guess";
      suggestion.needsChoice = true;
      suggestion.reason = `Multiple columns could be ${FLEXIBLE_TARGET_LABELS[target]}; choose the correct one.`;
    }
  }

  for (const suggestion of base) {
    suggestion.needsChoice =
      suggestion.needsChoice === true ||
      (suggestion.confidence === "guess" &&
        suggestion.target !== "ignore");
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
  const text = normalizeSupplierText(value);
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
