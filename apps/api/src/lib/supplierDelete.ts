import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  adminUsers,
  orderItems,
  productImages,
  products,
  suppliers,
} from "../db/schema";
import {
  HttpError,
  writeAudit,
  type Database,
  type Executor,
} from "./adminCatalog";
import { deleteImageObjects } from "./imagePipeline";
import {
  normalizeImportFileFilter,
  UNKNOWN_IMPORT_FILE_VALUE,
  UNKNOWN_IMPORT_FILE_LABEL,
} from "./missingPhotos";
import { base32Decode, decryptAdminSecret, verifyTotpCode } from "./totp";

export type SupplierDeleteMode = "file" | "all";

export type SupplierDeletePreviewCounts = {
  matched: number;
  will_delete: number;
  will_unpublish: number;
  ordered: number;
  photos: number;
};

export type SupplierDeletePreview = {
  supplier_id: string;
  supplier_name: string;
  mode: SupplierDeleteMode;
  file_name: string | null;
  counts: SupplierDeletePreviewCounts;
};

function scopeConditions(input: {
  supplierId: string;
  mode: SupplierDeleteMode;
  fileName?: string | null;
}): SQL[] {
  const conditions: SQL[] = [eq(products.supplierId, input.supplierId)];

  if (input.mode === "file") {
    const fileFilter = normalizeImportFileFilter(input.fileName);

    if (!fileFilter) {
      throw new HttpError(400, "Choose an import file.");
    }

    conditions.push(
      fileFilter === UNKNOWN_IMPORT_FILE_VALUE
        ? sql`(${products.sourceFileName} is null or btrim(${products.sourceFileName}) = '')`
        : eq(products.sourceFileName, fileFilter),
    );
  }

  return conditions;
}

function fileLabel(input: {
  mode: SupplierDeleteMode;
  fileName?: string | null;
}): string | null {
  if (input.mode !== "file") {
    return null;
  }

  const fileFilter = normalizeImportFileFilter(input.fileName);

  return fileFilter === UNKNOWN_IMPORT_FILE_VALUE
    ? UNKNOWN_IMPORT_FILE_LABEL
    : fileFilter;
}

const orderedProductCondition = sql<boolean>`exists (
  select 1
  from ${orderItems}
  where ${orderItems.productId} = ${products.id}
)`;

export async function previewSupplierDelete(
  executor: Executor,
  input: {
    supplierId: string;
    mode: SupplierDeleteMode;
    fileName?: string | null;
  },
): Promise<SupplierDeletePreview> {
  const conditions = scopeConditions(input);
  const [supplier] = await executor
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(eq(suppliers.id, input.supplierId))
    .limit(1);

  if (!supplier) {
    throw new HttpError(404, "Supplier not found.");
  }

  const [productCounts] = await executor
    .select({
      matched: sql`count(*)`,
      ordered: sql`count(*) filter (where ${orderedProductCondition})`,
    })
    .from(products)
    .where(and(...conditions));
  const [photoCounts] = await executor
    .select({ photos: sql`count(*)` })
    .from(productImages)
    .innerJoin(products, eq(productImages.productId, products.id))
    .where(and(...conditions));
  const matched = Number(productCounts?.matched ?? 0);
  const ordered = Number(productCounts?.ordered ?? 0);

  return {
    supplier_id: supplier.id,
    supplier_name: supplier.name,
    mode: input.mode,
    file_name: fileLabel(input),
    counts: {
      matched,
      will_delete: Math.max(0, matched - ordered),
      will_unpublish: ordered,
      ordered,
      photos: Number(photoCounts?.photos ?? 0),
    },
  };
}

export type SupplierDeleteResult = {
  supplier_id: string;
  supplier_name: string;
  mode: SupplierDeleteMode;
  file_name: string | null;
  counts: SupplierDeletePreviewCounts & {
    removed_photo_rows: number;
    removed_files: number;
  };
  deleted_count: number;
  unpublished_count: number;
};

