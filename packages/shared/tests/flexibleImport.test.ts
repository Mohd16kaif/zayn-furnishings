import { describe, expect, it } from "vitest";
import {
  AUTO_COFFEE_END,
  allCapsDefault,
  costToSellingCents,
  detectFlexibleMapping,
  dimensionToInches,
  headerFingerprint,
  parseCostMultiplier,
  priceToCents,
  readableName,
  resolveCategorySlug,
  sentenceCase,
  splitImageCell,
  suggestCategorySlug,
} from "../src/flexibleImport";

describe("flexible import detection", () => {
  it("detects renamed and reordered columns from names and content", () => {
    const headers = [
      "Item Number",
      "Title",
      "Color",
      "Item Length",
      "Item Width",
      "Item Height",
      "Main Product Image",
      "Cost",
      "Long Story",
    ];
    const samples = [
      [
        "SKU-1",
        "Blue Chair",
        "Blue",
        "24.5",
        "20",
        "33",
        "https://example.test/a.jpg",
        "1299.00",
        "A comfortable chair with a tall back and a soft seat for the living room, with a sturdy frame and a hand-finished surface.",
      ],
      [
        "SKU-2",
        "Red Chair",
        "Red",
        "25",
        "21",
        "34",
        "https://example.test/b.jpg",
        "899.00",
        "A second long description that is comfortably over one hundred and twenty characters and continues with more detail about the finish.",
      ],
    ];
    const mapping = detectFlexibleMapping(headers, samples);
    const byHeader = Object.fromEntries(
      mapping.map((item) => [item.header, item.target]),
    );

    expect(byHeader["Item Number"]).toBe("sku");
    expect(byHeader.Title).toBe("name");
    expect(byHeader.Color).toBe("colour");
    expect(byHeader["Item Length"]).toBe("depth");
    expect(byHeader["Item Width"]).toBe("width");
    expect(byHeader["Item Height"]).toBe("height");
    expect(byHeader["Main Product Image"]).toBe("image");
    expect(byHeader.Cost).toBe("price");
    expect(byHeader["Long Story"]).toBe("description");
  });

  it("detects image links and long text without header hints", () => {
    const headers = ["Link", "Story"];
    const samples = [
      [
        "https://example.test/media/1.jpg",
        "A".repeat(150),
      ],
      [
        "https://example.test/media/2.png",
        "B".repeat(150),
      ],
    ];
    const mapping = detectFlexibleMapping(headers, samples);

    expect(mapping.find((item) => item.header === "Link")?.target).toBe(
      "image",
    );
    expect(mapping.find((item) => item.header === "Story")?.target).toBe(
      "description",
    );
  });

  it("defaults ALL CAPS conversion on only above 60 percent", () => {
    const headers = ["Display Name", "Name"];
    const mapping = detectFlexibleMapping(headers, []);
    const upperRows = [
      ["BLUE CHAIR", "A1"],
      ["RED CHAIR", "A2"],
      ["GREEN CHAIR", "A3"],
    ];
    const mixedRows = [
      ["Blue Chair", "A1"],
      ["Red Chair", "A2"],
      ["GREEN CHAIR", "A3"],
    ];

    expect(allCapsDefault(headers, upperRows, mapping)).toBe(true);
    expect(allCapsDefault(headers, mixedRows, mapping)).toBe(false);
  });

  it("makes an order-insensitive header fingerprint", () => {
    expect(headerFingerprint(["Name", "Price", "Color"])).toBe(
      headerFingerprint(["color", "name", "price"]),
    );
    expect(headerFingerprint(["Name", "Price"])).not.toBe(
      headerFingerprint(["Name", "Cost"]),
    );
  });
});

describe("flexible import conversion rules", () => {
  it("converts ALL CAPS names to readable title case", () => {
    expect(readableName("CHARLIE-BLUE-CH W/LED")).toBe(
      "Charlie-Blue-CH With LED",
    );
    expect(readableName("QUEEN BED")).toBe("Queen Bed");
    expect(readableName("KING BED WITH LED")).toBe(
      "King Bed With LED",
    );
  });

  it("converts sentence-case descriptions", () => {
    expect(sentenceCase("A LOUNGE CHAIR WITH A TALL BACK")).toBe(
      "A lounge chair with a tall back",
    );
  });

  it("parses dollar prices with commas and cents", () => {
    expect(priceToCents("$1,299.00", "dollars")).toEqual({
      ok: true,
      cents: 129900,
    });
    expect(priceToCents("129900", "cents")).toEqual({
      ok: true,
      cents: 129900,
    });
    expect(priceToCents("", "dollars")).toEqual({ ok: true, cents: 0 });
  });

  it("converts centimetres to inches", () => {
    expect(dimensionToInches("254", "centimeters")).toEqual({
      ok: true,
      value: 100,
    });
    expect(dimensionToInches("24.5", "inches")).toEqual({
      ok: true,
      value: 24.5,
    });
  });

  it("splits and deduplicates image URLs", () => {
    expect(
      splitImageCell(
        "https://a.test/1.jpg, https://a.test/1.jpg;https://a.test/2.png",
      ),
    ).toEqual(["https://a.test/1.jpg", "https://a.test/2.png"]);
    expect(splitImageCell("http://a.test/1.jpg")).toEqual([]);
  });

  it("parses cost multipliers and rounds selling prices to integer cents", () => {
    expect(parseCostMultiplier("1.65")).toMatchObject({
      ok: true,
      value: "1.65",
      scaled: 165,
      scale: 100,
    });
    expect(parseCostMultiplier("")).toMatchObject({ ok: false });
    expect(parseCostMultiplier("0")).toMatchObject({ ok: false });
    expect(parseCostMultiplier("1.23456")).toMatchObject({ ok: false });
    expect(parseCostMultiplier("1200")).toMatchObject({ ok: false });
    expect(costToSellingCents(1234, "1.65")).toEqual({
      ok: true,
      cents: 2036,
    });
    expect(costToSellingCents(1001, "1.65")).toEqual({
      ok: true,
      cents: 1652,
    });
    expect(costToSellingCents(1, "1.5")).toEqual({
      ok: true,
      cents: 2,
    });
    expect(costToSellingCents(10000, "1.005")).toEqual({
      ok: true,
      cents: 10050,
    });
    expect(costToSellingCents(100, "2")).toEqual({
      ok: true,
      cents: 200,
    });
    expect(costToSellingCents(10000000, "1.65")).toMatchObject({
      ok: false,
    });
    expect(costToSellingCents(100, "")).toMatchObject({ ok: false });
  });

  it("suggests converter categories and no-category values", () => {
    const categories = [
      { slug: "beds", name: "Beds" },
      { slug: "dining-benches", name: "Dining Benches" },
    ];

    expect(suggestCategorySlug("Bedroom / Beds", categories)).toBe("beds");
    expect(
      suggestCategorySlug("Occasional / Coffee and End Tables", categories),
    ).toBe(AUTO_COFFEE_END);
    expect(suggestCategorySlug("Bedroom / Benches", categories)).toBe(
      null,
    );
    expect(suggestCategorySlug("Beds", categories)).toBe("beds");
    expect(
      resolveCategorySlug(
        "Occasional / Coffee and End Tables",
        { "Occasional / Coffee and End Tables": AUTO_COFFEE_END },
        "Marlow End Table",
      ),
    ).toBe("end-tables");
    expect(
      resolveCategorySlug(
        "Occasional / Coffee and End Tables",
        { "Occasional / Coffee and End Tables": AUTO_COFFEE_END },
        "Marlow Coffee Table",
      ),
    ).toBe("coffee-tables");
  });
});
