import { describe, expect, it } from "vitest";
import type { Executor } from "../src/lib/adminCatalog";
import {
  PRODUCT_IMPORT_COLUMNS,
  PRODUCT_IMPORT_MAX_BYTES,
  PRODUCT_IMPORT_MAX_ROWS,
  parseProductImportCsv,
  previewProductImport,
  productImportFileHash,
} from "../src/lib/productImport";
import {
  PRODUCT_IMPORT_PREVIEW_TTL_MS,
  signProductImportPreview,
  verifyProductImportPreview,
} from "../src/lib/productImportToken";

const HEADER = PRODUCT_IMPORT_COLUMNS.join(",");

function csvRow(values: Record<string, string>): string {
  return PRODUCT_IMPORT_COLUMNS.map((column) => values[column] ?? "").join(
    ",",
  );
}

function csv(body: string): Buffer {
  return Buffer.from(body, "utf8");
}

function emptyExecutor(): Executor {
  const chain = {
    from() {
      return chain;
    },
    where() {
      return chain;
    },
    limit() {
      return chain;
    },
    then(
      resolve: (value: unknown[]) => unknown,
      reject: (reason: unknown) => unknown,
    ) {
      return Promise.resolve([]).then(resolve, reject);
    },
  };

  return { select: () => chain } as unknown as Executor;
}

async function expectHttpStatus(
  callback: () => unknown | Promise<unknown>,
  status: number,
): Promise<void> {
  try {
    await callback();
  } catch (error) {
    expect(error).toMatchObject({ status });
    return;
  }

  throw new Error(`Expected a ${status} error.`);
}

