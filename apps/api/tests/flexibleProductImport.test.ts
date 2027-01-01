import { describe, expect, it } from "vitest";
import { categories, products } from "../src/db/schema";
import type { Executor } from "../src/lib/adminCatalog";
import {
  analyzeFlexibleCsv,
  analyzeFlexibleFile,
  decodeFlexibleFile,
  previewFlexibleCsv,
} from "../src/lib/flexibleProductImport";
import {
  makePositionedTextPdf,
  makeScannedPdfBuffer,
  makeTextPdfTable,
  makeXlsxBuffer,
  makeXlsxWorkbookBuffer,
} from "./helpers/flexibleFixtures";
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

  it("exposes per-row price, image and category flags for table filters", async () => {
    const buffer = csv([
      "SKU,Display Name,Price,Image,Category",
      "FULL-1,Full Chair,10.00,https://example.test/a.jpg,Beds",
      "SPARSE-1,Sparse Chair",
      ",Broken Row,,,",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0]).toMatchObject({
      status: "create",
      hasPrice: true,
      hasImage: true,
      hasCategory: true,
    });
    expect(preview.rows[1]).toMatchObject({
      status: "create",
      hasPrice: false,
      hasImage: false,
      hasCategory: false,
    });
    expect(preview.rows[2]).toMatchObject({
      status: "error",
      hasPrice: false,
      hasImage: false,
      hasCategory: false,
    });
    expect(preview.rowsWithoutPrice).toBe(1);
    expect(preview.rowsWithoutImage).toBe(1);
    expect(preview.rowsWithoutCategory).toBe(1);
    expect(
      preview.rows.filter(
        (row) => row.status !== "error" && !row.hasPrice,
      ),
    ).toHaveLength(1);
  });
});

