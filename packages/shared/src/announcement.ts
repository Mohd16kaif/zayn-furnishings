// Owner-editable storefront announcement bar.
//
// The configuration is stored as a single JSON value under the
// `announcement_bar` key of the existing key/value `store_settings` table,
// so no schema migration is required. These helpers are shared by the API
// (validation + public filtering) and the web app (rendering + close hash).

export const ANNOUNCEMENT_STYLES = ["gold", "walnut", "ivory"] as const;

export type AnnouncementStyle = (typeof ANNOUNCEMENT_STYLES)[number];

export const ANNOUNCEMENT_MESSAGE_MAX = 120;
export const ANNOUNCEMENT_LINK_LABEL_MAX = 30;

export interface AnnouncementBarConfig {
  enabled: boolean;
  message: string;
  link_label: string | null;
  link_path: string | null;
  style: AnnouncementStyle;
  starts_at: string | null;
  ends_at: string | null;
}

export function defaultAnnouncementBar(): AnnouncementBarConfig {
  return {
    enabled: false,
    message: "",
    link_label: null,
    link_path: null,
    style: "gold",
    starts_at: null,
    ends_at: null,
  };
}

export function isAnnouncementStyle(
  value: unknown,
): value is AnnouncementStyle {
  return (
    typeof value === "string" &&
    (ANNOUNCEMENT_STYLES as readonly string[]).includes(value)
  );
}

export function isValidAnnouncementDate(
  value: string | null | undefined,
): boolean {
  if (value === null || value === undefined || value === "") {
    return true;
  }

  return !Number.isNaN(Date.parse(value));
}

/**
 * Returns an error message for an invalid announcement link, or null when
 * valid. Announcement links must be internal storefront paths that start
 * with a single "/". Empty links are allowed.
 */
export function validateAnnouncementLinkPath(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const link = value.trim();

  if (!link) {
    return null;
  }

  const normalized = link.replace(/\\/g, "/");

  if (
    normalized.startsWith("/") &&
    !normalized.startsWith("//") &&
    !/\s/.test(normalized)
  ) {
    return null;
  }

  return "Enter a link path starting with / (for example /sale). External links are not allowed.";
}

function safeText(
  value: unknown,
  max: number,
): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().slice(0, max);
}

function safeNullableText(
  value: unknown,
  max: number,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const text = value.trim().slice(0, max);

  return text ? text : null;
}

function safeDate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const time = Date.parse(value);

  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** Coerce a stored/unknown value into a complete, safe configuration. */
export function normalizeAnnouncementBar(
  value: unknown,
): AnnouncementBarConfig {
  const fallback = defaultAnnouncementBar();

  if (typeof value !== "object" || value === null) {
    return fallback;
  }

  const candidate = value as Record<string, unknown>;

  return {
    enabled: candidate.enabled === true,
    message: safeText(candidate.message, ANNOUNCEMENT_MESSAGE_MAX),
    link_label: safeNullableText(
      candidate.link_label,
      ANNOUNCEMENT_LINK_LABEL_MAX,
    ),
    link_path:
      validateAnnouncementLinkPath(
        typeof candidate.link_path === "string"
          ? candidate.link_path
          : null,
      ) === null
        ? safeNullableText(candidate.link_path, 500)
        : null,
    style: isAnnouncementStyle(candidate.style)
      ? candidate.style
      : fallback.style,
    starts_at: safeDate(candidate.starts_at),
    ends_at: safeDate(candidate.ends_at),
  };
}

/**
 * True when the bar should be shown right now. Times are stored as ISO
 * timestamps and compared in UTC (the store has no timezone setting).
 */
export function isAnnouncementBarActive(
  config: AnnouncementBarConfig,
  now: Date = new Date(),
): boolean {
  if (!config.enabled || !config.message.trim()) {
    return false;
  }

  const nowMs = now.getTime();

  if (config.starts_at) {
    const startMs = Date.parse(config.starts_at);

    if (!Number.isNaN(startMs) && nowMs < startMs) {
      return false;
    }
  }

  if (config.ends_at) {
    const endMs = Date.parse(config.ends_at);

    if (!Number.isNaN(endMs) && nowMs > endMs) {
      return false;
    }
  }

  return true;
}

/**
 * Stable short hash of the message, used as the localStorage key so a new
 * message becomes visible again after the previous one was dismissed.
 */
export function announcementMessageHash(message: string): string {
  let hash = 0x811c9dc5;

  for (let index = 0; index < message.length; index += 1) {
    hash ^= message.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(36);
}
