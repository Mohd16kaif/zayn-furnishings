import { describe, expect, it } from "vitest";
import {
  isNameBasedSupplierCategory,
  suggestCategoryForSupplierCategory,
  suggestCategoryFromProductName,
  type SuggestableCategory,
} from "../src/lib/supplierCategorySuggest";

const CATEGORIES: SuggestableCategory[] = [
  { id: "sofas", name: "Sofas", slug: "sofas" },
  { id: "loveseats", name: "Loveseats", slug: "loveseats" },
  { id: "sectionals", name: "Sectionals", slug: "sectionals" },
  { id: "sleeper-sofas", name: "Sleeper Sofas", slug: "sleeper-sofas" },
  {
    id: "reclining-furniture",
    name: "Reclining Furniture",
    slug: "reclining-furniture",
  },
  { id: "accent-chairs", name: "Accent Chairs", slug: "accent-chairs" },
  { id: "ottomans", name: "Ottomans", slug: "ottomans" },
  { id: "coffee-tables", name: "Coffee Tables", slug: "coffee-tables" },
  { id: "end-tables", name: "End Tables", slug: "end-tables" },
  { id: "tv-stands", name: "TV Stands", slug: "tv-stands" },
  { id: "living-room-sets", name: "Living Room Sets", slug: "living-room-sets" },
  { id: "beds", name: "Beds", slug: "beds" },
  { id: "bedroom-sets", name: "Bedroom Sets", slug: "bedroom-sets" },
  { id: "headboards", name: "Headboards", slug: "headboards" },
  { id: "dressers", name: "Dressers", slug: "dressers" },
  { id: "nightstands", name: "Nightstands", slug: "nightstands" },
  { id: "bedroom-storage", name: "Bedroom Storage", slug: "bedroom-storage" },
  { id: "dining-sets", name: "Dining Sets", slug: "dining-sets" },
  { id: "dining-tables", name: "Dining Tables", slug: "dining-tables" },
  { id: "dining-chairs", name: "Dining Chairs", slug: "dining-chairs" },
  { id: "bar-stools", name: "Bar Stools", slug: "bar-stools" },
  { id: "dining-benches", name: "Dining Benches", slug: "dining-benches" },
  {
    id: "buffets-and-sideboards",
    name: "Buffets and Sideboards",
    slug: "buffets-and-sideboards",
  },
  { id: "bar-furniture", name: "Bar Furniture", slug: "bar-furniture" },
  { id: "mirrors", name: "Mirrors", slug: "mirrors" },
  { id: "area-rugs", name: "Area Rugs", slug: "area-rugs" },
  { id: "kids-bedroom", name: "Kids Bedroom", slug: "kids-bedroom" },
  { id: "kids-furniture", name: "Kids Furniture", slug: "kids-furniture" },
];

describe("supplier category suggestions", () => {
  it("maps the known supplier categories to existing store categories", () => {
    expect(suggestCategoryForSupplierCategory("Love Seats", CATEGORIES)).toBe(
      "loveseats",
    );
    expect(suggestCategoryForSupplierCategory("Recliners", CATEGORIES)).toBe(
      "reclining-furniture",
    );
    expect(suggestCategoryForSupplierCategory("Lift Chairs", CATEGORIES)).toBe(
      "reclining-furniture",
    );
    expect(suggestCategoryForSupplierCategory("Beds", CATEGORIES)).toBe("beds");
    expect(
      suggestCategoryForSupplierCategory("Bed Frames", CATEGORIES),
    ).toBe("beds");
    expect(
      suggestCategoryForSupplierCategory("Beds & Bed Frames", CATEGORIES),
    ).toBe("beds");
    expect(
      suggestCategoryForSupplierCategory("Youth Beds", CATEGORIES),
    ).toBe("kids-bedroom");
    expect(
      suggestCategoryForSupplierCategory("Youth Furniture", CATEGORIES),
    ).toBe("kids-furniture");
    expect(suggestCategoryForSupplierCategory("Chests", CATEGORIES)).toBe(
      "bedroom-storage",
    );
    expect(
      suggestCategoryForSupplierCategory("Dresser Mirrors", CATEGORIES),
    ).toBe("dressers");
    expect(
      suggestCategoryForSupplierCategory("Cocktail Tables", CATEGORIES),
    ).toBe("coffee-tables");
    expect(
      suggestCategoryForSupplierCategory("End Tables", CATEGORIES),
    ).toBe("end-tables");
    expect(
      suggestCategoryForSupplierCategory("Sofa Tables", CATEGORIES),
    ).toBe("end-tables");
    expect(suggestCategoryForSupplierCategory("Consoles", CATEGORIES)).toBe(
      "end-tables",
    );
    expect(
      suggestCategoryForSupplierCategory("Counter Chairs", CATEGORIES),
    ).toBe("bar-stools");
    expect(
      suggestCategoryForSupplierCategory("Counter Stools", CATEGORIES),
    ).toBe("bar-stools");
    expect(suggestCategoryForSupplierCategory("Servers", CATEGORIES)).toBe(
      "buffets-and-sideboards",
    );
    expect(
      suggestCategoryForSupplierCategory("China Cabinets", CATEGORIES),
    ).toBe("buffets-and-sideboards");
  });

  it("maps supplier breadcrumb paths using their leaf category", () => {
    expect(
      suggestCategoryForSupplierCategory(
        "Living Room > Love Seats",
        CATEGORIES,
      ),
    ).toBe("loveseats");
    expect(
      suggestCategoryForSupplierCategory(
        "Bedroom > Beds > Youth Beds",
        CATEGORIES,
      ),
    ).toBe("kids-bedroom");
    expect(
      suggestCategoryForSupplierCategory(
        "Occasional > Cocktail Tables",
        CATEGORIES,
      ),
    ).toBe("coffee-tables");
  });

  it("leaves unclear supplier categories as skip", () => {
    expect(
      suggestCategoryForSupplierCategory("Miscellaneous", CATEGORIES),
    ).toBeNull();
    expect(
      suggestCategoryForSupplierCategory("New Arrival", CATEGORIES),
    ).toBeNull();
    expect(
      suggestCategoryForSupplierCategory("Specialty", CATEGORIES),
    ).toBeNull();
  });
});