describe("flexible TSV, XLSX and PDF files", () => {
  it("accepts a TSV file through the same mapping and preview", async () => {
    const buffer = Buffer.from(
      "SKU\tDisplay Name\tPrice\r\nTSV-1\tTab Chair\t20.00\r\n",
      "utf8",
    );
    const analysis = await analyzeFlexibleFile(
      buffer,
      "supplier.tsv",
      CATEGORY_OPTIONS,
    );

    expect(analysis.format).toBe("tsv");
    expect(analysis.delimiter).toBe("\t");
    expect(analysis.rowCount).toBe(1);

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
      { filename: "supplier.tsv" },
    );

    expect(preview.rows[0].values).toMatchObject({
      sku: "TSV-1",
      name: "Tab Chair",
      priceCents: 2000,
    });
  });

  it("reads a small XLSX fixture and imports the price as-is", async () => {
    const xlsx = makeXlsxBuffer([
      ["SKU", "Display Name", "Price", "Category"],
      ["XL-1", "Oak XLSX Chair", 10, "Beds"],
      ["XL-2", "Oak XLSX Table", 12.34, "Beds"],
    ]);
    const analysis = await analyzeFlexibleFile(
      xlsx,
      "supplier.xlsx",
      CATEGORY_OPTIONS,
    );

    expect(analysis.format).toBe("xlsx");
    expect(analysis.rowCount).toBe(2);
    expect(analysis.headers).toEqual([
      "SKU",
      "Display Name",
      "Price",
      "Category",
    ]);
    expect(
      analysis.suggestions.find((item) => item.header === "Price")
        ?.target,
    ).toBe("price");

    const config = {
      ...analysis.defaultConfig,
      options: {
        ...analysis.defaultConfig.options,
        priceMode: "cost",
        costMultiplier: "1.65",
      },
    };
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      xlsx,
      config,
      { filename: "supplier.xlsx" },
    );

    expect(preview.totals.create).toBe(2);
    expect(preview).not.toHaveProperty("priceMode");
    expect(preview).not.toHaveProperty("costMultiplier");
    expect(preview.rows.map((row) => row.values?.priceCents)).toEqual([
      1000, 1234,
    ]);
    expect(preview.sampleProducts[0]).toMatchObject({
      sku: "XL-1",
      name: "Oak XLSX Chair",
      priceCents: 1000,
      categorySlug: "beds",
    });
    expect(preview.sampleProducts[0]).not.toHaveProperty("costCents");
    expect(preview.sampleProducts[0]).not.toHaveProperty("multiplier");
  });

  it("keeps the SKU hyperlink from an XLSX workbook as the product page URL", async () => {
    const url =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/1014lg-1/";
    const xlsx = makeXlsxWorkbookBuffer([
      {
        name: "Products",
        rows: [
          ["SKU", "Display Name", "Price"],
          ["1014LG-1", "Swivel Chair", 100],
        ],
        hyperlinks: [{ cellRef: "A2", url }],
      },
    ]);
    const analysis = await analyzeFlexibleFile(
      xlsx,
      "homelegance.xlsx",
      CATEGORY_OPTIONS,
    );
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      xlsx,
      analysis.defaultConfig,
      { filename: "homelegance.xlsx" },
    );

    expect(preview.rows[0].values?.productPageUrl).toBe(url);
  });

  it("accepts a mapped Product page URL column", async () => {
    const url = "https://nj.homelegance.com/item/TA-1/";
    const buffer = csv([
      "SKU,Display Name,Price,Product page URL",
      `TA-1,Oak Chair,10,${url}`,
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(
      analysis.suggestions.find(
        (item) => item.header === "Product page URL",
      )?.target,
    ).toBe("product_page_url");

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0].values?.productPageUrl).toBe(url);
  });

  it("reads a small text-based PDF table fixture", async () => {
    const pdf = makeTextPdfTable([
      ["SKU", "Display Name", "Price", "Category"],
      ["PDF-1", "Pine PDF Chair", "100.00", "Beds"],
      ["PDF-2", "Pine PDF Table", "64.25", "Beds"],
    ]);
    const analysis = await analyzeFlexibleFile(
      pdf,
      "supplier.pdf",
      CATEGORY_OPTIONS,
    );

    expect(analysis.format).toBe("pdf");
    expect(analysis.rowCount).toBe(2);
    expect(analysis.headers).toEqual([
      "SKU",
      "Display Name",
      "Price",
      "Category",
    ]);

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      pdf,
      analysis.defaultConfig,
      { filename: "supplier.pdf" },
    );

    expect(preview.totals.create).toBe(2);
    expect(preview.rows[0].values).toMatchObject({
      sku: "PDF-1",
      name: "Pine PDF Chair",
      priceCents: 10000,
      categorySlug: "beds",
    });
    expect(preview.rows[1].values).toMatchObject({
      sku: "PDF-2",
      name: "Pine PDF Table",
      priceCents: 6425,
    });
  });

  it("rejects scanned PDFs and unreadable PDF or XLSX files clearly", async () => {
    await expect(
      decodeFlexibleFile(makeScannedPdfBuffer(), "scan.pdf"),
    ).rejects.toThrow(/no readable text|scanned/i);
    await expect(
      decodeFlexibleFile(Buffer.from("%PDF-1.4 broken"), "broken.pdf"),
    ).rejects.toThrow(/could not be read/i);
    await expect(
      decodeFlexibleFile(Buffer.from("not a zip"), "broken.xlsx"),
    ).rejects.toThrow(/could not be read/i);
  });

  it("keeps the 5000-row limit for XLSX files", async () => {
    const rows: Array<Array<string>> = [["SKU", "Display Name"]];

    for (let index = 0; index < 5001; index += 1) {
      rows.push([`ROW-${index}`, `Product ${index}`]);
    }

    await expect(
      decodeFlexibleFile(makeXlsxBuffer(rows), "too-many.xlsx"),
    ).rejects.toThrow(/at most 5000/i);
  });

});

