import { normalizeHost } from "./imageDownload";
import {
  closestElement,
  elementLabel,
  findElements,
  getAttr,
  hasAttr,
  isHiddenElement,
  parseHtml,
  textContent,
  type HtmlElementNode,
} from "./supplierPhotoHtml";

export type ParsedSupplierPage = {
  url: string;
  title: string;
  titleLines: string[];
  breadcrumbLines: string[];
  breadcrumbTrail: string[];
  description: string | null;
  galleryImageCandidates: string[][];
  blockedReason: string | null;
};

export type SupplierPageModelCheck =
  | { ok: true }
  | { ok: false; reason: string };

export type SupplierPhotoProvider = {
  id: string;
  label: string;
  pageHosts: readonly string[];
  imageHosts: readonly string[];
  parseProductPage: (html: string, pageUrl: string) => ParsedSupplierPage;
};

const PRICE_LABEL_RE =
  /\b(?:price|prices|msrp|retail(?:\s*price)?|sale(?:\s*price)?|discount|promotion|promo|map(?:\s*price)?|cost|financing|monthly)\b/i;
const CURRENCY_RE = /(?:US\$|\$|€|£)\s?\d[\d,]*(?:\.\d{1,2})?/gi;
const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp)(?:[?#]|$)/i;
const DISALLOWED_IMAGE_EXT_RE = /\.(?:svg|gif|ico|mp4|webm|mov|avi|pdf)(?:[?#]|$)/i;
const IMAGE_NOISE_RE =
  /(?:^|[^a-z0-9])(?:logo|logos|icon|icons|swatch|swatches|sprite|badge|flag|payment|social|avatar|placeholder|spinner|loading|banner|cursor|arrow|play|video|videos|tiny)(?:[^a-z0-9]|$)/i;
const IMAGE_NOISE_URL_RE =
  /\/thumbs?\/|thumbnail|[-_]thumb(?:nail)?(?:[-_.]|$)|[-_]tiny(?:[-_.]|$)|\/logo|icon|swatch|sprite|placeholder|no-image|coming-soon/i;
const GALLERY_RE =
  /gallery|product[-_ ]?(?:image|photo|media|picture|pictures|gallery|slider|carousel)|main[-_ ]?(?:image|photo|gallery|media)|zoom|slideshow|carousel|swiper|slider|fotorama|slick|magnify/i;
const EXCLUDED_CLASS_RE =
  /related|recommend|upsell|cross[-_]?sell|recent|bestseller|you[-_ ]?may|also[-_ ]?like|also[-_ ]?bought|customer[-_ ]?also|similar|modal|popup|drawer|offcanvas|lightbox|fancybox|magnific|quickview|quick[-_]?view|tooltip|dropdown/i;
const MAIN_AREA_RE =
  /(?:^|[\s_-])(?:product|main|content|page)(?:[\s_-]|$)|product[-_ ]?(?:detail|info|single|view|page|gallery|image|photo)/i;
const EXCLUDED_TAGS = new Set([
  "header",
  "footer",
  "nav",
  "aside",
  "video",
  "script",
  "style",
  "svg",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "dialog",
]);

function cleanText(value: string): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function containsPrice(value: string): boolean {
  const text = String(value ?? "");

  return (
    PRICE_LABEL_RE.test(text) ||
    /(?:US\$|\$|€|£)\s?\d/.test(text)
  );
}

export function sanitizeNoPrices(value: string): string {
  const lines = String(value ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line && !containsPrice(line));

  return lines
    .map((line) =>
      line
        .replace(CURRENCY_RE, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n")
    .trim();
}

function validateHostUrl(
  raw: string,
  hosts: readonly string[],
): URL | null {
  if (!raw || typeof raw !== "string") {
    return null;
  }

  try {
    const parsed = new URL(raw.trim());

    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }

    if (!hosts.includes(normalizeHost(parsed.hostname))) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function validateSupplierPageUrl(
  raw: string,
  provider: SupplierPhotoProvider,
): URL | null {
  return validateHostUrl(raw, provider.pageHosts);
}

export function validateSupplierImageUrl(
  raw: string,
  provider: SupplierPhotoProvider,
): URL | null {
  return validateHostUrl(raw, provider.imageHosts);
}

export function resolveSupplierRedirectUrl(
  location: string,
  currentUrl: string,
  provider: SupplierPhotoProvider,
): URL | null {
  try {
    return validateSupplierPageUrl(
      new URL(location, currentUrl).href,
      provider,
    );
  } catch {
    return null;
  }
}

export function normalizeModel(value: string): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

const MODEL_TOKEN_RE = /^[\x21-\x7E]+$/;
const MODEL_TOKEN_HAS_ALNUM_RE = /[A-Za-z0-9]/;

function stripModelLabel(value: string): string {
  return value
    .replace(
      /^(?:(?:model(?:\s*(?:no\.?|number|#))?|sku|item(?:\s*(?:#|number))?))(?![A-Za-z0-9])(?:\s*[:#：-]\s*|\s+)/i,
      "",
    )
    .trim();
}

function isModelToken(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 120 &&
    MODEL_TOKEN_RE.test(value) &&
    MODEL_TOKEN_HAS_ALNUM_RE.test(value)
  );
}

function modelCandidateFromLine(line: string): string | null {
  const cleaned = cleanText(line).replace(/^#+/, "").trim();

  if (!cleaned || cleaned.length > 160) {
    return null;
  }

  const stripped = stripModelLabel(cleaned);
  const value = stripped || cleaned;

  return isModelToken(value) ? value : null;
}

function fallbackCandidatesFromLine(
  line: string,
  target: string,
): string[] {
  const cleaned = cleanText(line).replace(/^#+/, "").trim();

  if (!cleaned || cleaned.length > 240) {
    return [];
  }

  const stripped = stripModelLabel(cleaned);
  const value = stripped || cleaned;
  const tokens = value
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(isModelToken);
  const exact = tokens.filter((token) => normalizeModel(token) === target);
  const mixed = tokens.filter(
    (token) => /[A-Za-z]/.test(token) && /\d/.test(token),
  );
  const numeric = tokens.filter(
    (token) => /\d/.test(token) && token.length >= 2,
  );

  if (exact.length > 0) {
    return exact;
  }

  if (mixed.length > 0) {
    return mixed;
  }

  return numeric;
}

export function checkSupplierPageModel(
  page: Pick<ParsedSupplierPage, "titleLines" | "breadcrumbLines">,
  sku: string,
): SupplierPageModelCheck {
  const target = normalizeModel(sku);
  const lines = [
    ...(page.titleLines ?? []),
    ...(page.breadcrumbLines ?? []),
  ];
  const candidates: string[] = [];

  for (const line of lines) {
    const value = modelCandidateFromLine(line);

    if (
      value &&
      (/\d/.test(value) || normalizeModel(value) === target)
    ) {
      candidates.push(value);
    }
  }

  if (candidates.length === 0) {
    for (const line of lines) {
      for (const value of fallbackCandidatesFromLine(line, target)) {
        if (
          /\d/.test(value) ||
          normalizeModel(value) === target
        ) {
          candidates.push(value);
        }
      }
    }
  }

  const unique = [
    ...new Set(candidates.map(normalizeModel).filter(Boolean)),
  ];

  if (unique.length === 0) {
    return {
      ok: false,
      reason:
        "Model was not found in the visible product title or breadcrumb.",
    };
  }

  if (unique.length !== 1 || unique[0] !== target) {
    const found = candidates.slice(0, 4).join(", ");

    return {
      ok: false,
      reason: `Model on page (${found}) does not match SKU.`,
    };
  }

  return { ok: true };
}

function absoluteUrl(
  raw: string | null | undefined,
  pageUrl: string,
): string | null {
  try {
    const value = String(raw ?? "").trim();

    if (
      !value ||
      /^(?:data|blob|javascript|mailto|tel):/i.test(value)
    ) {
      return null;
    }

    const parsed = new URL(value, pageUrl);

    return ["http:", "https:"].includes(parsed.protocol)
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

function parseSrcset(value: string): string | null {
  const entries = String(value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const pieces = part.split(/\s+/);
      const width = Number(
        /^(\d+)w$/i.exec(pieces[1] ?? "")?.[1] ??
          /^(\d+)x$/i.exec(pieces[1] ?? "")?.[1],
      );

      return {
        url: pieces[0],
        score: Number.isFinite(width) ? width : 0,
      };
    })
    .filter((entry) => entry.url);

  if (entries.length === 0) {
    return null;
  }

  entries.sort((left, right) => right.score - left.score);

  return entries[0].url;
}

function hasExcludedGalleryAncestor(
  element: HtmlElementNode,
): boolean {
  if (isHiddenElement(element)) {
    return true;
  }

  let current: HtmlElementNode | null = element;

  while (current && current.tag !== "#document") {
    if (EXCLUDED_TAGS.has(current.tag)) {
      return true;
    }

    const role = (getAttr(current, "role") ?? "").toLowerCase();

    if (role === "dialog" || role === "menu") {
      return true;
    }

    if (EXCLUDED_CLASS_RE.test(elementLabel(current))) {
      return true;
    }

    current = current.parent;
  }

  return false;
}

function isInMainArea(element: HtmlElementNode): boolean {
  let current: HtmlElementNode | null = element;

  for (let depth = 0; current && depth < 12; depth += 1) {
    if (
      current.tag === "main" ||
      (getAttr(current, "role") ?? "").toLowerCase() === "main"
    ) {
      return true;
    }

    if (MAIN_AREA_RE.test(elementLabel(current))) {
      return true;
    }

    current = current.parent;
  }

  return false;
}

function isInGallery(element: HtmlElementNode): boolean {
  let current: HtmlElementNode | null = element;

  for (let depth = 0; current && depth < 8; depth += 1) {
    if (
      hasAttr(current, "data-gallery") ||
      hasAttr(current, "data-zoom") ||
      hasAttr(current, "data-lightbox")
    ) {
      return true;
    }

    if (GALLERY_RE.test(elementLabel(current))) {
      return true;
    }

    current = current.parent;
  }

  return false;
}

function elementContext(element: HtmlElementNode): string {
  const parts: string[] = [];
  let current: HtmlElementNode | null = element;

  for (let depth = 0; current && depth < 6; depth += 1) {
    const label = elementLabel(current);

    if (label) {
      parts.push(label);
    }

    current = current.parent;
  }

  return parts.join(" ");
}

function imageCandidateAllowed(
  entry: { alt: string; context: string },
  url: string,
): boolean {
  if (!url || DISALLOWED_IMAGE_EXT_RE.test(url)) {
    return false;
  }

  try {
    const parsed = new URL(url);

    if (IMAGE_NOISE_URL_RE.test(parsed.pathname + parsed.search)) {
      return false;
    }
  } catch {
    return false;
  }

  const context = `${entry.alt ?? ""} ${entry.context ?? ""}`.trim();

  return !IMAGE_NOISE_RE.test(context);
}

type GalleryEntry = {
  srcs: string[];
  alt: string;
  context: string;
};

function collectGalleryImageCandidates(
  root: HtmlElementNode,
  pageUrl: string,
): string[][] {
  const entries: GalleryEntry[] = [];
  const seenEntryKeys = new Set<string>();

  const addEntry = (
    element: HtmlElementNode,
    rawSrcs: Array<string | null | undefined>,
    extra: { alt?: string; context?: string } = {},
  ): void => {
    if (hasExcludedGalleryAncestor(element)) {
      return;
    }

    if (!isInGallery(element) || !isInMainArea(element)) {
      return;
    }

    const srcs: string[] = [];

    for (const raw of rawSrcs) {
      const url = absoluteUrl(raw, pageUrl);

      if (url && !srcs.includes(url)) {
        srcs.push(url);
      }
    }

    if (srcs.length === 0) {
      return;
    }

    const alt = cleanText(
      extra.alt ??
        getAttr(element, "alt") ??
        getAttr(element, "title") ??
        getAttr(element, "aria-label") ??
        "",
    );
    const context = cleanText(
      `${extra.context ?? ""} ${elementLabel(element)}`,
    );
    const key = `${srcs[0]}|${alt}|${context}`;

    if (seenEntryKeys.has(key)) {
      return;
    }

    seenEntryKeys.add(key);
    entries.push({ srcs: srcs.slice(0, 8), alt, context });
  };

  for (const anchor of findElements(root, (element) => element.tag === "a")) {
    const href = getAttr(anchor, "href") ?? "";

    if (!IMAGE_EXT_RE.test(href)) {
      continue;
    }

    const innerImage = findElements(
      anchor,
      (element) => element.tag === "img",
    )[0];

    addEntry(anchor, [href], {
      alt:
        (innerImage ? getAttr(innerImage, "alt") : null) ??
        getAttr(anchor, "title") ??
        getAttr(anchor, "aria-label") ??
        textContent(anchor),
      context: elementContext(anchor),
    });
  }

  for (const image of findElements(root, (element) => element.tag === "img")) {
    const linkedAnchor = closestElement(
      image,
      (element) =>
        element.tag === "a" &&
        IMAGE_EXT_RE.test(getAttr(element, "href") ?? ""),
    );

    if (linkedAnchor) {
      continue;
    }

    const srcs: Array<string | null | undefined> = [];

    for (const attr of [
      "data-large",
      "data-large-src",
      "data-zoom-image",
      "data-zoom",
      "data-full",
      "data-full-src",
      "data-highres",
      "data-original",
      "data-image",
      "data-src",
    ]) {
      const value = getAttr(image, attr);

      if (value) {
        srcs.push(value);
      }
    }

    const srcset =
      parseSrcset(getAttr(image, "data-srcset") ?? "") ??
      parseSrcset(getAttr(image, "srcset") ?? "");

    if (srcset) {
      srcs.push(srcset);
    }

    srcs.push(getAttr(image, "src"));
    addEntry(image, srcs);
  }

  for (const element of findElements(
    root,
    (candidate) =>
      candidate.tag !== "img" &&
      [
        "data-image",
        "data-large",
        "data-zoom-image",
        "data-full",
      ].some((attr) => hasAttr(candidate, attr)),
  )) {
    const srcs: Array<string | null | undefined> = [];

    for (const attr of [
      "data-large",
      "data-zoom-image",
      "data-full",
      "data-image",
    ]) {
      const value = getAttr(element, attr);

      if (value) {
        srcs.push(value);
      }
    }

    addEntry(element, srcs, {
      alt:
        getAttr(element, "aria-label") ??
        getAttr(element, "title") ??
        "",
      context: elementContext(element),
    });
  }

  const candidates: string[][] = [];
  const seenUrls = new Set<string>();

  for (const entry of entries) {
    const allowed = entry.srcs.filter((url) =>
      imageCandidateAllowed(entry, url),
    );
    const unseen = allowed.filter((url) => !seenUrls.has(url));

    if (unseen.length === 0) {
      continue;
    }

    for (const url of unseen) {
      seenUrls.add(url);
    }

    candidates.push(unseen);
  }

  return candidates;
}

function titleAreaLines(root: HtmlElementNode): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  const addLine = (value: string): void => {
    const cleaned = cleanText(value);

    if (!cleaned || seen.has(cleaned)) {
      return;
    }

    seen.add(cleaned);
    lines.push(cleaned);

    const segments = cleaned
      .split(/\s+(?:--|[-–—|])\s+|\s*--\s*/)
      .map((part) => cleanText(part))
      .filter((part) => part && part !== cleaned);

    for (const segment of segments) {
      if (!seen.has(segment)) {
        seen.add(segment);
        lines.push(segment);
      }
    }
  };

  for (const title of findElements(root, (element) => element.tag === "title")) {
    addLine(textContent(title));
  }

  for (const element of findElements(root, (candidate) => {
    if (candidate.tag === "#document" || isHiddenElement(candidate)) {
      return false;
    }

    if (candidate.tag === "h1") {
      return true;
    }

    const itemprop = (getAttr(candidate, "itemprop") ?? "").toLowerCase();

    if (["name", "sku", "mpn"].includes(itemprop)) {
      return true;
    }

    return /product[-_]?(?:title|name|model)|model[-_]?(?:number|no)|product__title|product__name/i.test(
      elementLabel(candidate),
    );
  })) {
    addLine(textContent(element));
  }

  return lines;
}

function splitBreadcrumbText(text: string): string[] {
  const cleaned = cleanText(text);

  if (!cleaned) {
    return [];
  }

  return cleaned
    .split(/\s*[>›»→]\s*|\s+\/\s+/)
    .map((part) => cleanText(part))
    .filter((part) => MODEL_TOKEN_HAS_ALNUM_RE.test(part));
}

function breadcrumbEntries(root: HtmlElementNode): string[][] {
  const matchingContainers = findElements(root, (element) => {
    if (isHiddenElement(element)) {
      return false;
    }

    const ariaLabel = (getAttr(element, "aria-label") ?? "").toLowerCase();
    const itemType = (getAttr(element, "itemtype") ?? "").toLowerCase();

    return (
      ariaLabel.includes("breadcrumb") ||
      /breadcrumb/i.test(elementLabel(element)) ||
      itemType.includes("breadcrumblist")
    );
  });
  const containers = matchingContainers.filter(
    (container) =>
      !matchingContainers.some(
        (other) =>
          other !== container && closestElement(container.parent ?? container, (ancestor) => ancestor === other) !== null,
      ),
  );
  const entries: string[][] = [];

  for (const container of containers) {
    const containerText = cleanText(textContent(container));
    const hasBreadcrumbSeparator = /[>›»→]|\s\/\s/.test(
      containerText,
    );
    let items = findElements(
      container,
      (element) => element.tag === "li" && !isHiddenElement(element),
    );

    if (items.length === 0) {
      items = findElements(
        container,
        (element) =>
          (element.tag === "a" || element.tag === "span") &&
          !isHiddenElement(element),
      );
    }

    if (hasBreadcrumbSeparator) {
      const segments = splitBreadcrumbText(containerText);

      if (segments.length > 0) {
        entries.push(segments);
        continue;
      }
    }

    if (items.length > 0) {
      const segments: string[] = [];

      for (const item of items) {
        segments.push(...splitBreadcrumbText(textContent(item)));
      }

      if (segments.length > 0) {
        entries.push(segments);
      }
      continue;
    }

    const fallback = splitBreadcrumbText(containerText);

    if (fallback.length > 0) {
      entries.push(fallback);
    }
  }

  return entries;
}

function breadcrumbData(root: HtmlElementNode): {
  lines: string[];
  trail: string[];
} {
  const entries = breadcrumbEntries(root);
  const lines: string[] = [];
  let trail: string[] = [];

  for (const segments of entries) {
    const last = segments[segments.length - 1];

    if (last) {
      lines.push(last);
    }

    if (segments.length > trail.length) {
      trail = segments;
    }
  }

  return { lines, trail };
}

function extractDescription(root: HtmlElementNode): string | null {
  const candidates: string[] = [];
  const add = (value: string): void => {
    const text = sanitizeNoPrices(value);

    if (text.length >= 10) {
      candidates.push(text);
    }
  };

  for (const meta of findElements(root, (element) => element.tag === "meta")) {
    const name = (getAttr(meta, "name") ?? "").toLowerCase();
    const property = (getAttr(meta, "property") ?? "").toLowerCase();

    if (
      name === "description" ||
      property === "og:description"
    ) {
      add(getAttr(meta, "content") ?? "");
    }
  }

  for (const element of findElements(root, (candidate) => {
    if (
      candidate.tag === "#document" ||
      ["body", "html", "main"].includes(candidate.tag) ||
      isHiddenElement(candidate)
    ) {
      return false;
    }

    return /description|overview|story/i.test(elementLabel(candidate));
  })) {
    let text = cleanText(textContent(element));
    text = text.replace(
      /^(?:product\s+description|product\s+overview|description|overview|story)\s*[:\-]?\s*/i,
      "",
    );

    if (text) {
      add(text);
    }
  }

  return candidates[0] ?? null;
}

function detectBlockedReason(
  root: HtmlElementNode,
  pageUrl: string,
  title: string,
): string | null {
  try {
    const pathname = new URL(pageUrl).pathname.toLowerCase();

    if (
      /\/(?:login|signin|sign-in|auth)(?:\/|$)/.test(pathname) ||
      /\/(?:account|user)\/login(?:\/|$)/.test(pathname)
    ) {
      return "The site redirected to a login page.";
    }
  } catch {
    // Ignore invalid URLs here; the caller validates the URL.
  }

  const hasPasswordInput = findElements(
    root,
    (element) =>
      element.tag === "input" &&
      (getAttr(element, "type") ?? "").toLowerCase() === "password",
  ).length > 0;

  if (hasPasswordInput) {
    return "A login form was detected.";
  }

  const text = `${title}\n${textContent(root)}`.toLowerCase();

  for (const pattern of [
    /access denied/,
    /you do not have permission/,
    /session (?:has )?expired/,
    /please (?:log|sign) in/,
    /captcha/,
    /verify you are (?:a )?human/,
    /are you a robot/,
    /too many requests/,
    /rate limit/,
    /request blocked/,
    /you have been blocked/,
    /forbidden/,
  ]) {
    if (pattern.test(text)) {
      return "The site looks blocked or logged out.";
    }
  }

  return null;
}

function parseHomeleganceProductPage(
  html: string,
  pageUrl: string,
): ParsedSupplierPage {
  const root = parseHtml(html);
  const title = cleanText(
    textContent(
      findElements(root, (element) => element.tag === "title")[0] ?? root,
    ),
  );
  const titleLines = titleAreaLines(root);
  const breadcrumbs = breadcrumbData(root);
  const blockedReason = detectBlockedReason(root, pageUrl, title);

  return {
    url: pageUrl,
    title,
    titleLines,
    breadcrumbLines: breadcrumbs.lines,
    breadcrumbTrail: breadcrumbs.trail,
    description: extractDescription(root),
    galleryImageCandidates: collectGalleryImageCandidates(root, pageUrl),
    blockedReason,
  };
}

export const PHOTO_FETCH_PROVIDERS: readonly SupplierPhotoProvider[] = [
  {
    id: "homelegance",
    label: "Homelegance",
    pageHosts: ["nj.homelegance.com"],
    imageHosts: ["nj.homelegance.com"],
    parseProductPage: parseHomeleganceProductPage,
  },
];

export function resolveProviderForPageUrl(
  raw: string,
): SupplierPhotoProvider | null {
  for (const provider of PHOTO_FETCH_PROVIDERS) {
    if (validateSupplierPageUrl(raw, provider)) {
      return provider;
    }
  }

  return null;
}

export function supportedPageHosts(): string[] {
  const hosts = new Set<string>();

  for (const provider of PHOTO_FETCH_PROVIDERS) {
    provider.pageHosts.forEach((host) => hosts.add(host));
  }

  return [...hosts];
}

export function unsupportedPageUrlReason(): string {
  const hosts = supportedPageHosts();

  return hosts.length > 0
    ? `Only https://${hosts.join(
        ", https://",
      )} product pages are supported.`
    : "No supplier product page providers are configured.";
}
