import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { auditLog, orders } from "../src/db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
}

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

type OrderTaxModule = typeof import("../src/lib/orderTax");
type StripeTaxModule = typeof import("../src/lib/stripeTax");
type PostgresClient = ReturnType<typeof postgres>;
type Database = ReturnType<typeof drizzle>;

let client: PostgresClient | null = null;
let database: Database | null = null;
let orderTax: OrderTaxModule | null = null;
let stripeTax: StripeTaxModule | null = null;
let createdOrderIds: string[] = [];

const createTransaction = vi.fn();
const createReversal = vi.fn();
const calculate = vi.fn();

const fakeClient = {
  calculate,
  createTransaction,
  createReversal,
};

function suffix(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

async function insertOrder(values: {
  stripeTaxCalculationId: string | null;
  stripeTaxTransactionId?: string | null;
}): Promise<string> {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  const [order] = await database
    .insert(orders)
    .values({
      email: `tax-test-${suffix()}@example.com`,
      status: "paid",
      subtotalCents: 1000,
      taxCents: 80,
      totalCents: 1080,
      stripeTaxCalculationId: values.stripeTaxCalculationId,
      stripeTaxTransactionId: values.stripeTaxTransactionId ?? null,
    })
    .returning({ id: orders.id });

  createdOrderIds.push(order.id);

  return order.id;
}

async function fetchOrder(orderId: string) {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  const [order] = await database
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  return order;
}

async function auditActions(orderId: string): Promise<string[]> {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  const rows = await database
    .select({ action: auditLog.action })
    .from(auditLog)
    .where(eq(auditLog.entityId, orderId));

  return rows.map((row) => row.action);
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  orderTax = await import("../src/lib/orderTax");
  stripeTax = await import("../src/lib/stripeTax");

  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);
});

beforeEach(() => {
  createTransaction.mockReset();
  createReversal.mockReset();
  calculate.mockReset();

  if (stripeTax) {
    stripeTax.setTaxClientForTests(fakeClient);
  }
});

afterAll(async () => {
  if (stripeTax) {
    stripeTax.setTaxClientForTests(null);
  }

  if (database) {
    if (createdOrderIds.length > 0) {
      await database
        .delete(auditLog)
        .where(inArray(auditLog.entityId, createdOrderIds));
      await database.delete(orders).where(inArray(orders.id, createdOrderIds));
    }
  }

  if (client) {
    await client.end();
  }

  const { connection } = await import("../src/db/client");
  await connection?.end();

  createdOrderIds = [];
});