describe("structured supplier tables", () => {
  it("finds the real header row and skips title and repeated header rows", async () => {
    const buffer = csv([
      "ACME PRICE LIST",
      "",
      "Description,Category,Item,NJ Warehouse,MSRP",
      "Oak Chair,Living Room,OAK-1,690.00,1380.00",
      "Description,Category,Item,NJ Warehouse,MSRP",
      "Pine Table,Dining,PINE-2,99.50,199.00",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(analysis.headers).toEqual([
      "Description",
      "Category",
      "Item",
      "NJ Warehouse",
      "MSRP",
    ]);
    expect(analysis.rowCount).toBe(2);
    expect(analysis.warnings.join(" ")).toMatch(/title row/i);
    expect(analysis.warnings.join(" ")).toMatch(/repeated header/i);
    expect(
      analysis.categorySuggestions.map((item) => item.value).sort(),
    ).toEqual(["Dining", "Living Room"]);

    const mapping = Object.fromEntries(
      analysis.suggestions.map((item) => [item.header, item.target]),
    );

    expect(mapping.Description).toBe("name");
    expect(mapping.Category).toBe("category");
    expect(mapping.Item).toBe("sku");
    expect(mapping["NJ Warehouse"]).toBe("price");
    expect(mapping.MSRP).toBe("ignore");

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.sourceHeaders).toEqual(analysis.headers);
    expect(preview.rows).toHaveLength(2);
    expect(preview.rows[0].source.Item).toBe("OAK-1");
    expect(preview.rows[0].source["MSRP"]).toBe("1380.00");
    expect(preview.rows[0].values?.priceCents).toBe(69000);
    expect(preview.rows[0].line).toBe(4);
    expect(preview.blockingReasons).toEqual([]);
  });

  it("reads all compatible XLSX sheets and imports a chosen sheet", async () => {
    const xlsx = makeXlsxWorkbookBuffer([
      {
        name: "North",
        rows: [
          ["North Price List"],
          ["SKU", "Display Name", "Price"],
          ["N-1", "Oak Chair", 100],
        ],
      },
      {
        name: "South",
        rows: [
          ["SKU", "Display Name", "Price"],
          ["S-1", "Pine Table", 200],
          ["SKU", "Display Name", "Price"],
          ["S-2", "Elm Bed", 300],
        ],
      },
    ]);
    const analysis = await analyzeFlexibleFile(
      xlsx,
      "multi.xlsx",
      CATEGORY_OPTIONS,
    );

    expect(analysis.sheets.map((sheet) => sheet.name)).toEqual([
      "North",
      "South",
    ]);
    expect(analysis.selectedSheets).toEqual(["North", "South"]);
    expect(analysis.canMergeSheets).toBe(true);
    expect(analysis.rowCount).toBe(3);

    const south = await decodeFlexibleFile(xlsx, "multi.xlsx", {
      sheet: "South",
    });

    expect(south.records).toHaveLength(2);
    expect(south.selectedSheets).toEqual(["South"]);

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      xlsx,
      { ...analysis.defaultConfig, sheet: "South" },
      { filename: "multi.xlsx" },
    );

    expect(preview.totals.rows).toBe(2);
    expect(preview.totals.create).toBe(2);
    expect(preview.rows[0].source.SKU).toBe("S-1");
    expect(preview.sourceHeaders).toEqual([
      "SKU",
      "Display Name",
      "Price",
    ]);
  });

  it("keeps every XLSX sheet visible when sheets have different columns", async () => {
    const xlsx = makeXlsxWorkbookBuffer([
      {
        name: "Products",
        rows: [
          ["SKU", "Display Name", "Price"],
          ["P-1", "Oak Chair", 10],
        ],
      },
      {
        name: "PriceList",
        rows: [
          ["Description", "Category", "Item", "NJ Warehouse", "MSRP"],
          ["Pine Table", "Dining", "P-2", 99, 199],
        ],
      },
    ]);
    const analysis = await analyzeFlexibleFile(
      xlsx,
      "mixed.xlsx",
      CATEGORY_OPTIONS,
    );

    expect(analysis.sheets.map((sheet) => sheet.name)).toEqual([
      "Products",
      "PriceList",
    ]);
    expect(analysis.selectedSheets).toEqual(["Products"]);
    expect(analysis.canMergeSheets).toBe(false);
    expect(analysis.warnings.join(" ")).toMatch(/multiple sheets/i);

    const second = await analyzeFlexibleFile(
      xlsx,
      "mixed.xlsx",
      CATEGORY_OPTIONS,
      { sheet: "PriceList" },
    );
    const mapping = Object.fromEntries(
      second.suggestions.map((item) => [item.header, item.target]),
    );

    expect(second.headers).toEqual([
      "Description",
      "Category",
      "Item",
      "NJ Warehouse",
      "MSRP",
    ]);
    expect(second.rowCount).toBe(1);
    expect(second.defaultConfig.sheet).toBe("PriceList");
    expect(mapping.Description).toBe("name");
    expect(mapping.Item).toBe("sku");
    expect(mapping["NJ Warehouse"]).toBe("price");
    expect(mapping.MSRP).toBe("ignore");
  });

  it("keeps extra XLSX columns instead of dropping them", async () => {
    const xlsx = makeXlsxBuffer([
      ["SKU", "Display Name", "Price", ""],
      ["KEEP-1", "Oak Chair", 10, "Warehouse note"],
    ]);
    const decoded = await decodeFlexibleFile(xlsx, "keep.xlsx");

    expect(decoded.headers).toEqual([
      "SKU",
      "Display Name",
      "Price",
      "Column 4",
    ]);
    expect(decoded.records[0].values["Column 4"]).toBe("Warehouse note");
  });

  it("rebuilds multi-page PDF rows and columns without merging pages", async () => {
    const header = (y: number) => [
      { text: "Description", x: 50, y },
      { text: "Category", x: 220, y },
      { text: "Item", x: 320, y },
      { text: "NJ Warehouse", x: 410, y },
      { text: "MSRP", x: 520, y },
    ];
    const pdf = makePositionedTextPdf([
      [
        { text: "ACME PRICELIST", x: 200, y: 755 },
        ...header(730),
        { text: "Oak Chair", x: 30, y: 700 },
        { text: "Living Room", x: 200, y: 700 },
        { text: "PDF-1", x: 320, y: 700 },
        { text: "$690.00", x: 410, y: 700 },
        { text: "$1,380.00", x: 530, y: 700 },
        { text: "Pine", x: 30, y: 660 },
        { text: "Table", x: 90, y: 660 },
        { text: "Dining", x: 200, y: 660 },
        { text: "PDF-2", x: 320, y: 660 },
        { text: "$99.00", x: 410, y: 660 },
        { text: "$198.00", x: 540, y: 660 },
        { text: "Single", x: 200, y: 620 },
        { text: "Wrapped Chair", x: 30, y: 610 },
        { text: "Sleepers &", x: 200, y: 610 },
        { text: "PDF-3", x: 320, y: 610 },
        { text: "$120.00", x: 410, y: 610 },
        { text: "$240.00", x: 540, y: 610 },
        { text: "Pull Outs", x: 200, y: 600 },
        { text: "Single", x: 200, y: 568 },
        { text: "Second Wrapped Chair", x: 30, y: 558 },
        { text: "Sleepers &", x: 200, y: 558 },
        { text: "PDF-4", x: 320, y: 558 },
        { text: "$150.00", x: 410, y: 558 },
        { text: "$300.00", x: 540, y: 558 },
        { text: "Pull Outs", x: 200, y: 548 },
      ],
      [
        ...header(730),
        { text: "Elm Bed", x: 30, y: 700 },
        { text: "Bedroom", x: 200, y: 700 },
        { text: "PDF-5", x: 320, y: 700 },
        { text: "$300.00", x: 410, y: 700 },
        { text: "$600.00", x: 540, y: 700 },
      ],
    ]);
    const analysis = await analyzeFlexibleFile(
      pdf,
      "multi.pdf",
      CATEGORY_OPTIONS,
    );
    const mapping = Object.fromEntries(
      analysis.suggestions.map((item) => [item.header, item.target]),
    );

    expect(analysis.headers).toEqual([
      "Description",
      "Category",
      "Item",
      "NJ Warehouse",
      "MSRP",
    ]);
    expect(analysis.rowCount).toBe(5);
    expect(analysis.warnings.join(" ")).toMatch(/repeated page header/i);
    expect(mapping.Description).toBe("name");
    expect(mapping.Item).toBe("sku");
    expect(mapping["NJ Warehouse"]).toBe("price");
    expect(mapping.MSRP).toBe("ignore");

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      pdf,
      analysis.defaultConfig,
      { filename: "multi.pdf" },
    );

    expect(preview.totals.rows).toBe(5);
    expect(preview.rows.map((row) => row.source.Description)).toEqual([
      "Oak Chair",
      "Pine Table",
      "Wrapped Chair",
      "Second Wrapped Chair",
      "Elm Bed",
    ]);
    expect(preview.rows[2].source.Category).toBe(
      "Single Sleepers & Pull Outs",
    );
    expect(preview.rows[3].source.Category).toBe(
      "Single Sleepers & Pull Outs",
    );
    expect(preview.rows[4].source.Item).toBe("PDF-5");
    expect(preview.blockingReasons).toEqual([]);
  });

  it("keeps standard template columns as mappable fields in the flexible flow", async () => {
    const buffer = csv([
      "sku,name,category_slug,colour,material,width_in,depth_in,height_in,dimensions_text,description,price,key_features,style,assembly_required,image_urls",
      'STD-1,Oak Chair,beds,Blue,Oak,20,21,22,25W x 21D,A sturdy chair.,404.50,Solid wood|Hand finished,Modern,yes,https://example.test/a.jpg|https://example.test/b.jpg',
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const mapping = Object.fromEntries(
      analysis.suggestions.map((item) => [item.header, item.target]),
    );

    expect(mapping.sku).toBe("sku");
    expect(mapping.name).toBe("name");
    expect(mapping.width_in).toBe("width");
    expect(mapping.depth_in).toBe("depth");
    expect(mapping.height_in).toBe("height");
    expect(mapping.dimensions_text).toBe("dimensions_text");
    expect(mapping.key_features).toBe("key_feature");
    expect(mapping.image_urls).toBe("image");

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0].values).toMatchObject({
      sku: "STD-1",
      name: "Oak Chair",
      categorySlug: "beds",
      color: "Blue",
      material: "Oak",
      width: 20,
      depth: 21,
      height: 22,
      dimensionsText: "25W x 21D",
      priceCents: 40450,
      keyFeatures: ["Solid wood", "Hand finished"],
      style: "Modern",
      assemblyRequired: true,
      imageUrls: [
        "https://example.test/a.jpg",
        "https://example.test/b.jpg",
      ],
    });
  });

  it("maps supplier short forms and keeps quantity out of price and SKU", async () => {
    const buffer = csv([
      "Item #,Desc,Whse,Qty,On Hand,MSRP,Retail,Original Price,Clr,Mat,Cat,W,D,H,Dims,Wt",
      "SHORT-1,Oak Chair,690.00,5,7,1380.00,999.00,1200.00,Blue,Oak,Beds,20,21,22,20x21x22,45",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const mapping = Object.fromEntries(
      analysis.suggestions.map((item) => [item.header, item.target]),
    );

    expect(mapping["Item #"]).toBe("sku");
    expect(mapping.Desc).toBe("name");
    expect(mapping.Whse).toBe("price");
    expect(mapping.Qty).toBe("quantity");
    expect(mapping["On Hand"]).toBe("quantity");
    expect(mapping.MSRP).toBe("ignore");
    expect(mapping.Retail).toBe("ignore");
    expect(mapping["Original Price"]).toBe("ignore");
    expect(mapping.Wt).toBe("ignore");
    expect(mapping.Clr).toBe("colour");
    expect(mapping.Mat).toBe("material");
    expect(mapping.Cat).toBe("category");
    expect(mapping.W).toBe("width");
    expect(mapping.D).toBe("depth");
    expect(mapping.H).toBe("height");
    expect(mapping.Dims).toBe("dimensions_text");

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.totals.create).toBe(1);
    expect(preview.rows[0].values).toMatchObject({
      sku: "SHORT-1",
      name: "Oak Chair",
      priceCents: 69000,
      categorySlug: "beds",
      color: "Blue",
      material: "Oak",
      width: 20,
      depth: 21,
      height: 22,
      dimensionsText: "20x21x22",
    });
  });

  it("does not rewrite or expand words in ALL CAPS product names", async () => {
    const buffer = csv([
      "SKU,Name,Price",
      "CAP-1,CHAIR W/LED,100.00",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);

    expect(analysis.defaultOptions.convertAllCaps).toBe(true);

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.rows[0].values?.name).toBe("Chair W/LED");
  });

  it("reads a PDF with supplier short headers", async () => {
    const pdf = makeTextPdfTable([
      ["Item #", "Desc", "Whse", "Qty"],
      ["PDF-S1", "Oak Chair", "100.00", "5"],
    ]);
    const analysis = await analyzeFlexibleFile(
      pdf,
      "short.pdf",
      CATEGORY_OPTIONS,
    );
    const mapping = Object.fromEntries(
      analysis.suggestions.map((item) => [item.header, item.target]),
    );

    expect(analysis.rowCount).toBe(1);
    expect(mapping["Item #"]).toBe("sku");
    expect(mapping.Desc).toBe("name");
    expect(mapping.Whse).toBe("price");
    expect(mapping.Qty).toBe("quantity");

    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      pdf,
      analysis.defaultConfig,
      { filename: "short.pdf" },
    );

    expect(preview.totals.create).toBe(1);
    expect(preview.rows[0].values).toMatchObject({
      sku: "PDF-S1",
      name: "Oak Chair",
      priceCents: 10000,
    });
  });

  it("refuses a catalog PDF with no price or item table", async () => {
    const pdf = makeTextPdfTable([
      ["Description", "Category"],
      ["Oak Chair", "Living Room"],
      ["Pine Table", "Dining"],
    ]);

    await expect(
      decodeFlexibleFile(pdf, "catalog.pdf"),
    ).rejects.toThrow(/no price or item table/i);
  });
});