describe("product name suggestions", () => {
  it("suggests bedroom sets only when bedroom pieces and a bed size are present", () => {
    expect(
      suggestCategoryFromProductName("QB + NS + DR + MR", CATEGORIES),
    ).toBe("bedroom-sets");
    expect(
      suggestCategoryFromProductName("KB with NS DR MR", CATEGORIES),
    ).toBe("bedroom-sets");
    expect(
      suggestCategoryFromProductName("TB+NS+DR+CH", CATEGORIES),
    ).toBe("bedroom-sets");
    expect(
      suggestCategoryFromProductName("Full Bed with NS, DR, MR and CH", CATEGORIES),
    ).toBe("bedroom-sets");
    expect(
      suggestCategoryFromProductName("Bedroom Set", CATEGORIES),
    ).toBe("bedroom-sets");
  });

  it("suggests dining sets for table sets and keeps tb as a table there", () => {
    expect(
      suggestCategoryFromProductName("TB+4S", CATEGORIES),
    ).toBe("dining-sets");
    expect(
      suggestCategoryFromProductName("TB+6A", CATEGORIES),
    ).toBe("dining-sets");
    expect(
      suggestCategoryFromProductName("Dinette", CATEGORIES),
    ).toBe("dining-sets");
    expect(
      suggestCategoryFromProductName("Dining Set", CATEGORIES),
    ).toBe("dining-sets");
    expect(
      suggestCategoryFromProductName("Counter Height Set", CATEGORIES),
    ).toBe("dining-sets");
  });

  it("suggests living room sets for sofa and love sets", () => {
    expect(
      suggestCategoryFromProductName("Sofa + Loveseat", CATEGORIES),
    ).toBe("living-room-sets");
    expect(
      suggestCategoryFromProductName("Sofa+Love", CATEGORIES),
    ).toBe("living-room-sets");
  });

  it("suggests sectionals for sectional pieces", () => {
    expect(
      suggestCategoryFromProductName("Corner", CATEGORIES),
    ).toBe("sectionals");
    expect(
      suggestCategoryFromProductName("Armless", CATEGORIES),
    ).toBe("sectionals");
    expect(
      suggestCategoryFromProductName("Console", CATEGORIES),
    ).toBe("sectionals");
    expect(
      suggestCategoryFromProductName("Reclining End Chair", CATEGORIES),
    ).toBe("sectionals");
    expect(
      suggestCategoryFromProductName("Sectional Corner", CATEGORIES),
    ).toBe("sectionals");
  });

  it("suggests single items by name", () => {
    expect(suggestCategoryFromProductName("Bed", CATEGORIES)).toBe("beds");
    expect(
      suggestCategoryFromProductName("Twin Bed", CATEGORIES),
    ).toBe("beds");
    expect(
      suggestCategoryFromProductName("Chest", CATEGORIES),
    ).toBe("bedroom-storage");
    expect(
      suggestCategoryFromProductName("Night Stand", CATEGORIES),
    ).toBe("nightstands");
    expect(
      suggestCategoryFromProductName("End Table", CATEGORIES),
    ).toBe("end-tables");
    expect(
      suggestCategoryFromProductName("Cocktail Table", CATEGORIES),
    ).toBe("coffee-tables");
    expect(
      suggestCategoryFromProductName("Dresser Mirror", CATEGORIES),
    ).toBe("dressers");
    expect(
      suggestCategoryFromProductName("China Cabinet", CATEGORIES),
    ).toBe("buffets-and-sideboards");
    expect(suggestCategoryFromProductName("Chair", CATEGORIES)).toBe(
      "accent-chairs",
    );
  });

  it("keeps unclear product names as skip", () => {
    expect(
      suggestCategoryFromProductName("Mystery Item", CATEGORIES),
    ).toBeNull();
    expect(
      suggestCategoryFromProductName("Full Length Mirror", CATEGORIES),
    ).toBe("mirrors");
    expect(
      suggestCategoryFromProductName("Sofa Table", CATEGORIES),
    ).toBe("end-tables");
  });
});

describe("name based supplier categories", () => {
  it("recognizes New Arrival and Specialty as name based", () => {
    expect(isNameBasedSupplierCategory("New Arrival")).toBe(true);
    expect(isNameBasedSupplierCategory("Specialty")).toBe(true);
    expect(isNameBasedSupplierCategory("Home > New Arrival")).toBe(true);
    expect(isNameBasedSupplierCategory("Love Seats")).toBe(false);
    expect(isNameBasedSupplierCategory("Specialty > Accent Chairs")).toBe(
      false,
    );
  });
});