describeWithDatabase("order tax transactions", () => {
  it("creates the tax transaction once and skips later retries", async () => {
    if (!orderTax) {
      throw new Error("Tax module did not load.");
    }

    const orderId = await insertOrder({
      stripeTaxCalculationId: "calc_once",
    });
    createTransaction.mockResolvedValue({ transactionId: "tax_txn_once" });

    const first = await orderTax.ensureOrderTaxTransaction(orderId);
    const second = await orderTax.ensureOrderTaxTransaction(orderId);
    const order = await fetchOrder(orderId);

    expect(first).toEqual({
      status: "created",
      transactionId: "tax_txn_once",
    });
    expect(second).toEqual({ status: "skipped" });
    expect(createTransaction).toHaveBeenCalledTimes(1);
    expect(createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        calculationId: "calc_once",
        reference: `order-${orderId}`,
        idempotencyKey: `tax-transaction-${orderId}`,
      }),
    );
    expect(order?.stripeTaxTransactionId).toBe("tax_txn_once");
    expect(await auditActions(orderId)).toContain(
      "order.tax_transaction_created",
    );
  });

  it("records a failure and succeeds on a later retry", async () => {
    if (!orderTax) {
      throw new Error("Tax module did not load.");
    }

    const orderId = await insertOrder({
      stripeTaxCalculationId: "calc_retry",
    });
    createTransaction
      .mockRejectedValueOnce(new Error("Stripe Tax is down"))
      .mockResolvedValueOnce({ transactionId: "tax_txn_retry" });

    const failed = await orderTax.ensureOrderTaxTransaction(orderId);
    const afterFailure = await fetchOrder(orderId);

    expect(failed.status).toBe("failed");
    expect(afterFailure?.stripeTaxTransactionId).toBeNull();
    expect(await auditActions(orderId)).toContain(
      "order.tax_transaction_failed",
    );

    const retried = await orderTax.ensureOrderTaxTransaction(orderId);
    const afterRetry = await fetchOrder(orderId);

    expect(retried).toEqual({
      status: "created",
      transactionId: "tax_txn_retry",
    });
    expect(afterRetry?.stripeTaxTransactionId).toBe("tax_txn_retry");
  });

  it("skips orders that were created without Stripe Tax", async () => {
    if (!orderTax) {
      throw new Error("Tax module did not load.");
    }

    const orderId = await insertOrder({ stripeTaxCalculationId: null });

    expect(await orderTax.ensureOrderTaxTransaction(orderId)).toEqual({
      status: "skipped",
    });
    expect(createTransaction).not.toHaveBeenCalled();
  });

  it("creates a partial tax reversal for a partial refund", async () => {
    if (!orderTax) {
      throw new Error("Tax module did not load.");
    }

    const orderId = await insertOrder({
      stripeTaxCalculationId: "calc_refund",
      stripeTaxTransactionId: "tax_txn_refund",
    });
    createReversal.mockResolvedValue({ transactionId: "tax_rev_partial" });

    const result = await orderTax.recordTaxReversalForRefund({
      orderId,
      orderNumber: "ZF-TEST-REFUND",
      taxTransactionId: "tax_txn_refund",
      refundId: "re_partial",
      refundAmountCents: 500,
      mode: "partial",
      adminUserId: null,
    });

    expect(result).toEqual({
      status: "created",
      transactionId: "tax_rev_partial",
    });
    expect(createReversal).toHaveBeenCalledWith({
      originalTransactionId: "tax_txn_refund",
      reference: `order-${orderId}-refund-re_partial`,
      mode: "partial",
      amountCents: 500,
      idempotencyKey: "tax-reversal-re_partial",
    });
    expect(await auditActions(orderId)).toContain(
      "order.tax_reversal_created",
    );
  });

  it("records a manual tax reversal when no transaction exists", async () => {
    if (!orderTax) {
      throw new Error("Tax module did not load.");
    }

    const orderId = await insertOrder({
      stripeTaxCalculationId: "calc_manual",
    });

    const result = await orderTax.recordTaxReversalForRefund({
      orderId,
      orderNumber: "ZF-TEST-MANUAL",
      taxTransactionId: null,
      refundId: "re_manual",
      refundAmountCents: 1080,
      mode: "full",
      adminUserId: null,
    });

    expect(result.status).toBe("pending_manual");
    expect(createReversal).not.toHaveBeenCalled();
    expect(await auditActions(orderId)).toContain(
      "order.tax_reversal_pending_manual",
    );
  });

  it("records a manual tax reversal when the reversal call fails", async () => {
    if (!orderTax) {
      throw new Error("Tax module did not load.");
    }

    const orderId = await insertOrder({
      stripeTaxCalculationId: "calc_fail",
      stripeTaxTransactionId: "tax_txn_fail",
    });
    createReversal.mockRejectedValue(new Error("Stripe reversal failed"));

    const result = await orderTax.recordTaxReversalForRefund({
      orderId,
      orderNumber: "ZF-TEST-FAIL",
      taxTransactionId: "tax_txn_fail",
      refundId: "re_fail",
      refundAmountCents: 1080,
      mode: "full",
      adminUserId: null,
    });

    expect(result.status).toBe("pending_manual");
    expect(await auditActions(orderId)).toContain(
      "order.tax_reversal_pending_manual",
    );
  });
});
