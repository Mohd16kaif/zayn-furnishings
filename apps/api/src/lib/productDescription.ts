const SHORT_DESCRIPTION_LIMIT = 110;

export function shortProductDescription(
  description: string | null | undefined,
): string | null {
  if (typeof description !== "string") {
    return null;
  }

  const text = description.replace(/\s+/g, " ").trim();

  if (!text) {
    return null;
  }

  const firstSentence = /^[\s\S]*?[.!?](?=\s|$)/.exec(text)?.[0]?.trim();
  const candidate = firstSentence ?? text;

  if (candidate.length <= SHORT_DESCRIPTION_LIMIT) {
    return candidate;
  }

  const clipped = candidate.slice(0, SHORT_DESCRIPTION_LIMIT);
  const lastSpace = clipped.lastIndexOf(" ");
  const atWordBoundary =
    lastSpace > 0 ? clipped.slice(0, lastSpace) : clipped;

  return atWordBoundary.trim() || null;
}
