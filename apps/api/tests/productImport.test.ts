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
      parseProductImportCsv(csv("sku,name,price\nA,Name,10\n")),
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
      parseProductImportCsv(csv(`${HEADER}\nA,B,sofas,,,1,2,3,,extra\n`)),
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

  it("rejects a file over 2 MB", async () => {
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
      "error",
      "error",
    ]);
    expect(preview.rows[0].reason).toContain("SKU is required");
    expect(preview.rows[1].reason).toContain("Name is required");
    expect(preview.rows[2].reason).toContain("100 characters");
    expect(preview.rows[3].reason).toContain("200 characters");
    expect(preview.rows[4].reason).toContain("must be a number");
    expect(preview.rows[4].reason).toContain("zero or more");
    expect(preview.rows[4].reason).toContain("9,999.99");
  });

  it("warns about an unknown category, dimensions_text and trims values", async () => {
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
    expect(preview.rows[0].warnings.join(" ")).toContain(
      "dimensions_text",
    );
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
