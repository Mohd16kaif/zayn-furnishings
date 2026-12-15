export const PAGES_PUBLISHED = {
  about: false,
  contact: false,
  faq: true,
  delivery: true,
  returns: true,
  privacy: false,
  terms: false,
  accessibility: false,
} as const;

export type PublishedPageKey = keyof typeof PAGES_PUBLISHED;

export function isPagePublished(key: PublishedPageKey): boolean {
  return PAGES_PUBLISHED[key];
}

// The owner's content blocks of type "page" may later feed these routes.
// Do not wire that until real, approved text exists.
