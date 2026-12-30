import { asc, eq, sql } from "drizzle-orm";
import { suppliers, type Supplier } from "../db/schema";
import { HttpError, type Executor } from "./adminCatalog";

export const SUPPLIER_NAME_MAX_LENGTH = 120;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeSupplierName(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function serializeSupplier(row: Supplier) {
  return {
    id: row.id,
    name: row.name,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export async function listSuppliers(executor: Executor): Promise<Supplier[]> {
  return executor
    .select()
    .from(suppliers)
    .orderBy(sql`lower(${suppliers.name})`, asc(suppliers.name));
}

export async function findSupplierByName(
  executor: Executor,
  name: string,
): Promise<Supplier | null> {
  const normalized = normalizeSupplierName(name);
  const [row] = await executor
    .select()
    .from(suppliers)
    .where(sql`lower(${suppliers.name}) = lower(${normalized})`)
    .limit(1);

  return row ?? null;
}

export async function requireSupplier(
  executor: Executor,
  supplierId: unknown,
): Promise<Supplier> {
  if (typeof supplierId !== "string" || !UUID_PATTERN.test(supplierId.trim())) {
    throw new HttpError(400, "Choose a supplier before importing.");
  }

  const [row] = await executor
    .select()
    .from(suppliers)
    .where(eq(suppliers.id, supplierId.trim()))
    .limit(1);

  if (!row) {
    throw new HttpError(400, "The selected supplier was not found.");
  }

  return row;
}
