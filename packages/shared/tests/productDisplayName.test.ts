import { describe, expect, it } from "vitest";
import {
  cleanProductDescription,
  cleanProductName,
  cleanProductText,
  formatProductDescription,
  formatProductDisplayName,
} from "../src/productDisplayName";

describe("formatProductDisplayName", () => {
  it("hides supplier codes and expands the U6611 title-case example", () => {
    expect(formatProductDisplayName("U6611 Grey PRS + PR")).toBe(
      "Grey Power Reclining Sofa + Power Recliner",
    );
    expect(formatProductDisplayName("D6752 Dining Table")).toBe(
      "Dining Table",
    );
    expect(formatProductDisplayName("4527 Brown Daybed")).toBe(
      "Brown Daybed",
    );
    expect(
      formatProductDisplayName("D895 Bar Table With 4 D895 Bar Stools"),
    ).toBe("Bar Table With 4 Bar Stools");
    expect(
      formatProductDisplayName("Monaco White Dining Chair Kit Of 2"),
    ).toBe("Monaco White Dining Chair Kit Of 2");
  });

  it("keeps uppercase style for all-caps names", () => {
    expect(
      formatProductDisplayName(
        "U7068-GREY 10-PRS/PCRLS/PR W/LED",
      ),
    ).toBe(
      "GREY 10-POWER RECLINING SOFA/POWER CONSOLE RECLINING LOVESEAT/POWER RECLINER WITH LED",
    );
  });

  it("expands standalone tokens bounded by the allowed separators", () => {
    expect(
      formatProductDisplayName(
        "CHARLIE-BLUE-CH W/LED",
      ),
    ).toBe("CHARLIE-BLUE-CHEST WITH LED");
    expect(
      formatProductDisplayName("D03DT+D03DC-BLK 7 PC"),
    ).toBe("BLACK 7-PIECE");
    expect(
      formatProductDisplayName("D02DT+D03DC-BLK 7PC"),
    ).toBe("BLACK 7-PIECE");
    expect(
      formatProductDisplayName("D2571DT+D2571DC 9PC"),
    ).toBe("9-PIECE");
    expect(formatProductDisplayName("T2538CT+2 ET")).toBe(
      "2 END TABLE",
    );
  });

  it("hides codes while keeping quantity and size words", () => {
    expect(formatProductDisplayName("D9002 4 Black Dining Chairs")).toBe(
      "4 Black Dining Chairs",
    );
    expect(formatProductDisplayName("D06 Dark Grey Bar Stool Kit Of 2")).toBe(
      "Dark Grey Bar Stool Kit Of 2",
    );
    expect(formatProductDisplayName("U6026 Black PU 72A Glider Recliner With LED")).toBe(
      "Black PU Glider Recliner With LED",
    );
    expect(formatProductDisplayName("D2504DT And 4 D2504DC")).toBe(
      "Product",
    );
    expect(formatProductDisplayName("D1628DT + D4127DC")).toBe("Product");
  });

  it("builds weak names from the category and keeps colour and quantity", () => {
    expect(
      formatProductDisplayName("D1628DT + D4127DC", "Dining Sets"),
    ).toBe("Dining Set");
    expect(
      formatProductDisplayName("D2504DT And 4 D2504DC", "dining-sets"),
    ).toBe("Dining Set");
    expect(
      formatProductDisplayName("D1628DT + D915DC Black", "Dining Sets"),
    ).toBe("Black Dining Set");
    expect(
      formatProductDisplayName("D1628DT + 6 D915DC Grey", "Dining Sets"),
    ).toBe("Grey Dining Set With 6 Chairs");
    expect(
      formatProductDisplayName("D219DT + D915DC White", "Dining Sets"),
    ).toBe("White Dining Set");
    expect(
      formatProductDisplayName("D6752 Dining Table", "Dining Tables"),
    ).toBe("Dining Table");
    expect(
      formatProductDisplayName("D9002 Grey Dining Chair", "Dining Chairs"),
    ).toBe("Grey Dining Chair");
  });

  it("expands the trailing R suffix in the U5914 name", () => {
    expect(
      formatProductDisplayName("U5914-Grey/Black-CRLS/R"),
    ).toBe("Grey/Black-Console Reclining Loveseat/Recliner");
  });

  it("strips codes inside longer names and keeps other tokens", () => {
    expect(formatProductDisplayName("D9002DC-BL (M)")).toBe("BL (M)");
    expect(formatProductDisplayName("U6611-GREY")).toBe("GREY");
    expect(formatProductDisplayName("D2571DC")).toBe("Product");
    expect(formatProductDisplayName("D1628DT+D4127DC")).toBe("Product");
  });

  it("never expands tokens outside the whitelist", () => {
    expect(
      formatProductDisplayName(
        "U8879-CHAR W/BLK WELT-PRS W/LED&GL SS",
      ),
    ).toBe(
      "CHARCOAL WITH BLACK WELT-POWER RECLINING SOFA WITH LED&GL SS",
    );
    expect(
      formatProductDisplayName(
        "U6026-BLACK PU 72A-RS/CRLS W/ LED & SPKR",
      ),
    ).toBe(
      "BLACK PU RECLINING SOFA/CONSOLE RECLINING LOVESEAT WITH LED & SPEAKER",
    );
  });

  it("handles W/ and W/O shorthand without turning W/O into With O", () => {
    expect(formatProductDisplayName("W/LED & W/ SPEAKER")).toBe(
      "WITH LED & WITH SPEAKER",
    );
    expect(formatProductDisplayName("W/Led & W/ Speaker")).toBe(
      "With Led & With Speaker",
    );
    expect(
      formatProductDisplayName("W/O PULLOUT W/O CHS & W/O PO"),
    ).toBe("WITHOUT PULLOUT WITHOUT CHAISE & WITHOUT PO");
  });

  it("is idempotent and does not double-expand", () => {
    const once = formatProductDisplayName("U6611 Grey PRS + PR");
    expect(formatProductDisplayName(once)).toBe(once);
    expect(formatProductDisplayName("Power Reclining Sofa")).toBe(
      "Power Reclining Sofa",
    );
    expect(formatProductDisplayName("Product")).toBe("Product");
  });

  it("decodes short forms and table context tokens", () => {
    expect(formatProductDisplayName("D1628TB+4S")).toBe(
      "TABLE + 4 SIDE CHAIRS",
    );
    expect(formatProductDisplayName("D2571 KB + NS + DR + TB")).toBe(
      "KING BED + NIGHTSTAND + DRESSER + TWIN BED",
    );
    expect(formatProductDisplayName("Sofa+Love")).toBe(
      "Sofa + Loveseat",
    );
    expect(formatProductDescription("Includes 7 pc with 4S and 6A.")).toBe(
      "Includes 7-piece with 4 Side Chairs and 6 Arm Chairs.",
    );
  });

  it("handles tag, group and colour tokens", () => {
    expect(
      formatProductDisplayName(
        "CHARLIE-BLUE-KBG W/LED",
      ),
    ).toBe("CHARLIE-BLUE-KING BED GROUP WITH LED");
    expect(
      formatProductDisplayName("D12DT-NAT+6 D12DC-BEIGE/NAT"),
    ).toBe("NATURAL + 6 BEIGE/NATURAL");
    expect(formatProductDisplayName("D06BS-DRK GRY")).toBe(
      "DARK GREY",
    );
  });
});