describe("product import CSV parsing", () => {
  it("accepts a BOM, CRLF, quoted commas and UTF-8 accents", () => {
    const body =
      `\uFEFF${HEADER}\r\n` +
      '  AC-1 ,"Crème, Brûlée Chair",,,=SUM(A1:A2),14.5,16,18,\r\n';

    const parsed = parseProductImportCsv(csv(body));

    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0].values).toMatchObject({
      sku: "  AC-1 ",
      name: "Crème, Brûlée Chair",
      colour: "",
      material: "=SUM(A1:A2)",
      width_in: "14.5",
    });
  });

  it("keeps formula-looking cells as plain text", async () => {
    const body =
      `${HEADER}\n` +
      '"=1+1","+Name","-slug","@colour",material,1,2,3,\n';
    const preview = await previewProductImport(
      emptyExecutor(),
      csv(body),
    );

    expect(preview.rows[0].status).toBe("create");
    expect(preview.rows[0].values).toMatchObject({
      sku: "=1+1",
      name: "+Name",
      color: "@colour",
      material: "material",
    });
  });

  it("rejects an unknown column and a missing required column", () => {
    expect(() =>
      parseProductImportCsv(csv("sku,name,bogus\nA,Name,10\n")),
    ).toThrowError(expect.objectContaining({ status: 400 }));

    expect(() =>
      parseProductImportCsv(csv("sku,category_slug\nA,sofas\n")),
    ).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it("rejects unclosed quotes, extra cells and an empty file", () => {
    expect(() =>
      parseProductImportCsv(csv(`${HEADER}\n"A,B\n`)),
    ).toThrowError(expect.objectContaining({ status: 400 }));

    expect(() =>
      parseProductImportCsv(csv("sku,name\nA,B,extra\n")),
    ).toThrowError(expect.objectContaining({ status: 400 }));

    expect(() =>
      parseProductImportCsv(csv("")),
    ).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it(`accepts ${PRODUCT_IMPORT_MAX_ROWS} rows and rejects one more`, () => {
    const rows = Array.from(
      { length: PRODUCT_IMPORT_MAX_ROWS },
      (_, index) => `SKU-${index},Name ${index}`,
    );
    const parsed = parseProductImportCsv(
      csv(`${HEADER}\n${rows.join("\n")}\n`),
    );

    expect(parsed.records).toHaveLength(PRODUCT_IMPORT_MAX_ROWS);

    const tooMany = [...rows, "SKU-EXTRA,Extra"];
    expect(() =>
      parseProductImportCsv(csv(`${HEADER}\n${tooMany.join("\n")}\n`)),
    ).toThrowError(
      expect.objectContaining({
        status: 400,
        message: expect.stringContaining("at most 1000"),
      }),
    );
  });

  it("rejects a file over 5 MB", async () => {
    await expectHttpStatus(
      () =>
        parseProductImportCsv(
          Buffer.alloc(PRODUCT_IMPORT_MAX_BYTES + 1, 0x41),
        ),
      413,
    );
  });

  it("flags duplicate SKUs in one file case-insensitively", async () => {
    const body =
      `${HEADER}\n` +
      "ABC-1,First,,Black,,1,2,3,\n" +
      " abc-1 ,Second,,White,,4,5,6,\n";

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(body),
    );

    expect(preview.rows[0].status).toBe("create");
    expect(preview.rows[1].status).toBe("error");
    expect(preview.rows[1].reason).toContain("Duplicate SKU");
    expect(preview.totals).toMatchObject({
      rows: 2,
      create: 1,
      error: 1,
      skip_existing_sku: 0,
    });
  });

  it("reports bad required fields, lengths and numbers per row", async () => {
    const body =
      `${HEADER}\n` +
      ",Missing SKU,,Black,,1,2,3,\n" +
      "SKU-2,,,,,1,2,3,\n" +
      `${"S".repeat(101)},Long SKU,,,,1,2,3,\n` +
      `SKU-4,${"N".repeat(201)},,,,1,2,3,\n` +
      "SKU-5,Name,,Black,,not-a-number,-2,99999,\n";

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(body),
    );

    expect(preview.rows.map((row) => row.status)).toEqual([
      "error",
      "error",
      "error",
      "create",
      "error",
    ]);
    expect(preview.rows[0].reason).toContain("SKU is required");
    expect(preview.rows[1].reason).toContain("Name is required");
    expect(preview.rows[2].reason).toContain("100 characters");
    expect(preview.rows[3].values?.name).toHaveLength(200);
    expect(preview.rows[4].reason).toContain("must be a number");
    expect(preview.rows[4].reason).toContain("zero or more");
    expect(preview.rows[4].reason).toContain("9,999.99");
  });

  it("shortens a long name at a word boundary and keeps the full name in the description", async () => {
    const longName = `${"Oak Dining Chair ".repeat(14)}Limited Edition`;
    const body = `${HEADER}\n${csvRow({
      sku: "LONG-1",
      name: longName,
      description: "A sturdy chair.",
      price: "120",
    })}\n`;
    const preview = await previewProductImport(
      emptyExecutor(),
      csv(body),
    );
    const row = preview.rows[0];

    expect(row.status).toBe("create");
    expect(row.values?.name.length).toBeLessThanOrEqual(200);
    expect(row.values?.name).toBe(
      longName.slice(0, longName.lastIndexOf(" ", 200)),
    );
    expect(row.values?.description).toBe(
      `A sturdy chair.\n\n${longName}`,
    );
  });

  it("warns about an unknown category and stores dimensions_text", async () => {
    const body =
      `${HEADER}\n` +
      '  AC-9  ,  Accent Chair  ,missing-category,Walnut,Oak,20,21,,"25 X 21""H"\n';

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(body),
    );

    expect(preview.rows[0].status).toBe("create");
    expect(preview.rows[0].values).toMatchObject({
      sku: "AC-9",
      name: "Accent Chair",
      categoryId: null,
      color: "Walnut",
      material: "Oak",
      height: null,
      dimensionsText: '25 X 21"H',
    });
    expect(preview.rows[0].warnings.join(" ")).toContain(
      "was not found",
    );
  });

  it("parses the optional product data columns", async () => {
    const body = `${HEADER}\n${csvRow({
      sku: "  AC-10  ",
      name: "  Accent Chair  ",
      colour: "Walnut",
      material: "Oak",
      width_in: "20",
      depth_in: "21",
      height_in: "22",
      dimensions_text: "25W x 21D",
      description: "A <b>sturdy</b> chair.",
      price: "404.5",
      key_features: "Solid wood | Hand finished | <i>Easy care</i>",
      style: "Modern",
      assembly_required: "yes",
      image_urls:
        "https://example.com/main.jpg|https://example.com/detail.jpg",
    })}\n`;

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(body),
    );

    expect(preview.rows[0].status).toBe("create");
    expect(preview.rows[0].values).toMatchObject({
      sku: "AC-10",
      name: "Accent Chair",
      description: "A sturdy chair.",
      priceCents: 40450,
      keyFeatures: ["Solid wood", "Hand finished", "Easy care"],
      style: "Modern",
      assemblyRequired: true,
      dimensionsText: "25W x 21D",
      imageUrls: [
        "https://example.com/main.jpg",
        "https://example.com/detail.jpg",
      ],
    });
  });

  it("defaults a blank price to zero and accepts 0 and 100000", async () => {
    const rows = [
      csvRow({ sku: "BLANK-1", name: "Blank Price", colour: "Black" }),
      csvRow({
        sku: "ZERO-1",
        name: "Zero Price",
        colour: "Black",
        price: "0",
      }),
      csvRow({
        sku: "MAX-1",
        name: "Max Price",
        colour: "Black",
        price: "100000",
      }),
      csvRow({
        sku: "CENTS-1",
        name: "Cents Price",
        colour: "Black",
        price: "404.5",
      }),
    ];

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(`${HEADER}\n${rows.join("\n")}\n`),
    );

    expect(preview.rows.map((row) => row.values?.priceCents)).toEqual([
      0,
      0,
      10000000,
      40450,
    ]);
  });

  it("rejects a bad price, too many image URLs and bad assembly", async () => {
    const rows = [
      csvRow({ sku: "BAD-PRICE", name: "Name", price: "not-a-price" }),
      csvRow({ sku: "BAD-PRICE-2", name: "Name", price: "-1" }),
      csvRow({ sku: "BAD-PRICE-3", name: "Name", price: "100000.01" }),
      csvRow({
        sku: "BAD-IMAGES-2",
        name: "Name",
        image_urls: [
          "https://example.com/1.jpg",
          "https://example.com/2.jpg",
          "https://example.com/3.jpg",
          "https://example.com/4.jpg",
          "https://example.com/5.jpg",
        ].join("|"),
      }),
      csvRow({
        sku: "BAD-IMAGE-HTTP",
        name: "Name",
        image_urls: "http://example.com/1.jpg",
      }),
      csvRow({
        sku: "BAD-ASSEMBLY",
        name: "Name",
        assembly_required: "x",
      }),
    ];

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(`${HEADER}\n${rows.join("\n")}\n`),
    );

    expect(preview.rows.map((row) => row.status)).toEqual([
      "error",
      "error",
      "error",
      "error",
      "error",
      "error",
    ]);
    expect(preview.rows[0].reason).toContain("Price must be a number");
    expect(preview.rows[1].reason).toContain("Price must be a number");
    expect(preview.rows[2].reason).toContain("$100,000.00");
    expect(preview.rows[3].reason).toContain("at most 4");
    expect(preview.rows[4].reason).toContain("https");
    expect(preview.rows[5].reason).toContain("yes, no, or blank");
  });

  it("rejects too many or too long key features and a long description", async () => {
    const features = Array.from(
      { length: 9 },
      (_, index) => `Feature ${index}`,
    ).join("|");
    const rows = [
      csvRow({ sku: "FEATURE-9", name: "Name", key_features: features }),
      csvRow({
        sku: "FEATURE-LONG",
        name: "Name",
        key_features: "F".repeat(201),
      }),
      csvRow({
        sku: "DESC-LONG",
        name: "Name",
        description: "D".repeat(5001),
      }),
    ];

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(`${HEADER}\n${rows.join("\n")}\n`),
    );

    expect(preview.rows.map((row) => row.status)).toEqual([
      "error",
      "error",
      "error",
    ]);
    expect(preview.rows[0].reason).toContain("at most 8");
    expect(preview.rows[1].reason).toContain("200 characters");
    expect(preview.rows[2].reason).toContain("5000 characters");
  });

  it("flags duplicate SKUs in a synthetic file with mixed errors", async () => {
    const fiveUrls = [
      "https://example.com/1.jpg",
      "https://example.com/2.jpg",
      "https://example.com/3.jpg",
      "https://example.com/4.jpg",
      "https://example.com/5.jpg",
    ].join("|");
    const rows = [
      csvRow({ sku: "MIX-1", name: "First", colour: "Black" }),
      csvRow({ sku: "MIX-1", name: "Duplicate", colour: "Black" }),
      csvRow({ sku: "MIX-2", name: "Bad Price", price: "abc" }),
      csvRow({
        sku: "MIX-3",
        name: "Five Images",
        image_urls: fiveUrls,
      }),
    ];

    const preview = await previewProductImport(
      emptyExecutor(),
      csv(`${HEADER}\n${rows.join("\n")}\n`),
    );

    expect(preview.rows.map((row) => row.status)).toEqual([
      "create",
      "error",
      "error",
      "error",
    ]);
    expect(preview.rows[1].reason).toContain("Duplicate SKU");
    expect(preview.rows[2].reason).toContain("Price must be a number");
    expect(preview.rows[3].reason).toContain("at most 4");
  });
});

