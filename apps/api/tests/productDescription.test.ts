import { describe, expect, it } from "vitest";
import { shortProductDescription } from "../src/lib/productDescription";

const LONG_SENTENCE =
  "This generous sectional is built with a kiln-dried hardwood frame and wrapped in a soft performance fabric that is designed for everyday living.";

describe("shortProductDescription", () => {
  it("returns null for missing or blank descriptions", () => {
    expect(shortProductDescription(null)).toBeNull();
    expect(shortProductDescription(undefined)).toBeNull();
    expect(shortProductDescription("   \n\t ")).toBeNull();
  });

  it("returns a short first sentence as-is", () => {
    expect(
      shortProductDescription(
        "A solid oak table. It is finished by hand.",
      ),
    ).toBe("A solid oak table.");
  });

  it("returns text without sentence punctuation when it is short", () => {
    expect(shortProductDescription("Soft woven linen")).toBe("Soft woven linen");
  });

  it("clips a long sentence at a word boundary", () => {
    const result = shortProductDescription(LONG_SENTENCE);

    expect(result).not.toBeNull();
    expect(result!.length).toBeLessThanOrEqual(110);
    expect(LONG_SENTENCE.startsWith(result!)).toBe(true);
    expect(LONG_SENTENCE[result!.length]).toBe(" ");
  });

  it("normalizes whitespace before clipping", () => {
    const result = shortProductDescription(
      "  A   chair\nwith\tsoft cushions and a narrow frame that fits small rooms without feeling cramped or heavy.  ",
    );

    expect(result).toBe(
      "A chair with soft cushions and a narrow frame that fits small rooms without feeling cramped or heavy.",
    );
  });
});