describe("formatProductDescription", () => {
  it("removes model codes while keeping sentences readable", () => {
    expect(
      formatProductDescription(
        "The D895 bar stool brings the same tailored comfort.",
      ),
    ).toBe("The bar stool brings the same tailored comfort.");
    expect(
      formatProductDescription("The D6752 round dining table brings warmth."),
    ).toBe("The round dining table brings warmth.");
    expect(formatProductDescription("The 2619 refuses to choose.")).toBe(
      "It refuses to choose.",
    );
    expect(
      formatProductDescription(
        "and the 2619 becomes the rare piece.",
      ),
    ).toBe("and it becomes the rare piece.");
    expect(
      formatProductDescription(
        "Introducing the D1622BS from Global Furniture USA.",
      ),
    ).toBe("Introducing the piece.");
    expect(
      formatProductDescription(
        "Designed for the way you live, the U3822 features a built-in power recliner.",
      ),
    ).toBe(
      "Designed for the way you live, it features a built-in power recliner.",
    );
    expect(
      formatProductDescription("With the U0233, they do not have to."),
    ).toBe("With it, they do not have to.");
    expect(
      formatProductDescription("making the D2630 a natural fit"),
    ).toBe("making it a natural fit");
    expect(
      formatProductDescription(
        "The D4238 / D4239 5-Piece Dining Collection.",
      ),
    ).toBe("The 5-Piece Dining Collection.");
    expect(
      formatProductDescription("the D1319 D Dining Set is crafted"),
    ).toBe("the Dining Set is crafted");
  });

  it("keeps quantities, sizes and feature names", () => {
    expect(
      formatProductDescription(
        "The D02 Dining Table and four D8683 Dining Chairs.",
      ),
    ).toBe("The Dining Table and four Dining Chairs.");
    expect(
      formatProductDescription("The 4D Global Immerse Sound System stays."),
    ).toBe("The 4D Global Immerse Sound System stays.");
    expect(
      formatProductDescription("Heats spaces up to 400 square feet."),
    ).toBe("Heats spaces up to 400 square feet.");
    expect(
      formatProductDescription("Headboard dimensions: 57 X 10 X 56H."),
    ).toBe("Headboard dimensions: 57 X 10 X 56H.");
  });

  it("removes appended supplier SKU lists from descriptions", () => {
    expect(
      formatProductDescription(
        "A solid oak table frame. Includes: D895BT-D895BS x 4, D895BT x 1.",
      ),
    ).toBe("A solid oak table frame.");
    expect(
      formatProductDescription(
        "A solid oak table frame. Includes: two matching chairs.",
      ),
    ).toBe("A solid oak table frame. Includes: two matching chairs.");
  });

  it("is idempotent", () => {
    const value = formatProductDescription(
      "The D895 bar stool pairs with the D6752 table. Includes: D895BS-GREY x 2.",
    );

    expect(formatProductDescription(value)).toBe(value);
  });

  it("removes supplier brand mentions from descriptions", () => {
    expect(
      formatProductDescription(
        "The D8683 Dining Chair in Beige by Global Furniture USA offers comfort.",
      ),
    ).toBe("The Dining Chair in Beige offers comfort.");
  });
});