describe("product import preview token", () => {
  const SECRET = `import-token-test-secret-${"x".repeat(20)}`;
  const HASH = productImportFileHash(Buffer.from("sku,name\nA,B\n"));

  it("signs and verifies a token bound to the file hash", () => {
    const token = signProductImportPreview({
      fileHash: HASH,
      secret: SECRET,
    });

    expect(
      verifyProductImportPreview({
        token,
        fileHash: HASH,
        secret: SECRET,
      }),
    ).toEqual({ ok: true });
    expect(
      verifyProductImportPreview({
        token,
        fileHash: productImportFileHash(Buffer.from("sku,name\nA,C\n")),
        secret: SECRET,
      }),
    ).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects an expired token", () => {
    const token = signProductImportPreview({
      fileHash: HASH,
      secret: SECRET,
      now: new Date(
        Date.now() - PRODUCT_IMPORT_PREVIEW_TTL_MS - 1000,
      ),
    });

    expect(
      verifyProductImportPreview({
        token,
        fileHash: HASH,
        secret: SECRET,
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("binds the token to the chosen supplier", () => {
    const token = signProductImportPreview({
      fileHash: HASH,
      supplierId: "11111111-1111-4111-8111-111111111111",
      secret: SECRET,
    });

    expect(
      verifyProductImportPreview({
        token,
        fileHash: HASH,
        supplierId: "11111111-1111-4111-8111-111111111111",
        secret: SECRET,
      }),
    ).toEqual({ ok: true });
    expect(
      verifyProductImportPreview({
        token,
        fileHash: HASH,
        supplierId: "22222222-2222-4222-8222-222222222222",
        secret: SECRET,
      }),
    ).toEqual({ ok: false, reason: "invalid" });
    expect(
      verifyProductImportPreview({
        token,
        fileHash: HASH,
        secret: SECRET,
      }),
    ).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a tampered token", () => {
    const token = signProductImportPreview({
      fileHash: HASH,
      secret: SECRET,
    });
    const tampered = `${token.slice(0, -1)}${
      token.endsWith("0") ? "1" : "0"
    }`;

    expect(
      verifyProductImportPreview({
        token: tampered,
        fileHash: HASH,
        secret: SECRET,
      }),
    ).toEqual({ ok: false, reason: "invalid" });
  });
});
