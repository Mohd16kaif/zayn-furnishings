import { describe, expect, it } from "vitest";
import { categories, products } from "../src/db/schema";
import type { Executor } from "../src/lib/adminCatalog";
import {
  analyzeFlexibleCsv,
  previewFlexibleCsv,
} from "../src/lib/flexibleProductImport";
import {
  parseProductImportCsv,
  previewProductImport,
} from "../src/lib/productImport";
import { AUTO_COFFEE_END } from "@zayn/shared";

const CATEGORY_OPTIONS = [
  { id: "cat-beds", slug: "beds", name: "Beds" },
  { id: "cat-coffee", slug: "coffee-tables", name: "Coffee Tables" },
  { id: "cat-end", slug: "end-tables", name: "End Tables" },
];

function fakeExecutor(existingSkus: string[] = []): Executor {
  return {
    select: () => ({
      from: (table: unknown) => {
        if (table === products) {
          return Promise.resolve(existingSkus.map((sku) => ({ sku })));
        }

        if (table === categories) {
          return Promise.resolve([
            { id: "cat-beds", slug: "beds" },
            { id: "cat-coffee", slug: "coffee-tables" },
            { id: "cat-end", slug: "end-tables" },
          ]);
        }

        return Promise.resolve([]);
      },
    }),
  } as unknown as Executor;
}

function csv(lines: string[]): Buffer {
  return Buffer.from(`${lines.join("\r\n")}\r\n`, "utf8");
}