describe("product text cleanup", () => {
  it("decodes the supplier short forms in names", () => {
    expect(
      cleanProductName("D9002 Grey QB + NS + DR + MR + CH"),
    ).toEqual({
      value: "Grey Queen Bed + Nightstand + Dresser + Mirror + Chest",
      issues: [],
    });
    expect(
      cleanProductName("D03DT+D03DC-BLK 7 pc"),
    ).toEqual({ value: "Black 7-Piece", issues: [] });
    expect(cleanProductName("Sofa+Love")).toEqual({
      value: "Sofa + Loveseat",
      issues: [],
    });
  });

  it("uses table context for tb and S/A/B in table sets", () => {
    expect(cleanProductName("D1628TB+4S")).toEqual({
      value: "TABLE + 4 SIDE CHAIRS",
      issues: [],
    });
    expect(cleanProductName("D1628TB+6A")).toEqual({
      value: "TABLE + 6 ARM CHAIRS",
      issues: [],
    });
    expect(cleanProductName("D1628TB+B")).toEqual({
      value: "TABLE + BENCH",
      issues: [],
    });
  });

  it("uses bedroom context for tb in bedroom sets", () => {
    expect(
      cleanProductName("D2571 KB + NS + DR + TB"),
    ).toEqual({
      value: "KING BED + NIGHTSTAND + DRESSER + TWIN BED",
      issues: [],
    });
    expect(cleanProductName("D2571 TB + NS + DR")).toEqual({
      value: "TWIN BED + NIGHTSTAND + DRESSER",
      issues: [],
    });
  });

  it("decodes short form descriptions", () => {
    expect(
      cleanProductDescription(
        "Includes (qb+NS+DR+MR+CH). 7 pc set with (4S+6A).",
      ),
    ).toEqual({
      value:
        "Includes (Queen Bed + Nightstand + Dresser + Mirror + Chest). 7-piece set with (4 Side Chairs + 6 Arm Chairs).",
      issues: [],
    });
    expect(
      cleanProductDescription("Dinette TB + 4S."),
    ).toEqual({ value: "Dinette Table + 4 Side Chairs.", issues: [] });
    expect(
      cleanProductDescription("Bedroom TB + NS + DR."),
    ).toEqual({
      value: "Bedroom Twin Bed + Nightstand + Dresser.",
      issues: [],
    });
    expect(cleanProductDescription("Sofa + Love")).toEqual({
      value: "Sofa + Loveseat",
      issues: [],
    });
  });

  it("removes SKUs, model numbers and supplier brand codes", () => {
    expect(
      cleanProductName("Global Furniture D9002 U6611 Sofa", {
        sku: "D9002",
        supplierName: "Global Furniture",
      }),
    ).toEqual({ value: "Sofa", issues: [] });
    expect(
      cleanProductDescription(
        "The D8683 Dining Chair in Beige by Global Furniture USA offers comfort.",
        { supplierName: "Global Furniture" },
      ),
    ).toEqual({
      value: "The Dining Chair in Beige offers comfort.",
      issues: [],
    });
  });

  it("removes leading numeric markers only and keeps other brackets", () => {
    expect(cleanProductName("(2) Sofa")).toEqual({
      value: "Sofa",
      issues: [],
    });
    expect(cleanProductName("(3)D9002 Grey Sofa")).toEqual({
      value: "Grey Sofa",
      issues: [],
    });
    expect(cleanProductName("(1/5) D9002 Sofa")).toEqual({
      value: "Sofa",
      issues: [],
    });
    expect(cleanProductName("(1/6)D9002 Sofa")).toEqual({
      value: "Sofa",
      issues: [],
    });
    expect(cleanProductName("(Set of 2) Sofa")).toEqual({
      value: "(Set of 2) Sofa",
      issues: [],
    });
    const middle = cleanProductName("Sofa (3)");
    expect(middle.value).toBe("Sofa (3)");
    expect(middle.issues).toContain('Unclear marker "(3)"');

    expect(
      cleanProductDescription("(1/6) The D9002 sofa brings warmth."),
    ).toEqual({
      value: "The sofa brings warmth.",
      issues: [],
    });
    const middleDescription = cleanProductDescription(
      "The sofa (1/6) brings warmth.",
    );
    expect(middleDescription.value).toBe(
      "The sofa (1/6) brings warmth.",
    );
    expect(middleDescription.issues).toContain(
      'Unclear marker "(1/6)"',
    );
    expect(formatProductDisplayName("(3) D9002 Sofa")).toBe("Sofa");
    expect(
      formatProductDescription("(2) The D9002 sofa brings warmth."),
    ).toBe("The sofa brings warmth.");
  });

  it("decodes short codes only inside a set list", () => {
    expect(cleanProductName("Sofa (tb+2A+4S)")).toEqual({
      value: "Sofa (Table + 2 Arm Chairs + 4 Side Chairs)",
      issues: [],
    });
    expect(cleanProductName("D9002 (qb+NS+DR)")).toEqual({
      value: "(Queen Bed + Nightstand + Dresser)",
      issues: [],
    });
    expect(
      cleanProductDescription(
        "Includes (tb+2A+4S) and (qb+NS+DR).",
      ),
    ).toEqual({
      value:
        "Includes (Table + 2 Arm Chairs + 4 Side Chairs) and (Queen Bed + Nightstand + Dresser).",
      issues: [],
    });
    expect(cleanProductName("CH")).toEqual({
      value: "CH",
      issues: [],
    });
    expect(cleanProductName("MR")).toEqual({
      value: "MR",
      issues: [],
    });
    expect(
      cleanProductDescription("The CH and MR are here."),
    ).toEqual({
      value: "The CH and MR are here.",
      issues: [],
    });
  });

  it("keeps ordinary words and roman numerals unchanged", () => {
    for (const text of [
      "Bed In A Box",
      "Chair And A Half",
      "BED IN A BOX",
      "Chair And A Half",
    ]) {
      expect(cleanProductName(text)).toEqual({
        value: text,
        issues: [],
      });
      expect(formatProductDisplayName(text)).toBe(text);
    }

    for (const text of ["Sofa II", "Sectional (II)", "Chair III"]) {
      expect(cleanProductName(text)).toEqual({
        value: text,
        issues: [],
      });
    }

    expect(cleanProductDescription("Bed In A Box")).toEqual({
      value: "Bed In A Box",
      issues: [],
    });
    expect(cleanProductDescription("Chair And A Half")).toEqual({
      value: "Chair And A Half",
      issues: [],
    });
    expect(cleanProductDescription("Sofa II")).toEqual({
      value: "Sofa II",
      issues: [],
    });
  });

  it("removes line-start quantity markers in descriptions only", () => {
    expect(
      cleanProductDescription("(1) A solid oak chair."),
    ).toEqual({
      value: "A solid oak chair.",
      issues: [],
    });
    expect(
      cleanProductDescription(
        "A solid oak chair.\n(1) Chair.\n(2) Table.",
      ),
    ).toEqual({
      value: "A solid oak chair.\nChair.\n(2) Table.",
      issues: ['Unclear marker "(2)"'],
    });
    const inline = cleanProductDescription("A frame (1) piece.");
    expect(inline.value).toBe("A frame (1) piece.");
    expect(inline.issues).toContain('Unclear marker "(1)"');
  });

  it("never guesses unknown codes or unclear markers", () => {
    const code = cleanProductName("D9002 Sofa BL (3)");
    expect(code.value).toBe("Sofa BL (3)");
    expect(code.issues).toEqual(
      expect.arrayContaining([
        'Unknown code "BL"',
        'Unclear marker "(3)"',
      ]),
    );

    const marker = cleanProductName("D9002 Sofa (1/6)");
    expect(marker.value).toBe("Sofa (1/6)");
    expect(marker.issues).toContain('Unclear marker "(1/6)"');

    const tb = cleanProductName("D9002 TB");
    expect(tb.value).toBe("TB");
    expect(tb.issues).toContain('Unclear code "TB"');
  });

  it("reports review reasons and changed fields for full product text", () => {
    const result = cleanProductText({
      name: "D9002 Sofa XYZ",
      description: "A solid oak table frame by Global Furniture USA.",
      seoTitle: "D9002 Sofa XYZ",
      seoDescription: "The D9002 sofa is ready.",
      keyFeatures: ["D9002 soft cushions"],
      sku: "D9002",
      supplierName: "Global Furniture",
    });

    expect(result.name.value).toBe("Sofa XYZ");
    expect(result.description?.value).toBe(
      "A solid oak table frame.",
    );
    expect(result.seoDescription?.value).toBe("The sofa is ready.");
    expect(result.keyFeatures?.[0]?.value).toBe("soft cushions");
    expect(result.reviewReasons).toEqual(
      expect.arrayContaining([
        'Name: Unknown code "XYZ"',
        'SEO title: Unknown code "XYZ"',
      ]),
    );
    expect(result.changedFields).toEqual(
      expect.arrayContaining([
        "name",
        "description",
        "seo_title",
        "seo_description",
        "key_features",
      ]),
    );
  });
});
