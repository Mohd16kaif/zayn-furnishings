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
import { discountCodes, orders, payments } from "../src/db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
}

vi.mock("../src/emails/orderNotifications", () => ({
  scheduleOrderPaidEmails: vi.fn(),
}));

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

type MarkOrderPaidModule = typeof import("../src/lib/markOrderPaid");

let client: ReturnType<typeof postgres> | null = null;
let database: ReturnType<typeof drizzle> | null = null;
let markOrderPaidModule: MarkOrderPaidModule | null = null;
const orderIds: string[] = [];
const discountIds: string[] = [];

function suffix(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  markOrderPaidModule = await import("../src/lib/markOrderPaid");
  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterAll(async () => {
  vi.restoreAllMocks();

  if (database) {
    if (orderIds.length > 0) {
      await database.delete(payments).where(inArray(payments.orderId, orderIds));
      await database.delete(orders).where(inArray(orders.id, orderIds));
    }

    if (discountIds.length > 0) {
      await database
        .delete(discountCodes)
        .where(inArray(discountCodes.id, discountIds));
    }
  }

  if (client) {
    await client.end();
  }

  const { connection } = await import("../src/db/client");
  await connection?.end();
});

describeWithDatabase("atomic discount usage", () => {
  it(
    "never increments a limited discount past its usage limit",
    async () => {
      if (!database || !markOrderPaidModule) {
        throw new Error("Test database is not configured.");
      }

      const tag = suffix();
      const code = `ONCE-${tag}`.toUpperCase();
      const [discount] = await database
        .insert(discountCodes)
        .values({
          code,
          type: "fixed",
          value: 100,
          usageLimit: 1,
          usedCount: 0,
          isActive: true,
        })
        .returning({ id: discountCodes.id });
      discountIds.push(discount.id);

      const insertedOrders = await database
        .insert(orders)
        .values([
          {
            email: `discount-test-${tag}-a@example.com`,
            status: "pending",
            subtotalCents: 1000,
            discountCents: 100,
            totalCents: 900,
            discountCode: code,
            stripePaymentIntentId: `pi_discount_${tag}_a`,
          },
          {
            email: `discount-test-${tag}-b@example.com`,
            status: "pending",
            subtotalCents: 1000,
            discountCents: 100,
            totalCents: 900,
            discountCode: code,
            stripePaymentIntentId: `pi_discount_${tag}_b`,
          },
        ])
        .returning({
          id: orders.id,
          stripePaymentIntentId: orders.stripePaymentIntentId,
        });
      orderIds.push(...insertedOrders.map((order) => order.id));

      const results = await Promise.all(
        insertedOrders.map((order) =>
          markOrderPaidModule!.markOrderPaid({
            paymentIntentId: order.stripePaymentIntentId!,
            amountReceivedCents: 900,
            currency: "usd",
          }),
        ),
      );

      expect(results.map((result) => result.status)).toEqual([
        "paid",
        "paid",
      ]);

      const [stored] = await database
        .select({ usedCount: discountCodes.usedCount })
        .from(discountCodes)
        .where(eq(discountCodes.id, discount.id))
        .limit(1);

      expect(stored?.usedCount).toBe(1);
    },
    30_000,
  );
});
