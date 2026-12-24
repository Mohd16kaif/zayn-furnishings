import { describe, expect, it } from "vitest";
import {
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
    ).toBe("Introducing the piece from Global Furniture USA.");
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
});