describe("flexible CSV files", () => {
  it("reads renamed, reordered comma CSV and converts the row", async () => {
    const buffer = csv([
      "Photo,Item Number,Title,Long Story,Item Width,Item Length,Item Height,Cost,Color,Category,Subcategory,Assembly Required",
      '"https://example.test/a.jpg,https://example.test/b.jpg",SKU-1,BLUE CHAIR,A LOUNGE CHAIR WITH A TALL BACK AND A SOFT SEAT FOR THE LIVING ROOM WITH A STURDY FRAME AND A HAND FINISHED SURFACE AND A TIMELESS LOOK.,20,24.5,33,1299.00,Blue,Bedroom,Beds,Yes',
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const mapping = Object.fromEntries(
      analysis.suggestions.map((item) => [item.header, item.target]),
    );

    expect(mapping["Item Number"]).toBe("sku");
    expect(mapping.Title).toBe("name");
    expect(mapping.Photo).toBe("image");
    expect(mapping.Cost).toBe("price");
    expect(mapping.Category).toBe("category");
    expect(mapping.Subcategory).toBe("category");
    expect(analysis.delimiter).toBe(",");
    expect(analysis.rowCount).toBe(1);

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.totals.create).toBe(1);
    const values = preview.rows[0].values;

    expect(preview.rows[0].sku).toBe("SKU-1");
    expect(values?.name).toBe("Blue Chair");
    expect(values?.description).toContain("A lounge chair");
    expect(values?.priceCents).toBe(129900);
    expect(values?.width).toBe(20);
    expect(values?.depth).toBe(24.5);
    expect(values?.height).toBe(33);
    expect(values?.imageUrls).toEqual([
      "https://example.test/a.jpg",
      "https://example.test/b.jpg",
    ]);
    expect(values?.categorySlug).toBe("beds");
    expect(values?.assemblyRequired).toBe(true);
  });

  it("reads semicolon CSV", () => {
    const buffer = csv([
      "SKU;Title;Price;Image",
      "S-1;Plain Chair;10.50;https://example.test/a.jpg",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(analysis.delimiter).toBe(";");
    expect(analysis.rowCount).toBe(1);
    expect(analysis.suggestions.find((item) => item.header === "SKU")?.target).toBe(
      "sku",
    );
  });

  it("falls back to Windows-1252 when UTF-8 decoding fails", () => {
    const buffer = Buffer.from(
      "SKU,Title\r\nA-1,Café Chair\r\n",
      "latin1",
    );
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(analysis.encoding).toBe("windows-1252");
    expect(analysis.rowCount).toBe(1);
    expect(analysis.samples[0][1]).toBe("Café Chair");
  });

  it("reads a UTF-8 BOM and tab delimiter", () => {
    const buffer = Buffer.from(
      "\uFEFFSKU\tTitle\tPrice\r\nA-1\tChair\t10.00\r\n",
      "utf8",
    );
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(analysis.encoding).toBe("utf-8");
    expect(analysis.delimiter).toBe("\t");
    expect(analysis.headers[0]).toBe("SKU");
  });

  it("rejects a binary file with a plain message", () => {
    const buffer = Buffer.from([0, 1, 2, 3, 4, 5, 0, 9]);

    expect(() => analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS)).toThrow(
      /binary file/i,
    );
  });

  it("rejects more than 5000 rows", () => {
    const lines = ["SKU,Name"];

    for (let index = 0; index < 5001; index += 1) {
      lines.push(`SKU-${index},Product ${index}`);
    }

    expect(() => analyzeFlexibleCsv(csv(lines), CATEGORY_OPTIONS)).toThrow(
      /at most 5000/i,
    );
  });
});

describe("flexible preview validation", () => {
  it("converts ALL CAPS names and descriptions by default", async () => {
    const buffer = csv([
      "SKU,Display Name,Description",
      "A-1,BLUE CHAIR,A LOUNGE CHAIR WITH A TALL BACK AND A SOFT SEAT.",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(analysis.defaultOptions.convertAllCaps).toBe(true);

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0].values?.name).toBe("Blue Chair");
    expect(preview.rows[0].values?.description).toBe(
      "A lounge chair with a tall back and a soft seat.",
    );
  });

  it("adds included pieces for kit rows when member columns exist", async () => {
    const buffer = csv([
      "SKU,Display Name,Type,Member Item 1,Member Item Quantity 1",
      "K-1,Dining Set,Kit,Dining Table,1",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(analysis.defaultOptions.includePieces).toBe(true);

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0].values?.description).toContain(
      "Includes: Dining Table x 1.",
    );
  });

  it("marks duplicate SKUs and bad rows with reasons", async () => {
    const buffer = csv([
      "SKU,Display Name,Price",
      "DUP-1,First Chair,10.00",
      "DUP-1,Second Chair,12.00",
      ",Missing SKU,9.00",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0].status).toBe("create");
    expect(preview.rows[1].status).toBe("error");
    expect(preview.rows[1].reason).toContain("Duplicate SKU");
    expect(preview.rows[1].line).toBe(3);
    expect(preview.rows[2].status).toBe("error");
    expect(preview.rows[2].reason).toContain("SKU is required");
    expect(preview.totals.error).toBe(2);
  });

  it("skips an existing SKU without modifying it", async () => {
    const buffer = csv([
      "SKU,Display Name,Price",
      "EXIST-1,Existing Chair,10.00",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(["exist-1"]),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0].status).toBe("skip_existing_sku");
    expect(preview.totals.skip_existing_sku).toBe(1);
  });

  it("maps the coffee/end table pair by product name", async () => {
    const buffer = csv([
      "SKU,Display Name,Category,Subcategory",
      "T-1,Marlow End Table,Occasional,Coffee and End Tables",
      "T-2,Marlow Coffee Table,Occasional,Coffee and End Tables",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const config = {
      ...analysis.defaultConfig,
      categoryMapping: {
        "Occasional / Coffee and End Tables": AUTO_COFFEE_END,
      },
    };
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      config,
    );

    expect(preview.rows[0].values?.categorySlug).toBe("end-tables");
    expect(preview.rows[1].values?.categorySlug).toBe("coffee-tables");
  });

  it("reports rows without price, image or category", async () => {
    const buffer = csv([
      "SKU,Display Name",
      "N-1,Plain Chair",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rowsWithoutPrice).toBe(1);
    expect(preview.rowsWithoutImage).toBe(1);
    expect(preview.rowsWithoutCategory).toBe(1);
  });
});

describe("standard fixed-format import remains unchanged", () => {
  it("still previews the 15-column template", async () => {
    const buffer = csv([
      "sku,name,description,price,image_urls,key_features",
      "STD-1,Standard Chair,A standard chair,10.00,https://example.test/a.jpg,Wood|Blue",
    ]);
    const preview = await previewProductImport(fakeExecutor(), buffer);

    expect(preview.totals.create).toBe(1);
    expect(preview.rows[0].values?.priceCents).toBe(1000);
  });

  it("still enforces the standard 1000-row limit", () => {
    const lines = ["sku,name"];

    for (let index = 0; index < 1001; index += 1) {
      lines.push(`S-${index},Product ${index}`);
    }

    expect(() => parseProductImportCsv(csv(lines))).toThrow(
      /at most 1000/i,
    );
  });
});
