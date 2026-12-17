import { describe, expect, it } from "vitest";
import { formatProductDisplayName } from "../src/productDisplayName";

describe("formatProductDisplayName", () => {
  it("expands the U6611 title-case example", () => {
    expect(formatProductDisplayName("U6611 Grey PRS + PR")).toBe(
      "U6611 Grey Power Reclining Sofa + Power Recliner",
    );
  });

  it("keeps uppercase style for all-caps names", () => {
    expect(
      formatProductDisplayName(
        "U7068-GREY 10-PRS/PCRLS/PR W/LED",
      ),
    ).toBe(
      "U7068-GREY 10-POWER RECLINING SOFA/POWER CONSOLE RECLINING LOVESEAT/POWER RECLINER WITH LED",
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
    ).toBe("D03DT + D03DC-BLACK 7-PIECE");
    expect(
      formatProductDisplayName("D02DT+D03DC-BLK 7PC"),
    ).toBe("D02DT + D03DC-BLACK 7-PIECE");
    expect(
      formatProductDisplayName("D2571DT+D2571DC 9PC"),
    ).toBe("D2571DT + D2571DC 9-PIECE");
    expect(formatProductDisplayName("T2538CT+2 ET")).toBe(
      "T2538CT + 2 END TABLE",
    );
  });

  it("does not expand tokens inside longer alphanumeric codes", () => {
    expect(formatProductDisplayName("D9002DC-BL (M)")).toBe(
      "D9002DC-BL (M)",
    );
    expect(formatProductDisplayName("U6611-GREY")).toBe("U6611-GREY");
    expect(formatProductDisplayName("D2571DC")).toBe("D2571DC");
    expect(formatProductDisplayName("D1628DT+D4127DC")).toBe(
      "D1628DT + D4127DC",
    );
  });

  it("never expands tokens outside the whitelist", () => {
    expect(
      formatProductDisplayName(
        "U8879-CHAR W/BLK WELT-PRS W/LED&GL SS",
      ),
    ).toBe(
      "U8879-CHARCOAL WITH BLACK WELT-POWER RECLINING SOFA WITH LED&GL SS",
    );
    expect(
      formatProductDisplayName(
        "U6026-BLACK PU 72A-RS/CRLS W/ LED & SPKR",
      ),
    ).toBe(
      "U6026-BLACK PU 72A-RECLINING SOFA/CONSOLE RECLINING LOVESEAT WITH LED & SPEAKER",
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
  });

  it("handles tag, group and colour tokens", () => {
    expect(
      formatProductDisplayName(
        "CHARLIE-BLUE-KBG W/LED",
      ),
    ).toBe("CHARLIE-BLUE-KING BED GROUP WITH LED");
    expect(
      formatProductDisplayName("D12DT-NAT+6 D12DC-BEIGE/NAT"),
    ).toBe("D12DT-NATURAL + 6 D12DC-BEIGE/NATURAL");
    expect(formatProductDisplayName("D06BS-DRK GRY")).toBe(
      "D06BS-DARK GREY",
    );
  });
});