describe("flexible import quality gates", () => {
  it("blocks import when most rows have duplicate SKUs", async () => {
    const buffer = csv([
      "SKU,Display Name,Price",
      "D-1,Chair One,10",
      "D-1,Chair Two,20",
      "D-1,Chair Three,30",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.blockingReasons.join(" ")).toMatch(
      /duplicate SKUs/i,
    );
  });

  it("blocks import when most rows have zero or missing prices", async () => {
    const buffer = csv([
      "SKU,Display Name,Price",
      "Z-1,Chair One,0",
      "Z-2,Chair Two,",
      "Z-3,Chair Three,0",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.blockingReasons.join(" ")).toMatch(
      /no price or a price of zero/i,
    );
  });

  it("blocks import when the SKU column is missing", async () => {
    const buffer = csv([
      "Description,Category,NJ Warehouse",
      "Oak Chair,Living Room,690",
      "Pine Table,Dining,99",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(
      analysis.suggestions.some((item) => item.target === "sku"),
    ).toBe(false);
    expect(preview.blockingReasons.join(" ")).toMatch(/missing a SKU/i);
  });

  it("does not block when fewer than half of the rows are duplicates", async () => {
    const buffer = csv([
      "SKU,Display Name,Price",
      "OK-1,Chair One,10",
      "OK-2,Chair Two,20",
      "OK-3,Chair Three,30",
      "OK-4,Chair Four,40",
      "OK-5,Chair Five,50",
      "OK-6,Chair Six,60",
      "OK-1,Chair Duplicate,70",
    ]);
    const analysis = analyzeFlexibleCsv(buffer, CATEGORY_OPTIONS);
    const { preview } = await previewFlexibleCsv(
      fakeExecutor(),
      buffer,
      analysis.defaultConfig,
    );

    expect(preview.blockingReasons).toEqual([]);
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
