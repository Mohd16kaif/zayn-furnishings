import { describe, expect, it } from "vitest";
import { parseBulkPhotoFilename } from "../src/lib/bulkPhotoNames";

describe("bulk photo filename parsing", () => {
  it("reads SKU and numbered SKU variants", () => {
    expect(parseBulkPhotoFilename("ABC-123.jpg")).toEqual({
      filename: "ABC-123.jpg",
      stem: "ABC-123",
      exactSku: "ABC-123",
      baseSku: null,
      slot: null,
    });
    expect(parseBulkPhotoFilename("ABC-123_2.JPG")).toEqual({
      filename: "ABC-123_2.JPG",
      stem: "ABC-123_2",
      exactSku: "ABC-123_2",
      baseSku: "ABC-123",
      slot: 2,
    });
    expect(parseBulkPhotoFilename("ABC_2_3.png")).toMatchObject({
      exactSku: "ABC_2_3",
      baseSku: "ABC_2",
      slot: 3,
    });
  });

  it("strips folders and accepts supported image extensions only", () => {
    expect(parseBulkPhotoFilename("C:\\photos\\SKU_1.webp")).toMatchObject({
      filename: "SKU_1.webp",
      exactSku: "SKU_1",
      baseSku: "SKU",
      slot: 1,
    });
    expect(parseBulkPhotoFilename("folder/SKU.jpeg")).toMatchObject({
      filename: "SKU.jpeg",
      exactSku: "SKU",
      baseSku: null,
      slot: null,
    });
    expect(parseBulkPhotoFilename("SKU.gif")).toBeNull();
    expect(parseBulkPhotoFilename("SKU")).toBeNull();
    expect(parseBulkPhotoFilename(".jpg")).toBeNull();
    expect(parseBulkPhotoFilename("SKU_0.jpg")).toMatchObject({
      exactSku: "SKU_0",
      baseSku: null,
      slot: null,
    });
  });
});