export async function deleteSupplierProducts(
  database: Database,
  options: {
    adminId: string;
    supplierId: string;
    mode: SupplierDeleteMode;
    fileName?: string | null;
    confirmationName: string;
    code: string;
    authSecret: string;
    now?: Date;
    deleteFiles?: (paths: string[]) => Promise<void>;
  },
): Promise<SupplierDeleteResult> {
  const now = options.now ?? new Date();
  const result = await database.transaction(async (tx) => {
    const [supplier] = await tx
      .select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(eq(suppliers.id, options.supplierId))
      .limit(1);

    if (!supplier) {
      throw new HttpError(404, "Supplier not found.");
    }

    if (
      options.confirmationName.trim().toLowerCase() !==
      supplier.name.trim().toLowerCase()
    ) {
      throw new HttpError(
        400,
        "Type the supplier name exactly to confirm.",
        {
          confirmation_name:
            "Type the supplier name exactly to confirm.",
        },
      );
    }

    const conditions = scopeConditions({
      supplierId: supplier.id,
      mode: options.mode,
      fileName: options.fileName,
    });
    const orderedRows = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(...conditions, orderedProductCondition))
      .for("update");
    const deleteRows = await tx
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          ...conditions,
          sql`not exists (
            select 1 from ${orderItems}
            where ${orderItems.productId} = ${products.id}
          )`,
        ),
      )
      .for("update");
    const orderedIds = orderedRows.map((row) => row.id);
    const deleteIds = deleteRows.map((row) => row.id);
    const matchedIds = [...orderedIds, ...deleteIds];

    if (matchedIds.length === 0) {
      throw new HttpError(
        400,
        "No products match this supplier and import file.",
      );
    }

    const [admin] = await tx
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.id, options.adminId))
      .for("update");

    if (!admin || admin.role !== "owner" || !admin.isActive) {
      throw new HttpError(
        403,
        "Only an active owner can delete supplier products.",
      );
    }

    if (!admin.totpEnabledAt || !admin.totpSecretEncrypted) {
      throw new HttpError(
        400,
        "Set up an authenticator app before deleting supplier products.",
      );
    }

    const secretText = decryptAdminSecret(
      admin.totpSecretEncrypted,
      options.authSecret,
    );

    if (!secretText) {
      throw new HttpError(
        400,
        "The authenticator secret could not be read.",
      );
    }

    let secret: Buffer;

    try {
      secret = base32Decode(secretText);
    } catch {
      throw new HttpError(
        400,
        "The authenticator secret could not be read.",
      );
    }

    const verified = verifyTotpCode({
      secret,
      code: options.code,
      now,
      lastUsedStep: admin.dangerTotpLastStep ?? null,
    });

    if (!verified.ok) {
      if (verified.reason === "replayed") {
        throw new HttpError(
          409,
          "This authenticator code was already used. Wait for the next code and try again.",
        );
      }

      throw new HttpError(
        400,
        verified.reason === "invalid_format"
          ? "Enter the current 6-digit authenticator code."
          : "The authenticator code is incorrect.",
      );
    }

    await tx
      .update(adminUsers)
      .set({ dangerTotpLastStep: verified.step })
      .where(eq(adminUsers.id, admin.id));

    const storedImages = await tx
      .select({
        id: productImages.id,
        storagePath: productImages.storagePath,
      })
      .from(productImages)
      .where(inArray(productImages.productId, matchedIds));
    const candidatePaths = [
      ...new Set(
        storedImages
          .map((image) => image.storagePath)
          .filter((path): path is string => Boolean(path)),
      ),
    ];

    if (storedImages.length > 0) {
      await tx
        .delete(productImages)
        .where(inArray(productImages.productId, matchedIds));
    }

    let pathsToDelete: string[] = [];

    if (candidatePaths.length > 0) {
      const stillUsed = await tx
        .select({ storagePath: productImages.storagePath })
        .from(productImages)
        .where(inArray(productImages.storagePath, candidatePaths));
      const usedPaths = new Set(
        stillUsed
          .map((row) => row.storagePath)
          .filter((path): path is string => Boolean(path)),
      );

      pathsToDelete = candidatePaths.filter(
        (storagePath) => !usedPaths.has(storagePath),
      );
    }

    if (orderedIds.length > 0) {
      await tx
        .update(products)
        .set({
          status: "draft",
          pendingImageUrls: null,
          imageDownloadFailureCode: null,
          imageDownloadFailureMessage: null,
          imageDownloadFailedAt: null,
          updatedAt: now,
        })
        .where(inArray(products.id, orderedIds));
    }

    if (deleteIds.length > 0) {
      await tx
        .delete(products)
        .where(inArray(products.id, deleteIds));
    }

    await writeAudit(tx, {
      adminUserId: admin.id,
      action: "product.supplier_delete",
      entity: "supplier",
      entityId: supplier.id,
      details: {
        supplier_id: supplier.id,
        supplier_name: supplier.name,
        mode: options.mode,
        file_name: fileLabel({
          mode: options.mode,
          fileName: options.fileName,
        }),
        matched_count: matchedIds.length,
        deleted_count: deleteIds.length,
        unpublished_count: orderedIds.length,
        removed_photo_rows: storedImages.length,
        removed_file_count: pathsToDelete.length,
        deleted_product_ids: deleteIds,
        unpublished_product_ids: orderedIds,
      },
    });

    return {
      supplier_id: supplier.id,
      supplier_name: supplier.name,
      mode: options.mode,
      file_name: fileLabel({
        mode: options.mode,
        fileName: options.fileName,
      }),
      counts: {
        matched: matchedIds.length,
        will_delete: deleteIds.length,
        will_unpublish: orderedIds.length,
        ordered: orderedIds.length,
        photos: storedImages.length,
        removed_photo_rows: storedImages.length,
        removed_files: pathsToDelete.length,
      },
      deleted_count: deleteIds.length,
      unpublished_count: orderedIds.length,
      pathsToDelete,
    };
  });

  const { pathsToDelete, ...response } = result;

  if (options.deleteFiles) {
    await options.deleteFiles(pathsToDelete);
  } else {
    await deleteImageObjects(pathsToDelete, "product image objects");
  }

  return response;
}
