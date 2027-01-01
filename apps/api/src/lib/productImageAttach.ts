import { count, eq, max } from "drizzle-orm";
import { productImages, products } from "../db/schema";
import {
  HttpError,
  writeAudit,
  type Database,
} from "./adminCatalog";
import {
  deleteImageObjects,
  detectImageType,
  processImage,
  uploadImageObject,
} from "./imagePipeline";

export const MAX_IMAGES_PER_PRODUCT = 10;

export type IncomingProductImage = {
  buffer: Buffer;
  originalname: string;
};

export async function attachProductImages(
  database: Database,
  input: {
    adminId: string;
    productId: string;
    files: IncomingProductImage[];
  },
): Promise<Array<typeof productImages.$inferSelect>> {
  if (input.files.length === 0) {
    throw new HttpError(400, "Choose at least one photo to upload.");
  }

  const [product] = await database
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(eq(products.id, input.productId))
    .limit(1);

  if (!product) {
    throw new HttpError(404, "Product not found.");
  }

  const [existingCount] = await database
    .select({ value: count() })
    .from(productImages)
    .where(eq(productImages.productId, product.id));

  const currentCount = Number(existingCount?.value ?? 0);

  if (currentCount + input.files.length > MAX_IMAGES_PER_PRODUCT) {
    const remaining = Math.max(
      0,
      MAX_IMAGES_PER_PRODUCT - currentCount,
    );
    throw new HttpError(
      409,
      `This product can have up to ${MAX_IMAGES_PER_PRODUCT} photos. It already has ${currentCount}, so you can add ${remaining} more.`,
    );
  }

  for (const file of input.files) {
    if (!detectImageType(file.buffer)) {
      throw new HttpError(
        400,
        `"${file.originalname}" is not a JPG, PNG, or WebP image.`,
      );
    }
  }

  const uploaded: Array<{ path: string; url: string }> = [];

  try {
    for (const file of input.files) {
      let processed: Buffer;

      try {
        processed = await processImage(file.buffer);
      } catch {
        throw new HttpError(
          400,
          `"${file.originalname}" could not be processed as an image. Please try a different file.`,
        );
      }

      uploaded.push(
        await uploadImageObject({
          folder: "products",
          ownerId: product.id,
          buffer: processed,
          errorMessage:
            "We could not save one of the photos. Please try again.",
        }),
      );
    }

    return await database.transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: products.id })
        .from(products)
        .where(eq(products.id, product.id))
        .for("update");

      if (!locked) {
        throw new HttpError(404, "Product not found.");
      }

      const [countRow] = await tx
        .select({ value: count() })
        .from(productImages)
        .where(eq(productImages.productId, product.id));

      const total = Number(countRow?.value ?? 0);

      if (total + uploaded.length > MAX_IMAGES_PER_PRODUCT) {
        const remaining = Math.max(0, MAX_IMAGES_PER_PRODUCT - total);
        throw new HttpError(
          409,
          `This product can have up to ${MAX_IMAGES_PER_PRODUCT} photos. It already has ${total}, so you can add ${remaining} more.`,
        );
      }

      const [maxRow] = await tx
        .select({ value: max(productImages.sortOrder) })
        .from(productImages)
        .where(eq(productImages.productId, product.id));

      const maxSort = maxRow?.value;
      const startOrder =
        maxSort === null || maxSort === undefined
          ? 0
          : Number(maxSort) + 1;

      const rows = await tx
        .insert(productImages)
        .values(
          uploaded.map((item, index) => ({
            productId: product.id,
            url: item.url,
            storagePath: item.path,
            altText: product.name,
            sortOrder: startOrder + index,
          })),
        )
        .returning();

      await writeAudit(tx, {
        adminUserId: input.adminId,
        action: "product.image.add",
        entity: "product",
        entityId: product.id,
        details: { count: rows.length },
      });

      return rows;
    });
  } catch (error) {
    await deleteImageObjects(
      uploaded.map((item) => item.path),
      "product image objects",
    );
    throw error;
  }
}
