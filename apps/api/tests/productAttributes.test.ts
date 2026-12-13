import { describe, expect, it } from "vitest";
import {
  buildProductAttributeFacets,
  parseProductAttributeQuery,
  productAttributeMatches,
  splitProductAttributeValue,
} from "../src/lib/productAttributes";

describe("splitProductAttributeValue", () => {
  it("splits comma-separated supplier values, trims and drops empties", () => {
    expect(
      splitProductAttributeValue(
        " Chip Board , Glass ,, LVL , ",
        "material",
      ),
    ).toEqual(["Chip Board", "Glass", "LVL"]);
  });

  it("collapses repeated spaces inside an item", () => {
    expect(
      splitProductAttributeValue("Solid  Wood,  MDF ", "material"),
    ).toEqual(["Solid Wood", "MDF"]);
  });

  it("keeps one casing per item inside a single stored value", () => {
    expect(
      splitProductAttributeValue("MDF,mdf,Metal", "material"),
    ).toEqual(["MDF", "Metal"]);
  });

  it("splits color slashes but leaves a material N/A intact", () => {
    expect(splitProductAttributeValue("Grey/Black", "color")).toEqual([
      "Grey",
      "Black",
    ]);
    expect(
      splitProductAttributeValue(
        "Light Grey,White/ Grey faux marble",
        "color",
      ),
    ).toEqual(["Light Grey", "White", "Grey faux marble"]);
    expect(splitProductAttributeValue("N/A", "material")).toEqual(["N/A"]);
  });

  it("splits other raw material examples into single items", () => {
    expect(
      splitProductAttributeValue(
        "Chip Board,Glass,LVL,MDF,Rubberwood",
        "material",
      ),
    ).toEqual(["Chip Board", "Glass", "LVL", "MDF", "Rubberwood"]);
    expect(
      splitProductAttributeValue("Fabric,LVL,Metal,Plywood", "material"),
    ).toEqual(["Fabric", "LVL", "Metal", "Plywood"]);
  });
});

describe("parseProductAttributeQuery", () => {
  it("treats an old raw material URL value as its list of items", () => {
    expect(
      parseProductAttributeQuery("Fabric,LVL,Plywood", "material"),
    ).toEqual(["Fabric", "LVL", "Plywood"]);
    expect(
      parseProductAttributeQuery(" Fabric, LVL ,Plywood ", "material"),
    ).toEqual(["Fabric", "LVL", "Plywood"]);
  });

  it("treats an old raw color URL value as its list of items", () => {
    expect(parseProductAttributeQuery("Grey/Black", "color")).toEqual([
      "Grey",
      "Black",
    ]);
    expect(
      parseProductAttributeQuery("Black,Grey,White", "color"),
    ).toEqual(["Black", "Grey", "White"]);
  });

  it("returns no items for empty or separator-only input", () => {
    expect(parseProductAttributeQuery("", "material")).toEqual([]);
    expect(parseProductAttributeQuery(" , , ", "material")).toEqual([]);
  });
});

describe("buildProductAttributeFacets", () => {
  it("merges casings and keeps the most common label", () => {
    expect(
      buildProductAttributeFacets(
        ["MDF,Metal", "MDF", "mdf", "Metal", "metal"],
        "material",
      ),
    ).toEqual(["MDF", "Metal"]);
    expect(
      buildProductAttributeFacets(
        ["MDF,Metal", "mdf", "Mdf,Metal", "metal"],
        "material",
      ),
    ).toEqual(["Mdf", "Metal"]);
  });

  it("falls back to Title Case when casings are tied", () => {
    expect(buildProductAttributeFacets(["Oak", "oak"], "material")).toEqual([
      "Oak",
    ]);
    expect(
      buildProductAttributeFacets(
        ["metal grey", "METAL GREY"],
        "material",
      ),
    ).toEqual(["Metal Grey"]);
  });

  it("shows one item per comma-separated value and sorts alphabetically", () => {
    expect(
      buildProductAttributeFacets(
        [
          "Chip Board,Glass,LVL,MDF,Rubberwood",
          "Fabric,LVL,Metal,Plywood",
          "Oak",
        ],
        "material",
      ),
    ).toEqual([
      "Chip Board",
      "Fabric",
      "Glass",
      "LVL",
      "MDF",
      "Metal",
      "Oak",
      "Plywood",
      "Rubberwood",
    ]);
  });

  it("splits slash colors and ignores empty values", () => {
    expect(
      buildProductAttributeFacets(
        [null, undefined, "", "   ", ",,", "Grey/Black", "grey", "White"],
        "color",
      ),
    ).toEqual(["Black", "Grey", "White"]);
  });
});

describe("productAttributeMatches", () => {
  it("matches an item inside a multi-item list case-insensitively", () => {
    expect(
      productAttributeMatches(
        "Chip Board,Glass,LVL,MDF,Rubberwood",
        "Glass",
        "material",
      ),
    ).toBe(true);
    expect(
      productAttributeMatches("Fabric,LVL,Metal,Plywood", "metal", "material"),
    ).toBe(true);
  });

  it("never matches a substring such as Metal inside Metallic", () => {
    expect(productAttributeMatches("Metallic Grey", "Metal", "material")).toBe(
      false,
    );
    expect(productAttributeMatches("Metal", "Metal", "material")).toBe(true);
    expect(
      productAttributeMatches("Metallic White", "Metal", "color"),
    ).toBe(false);
  });

  it("matches slash colors by their individual items", () => {
    expect(productAttributeMatches("Grey/Black", "Black", "color")).toBe(true);
    expect(productAttributeMatches("Grey/Black", "grey", "color")).toBe(true);
  });

  it("does not match empty stored or selected values", () => {
    expect(productAttributeMatches(null, "Metal", "material")).toBe(false);
    expect(productAttributeMatches("", "Metal", "material")).toBe(false);
    expect(productAttributeMatches("  ", "Metal", "material")).toBe(false);
    expect(productAttributeMatches(",", "Metal", "material")).toBe(false);
    expect(
      productAttributeMatches("Metal,Wood", "  ", "material"),
    ).toBe(false);
  });
});
