export type ProductImportColumnDefinition = {
  name: string;
  required: boolean;
};

export const PRODUCT_IMPORT_COLUMN_DEFINITION: readonly ProductImportColumnDefinition[] =
  [
    { name: "sku", required: true },
    { name: "name", required: true },
    { name: "category_slug", required: false },
    { name: "colour", required: false },
    { name: "material", required: false },
    { name: "width_in", required: false },
    { name: "depth_in", required: false },
    { name: "height_in", required: false },
    { name: "dimensions_text", required: false },
    { name: "description", required: false },
    { name: "price", required: false },
    { name: "key_features", required: false },
    { name: "style", required: false },
    { name: "assembly_required", required: false },
    { name: "image_urls", required: false },
    { name: "product_page_url", required: false },
  ];

export const PRODUCT_IMPORT_COLUMNS: readonly string[] =
  PRODUCT_IMPORT_COLUMN_DEFINITION.map((column) => column.name);

export const PRODUCT_IMPORT_MAX_ROWS = 1000;
export const PRODUCT_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
