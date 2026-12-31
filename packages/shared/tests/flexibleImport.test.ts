import { describe, expect, it } from "vitest";
import {
  AUTO_COFFEE_END,
  allCapsDefault,
  detectFlexibleMapping,
  dimensionToInches,
  headerFingerprint,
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

  it("maps Item to SKU, Description to Name, NJ Warehouse to Price and MSRP to Ignore", () => {
    const headers = [
      "Description",
      "Category",
      "Item",
      "NJ Warehouse",
      "MSRP",
    ];
    const samples = [
      ["Oak Chair", "Living Room", "ITEM-1", "690.00", "1380.00"],
      ["Pine Table", "Dining", "ITEM-2", "99.50", "199.00"],
    ];
    const byHeader = Object.fromEntries(
      detectFlexibleMapping(headers, samples).map((item) => [
        item.header,
        item.target,
      ]),
    );

    expect(byHeader.Description).toBe("name");
    expect(byHeader.Category).toBe("category");
    expect(byHeader.Item).toBe("sku");
    expect(byHeader["NJ Warehouse"]).toBe("price");
    expect(byHeader.MSRP).toBe("ignore");
  });

  it("checks values for prices and never guesses money values as SKU", () => {
    const byHeader = Object.fromEntries(
      detectFlexibleMapping(
        ["Description", "Dealer", "Reference"],
        [
          ["Oak Chair", "$690.00", "Oak Chair"],
          ["Pine Table", "99.50", "Pine Table"],
        ],
      ).map((item) => [item.header, item.target]),
    );

    expect(byHeader.Dealer).toBe("price");
    expect(byHeader.Dealer).not.toBe("sku");
    expect(byHeader.Reference).not.toBe("sku");
  });

  it("keeps standard template columns mappable", () => {
    const headers = [
      "sku",
      "name",
      "category_slug",
      "colour",
      "material",
      "width_in",
      "depth_in",
      "height_in",
      "dimensions_text",
      "description",
      "price",
      "key_features",
      "style",
      "assembly_required",
      "image_urls",
    ];
    const byHeader = Object.fromEntries(
      detectFlexibleMapping(headers, [
        [
          "STD-1",
          "Oak Chair",
          "beds",
          "Blue",
          "Oak",
          "20",
          "21",
          "22",
          "25W x 21D",
          "A chair.",
          "404.50",
          "Solid|Hand finished",
          "Modern",
          "yes",
          "https://example.test/a.jpg",
        ],
      ]).map((item) => [item.header, item.target]),
    );

    expect(byHeader.sku).toBe("sku");
    expect(byHeader.name).toBe("name");
    expect(byHeader.category_slug).toBe("category");
    expect(byHeader.width_in).toBe("width");
    expect(byHeader.depth_in).toBe("depth");
    expect(byHeader.height_in).toBe("height");
    expect(byHeader.dimensions_text).toBe("dimensions_text");
    expect(byHeader.description).toBe("description");
    expect(byHeader.price).toBe("price");
    expect(byHeader.key_features).toBe("key_feature");
    expect(byHeader.image_urls).toBe("image");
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

  it("maps Description to Name when no name column exists", () => {
    const headers = ["SKU", "Description", "Price"];
    const samples = [
      ["SKU-1", "Oak dining chair with a curved back", "100.00"],
    ];
    const mapping = detectFlexibleMapping(headers, samples);
    const byHeader = Object.fromEntries(
      mapping.map((item) => [item.header, item.target]),
    );

    expect(byHeader.SKU).toBe("sku");
    expect(byHeader.Description).toBe("name");
    expect(byHeader.Price).toBe("price");
  });

  it("never guesses a date or quantity column as Name", () => {
    const headers = ["SKU", "Date", "Quantity", "Product"];
    const samples = [
      [
        "SKU-1",
        "2026-12-30",
        "10 pcs",
        "Oak Chair",
      ],
    ];
    const mapping = detectFlexibleMapping(headers, samples);
    const byHeader = Object.fromEntries(
      mapping.map((item) => [item.header, item.target]),
    );

    expect(byHeader.Date).not.toBe("name");
    expect(byHeader.Quantity).not.toBe("name");
    expect(byHeader.Product).toBe("name");
  });

  it("does not use only date or quantity columns as Name", () => {
    const headers = ["SKU", "Updated", "Qty Available"];
    const samples = [["SKU-1", "12/30/2026", "5 units"]];
    const mapping = detectFlexibleMapping(headers, samples);
    const byHeader = Object.fromEntries(
      mapping.map((item) => [item.header, item.target]),
    );

    expect(byHeader.Updated).not.toBe("name");
    expect(byHeader["Qty Available"]).not.toBe("name");
    expect(mapping.some((item) => item.target === "name")).toBe(false);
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
