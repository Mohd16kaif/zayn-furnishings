import { and, count, desc, eq, inArray } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import type Stripe from "stripe";
import {
  calculateOrderTotals,
  calculateTaxCents,
  DELIVERY_STATE_RESTRICTION_MESSAGE,
  evaluateDiscountCode,
  formatProductDisplayName,
  isDeliveryState,
  isUuidV4,
  MAX_ORDER_QTY,
  ORDER_IDEMPOTENCY_KEY_HEADER,
  stateForZip,
  zipMatchesState,
  type DiscountIneligibilityReason,
  type OrderIdempotencyFingerprintInput,
} from "@zayn/shared";
import { z } from "zod";
import { db, type Database } from "../db/client";
import {
  categories,
  customers,
  deliveries,
  discountCodes,
  orderItems,
  orders,
  payments,
  products,
  type Order,
  type Product,
} from "../db/schema";
import { sendValidationError } from "../lib/adminCatalog";
import { serializeCustomerDelivery } from "../lib/customerOrderSerialization";
import { requireCustomer } from "../lib/customerAuth";
import { computeDeliveryQuote } from "../lib/deliveryPricing";
import {
  computeOrderIdempotencyFingerprint,
  isUniqueViolation,
} from "../lib/orderIdempotency";
import { primaryImagesByProduct } from "../lib/productImages";
import { reconcileOrderPayment } from "../lib/reconcileOrderPayment";
import { STRIPE_API_VERSION, stripe } from "../lib/stripe";
import {
  buildDiscountedTaxLineItems,
  getTaxClient,
} from "../lib/stripeTax";
import { rateLimitVisitorKey } from "../lib/storefrontAccess";
import { readStoreSettings } from "../lib/storeSettings";

const ORDER_RATE_LIMIT = 10;
const ORDER_RATE_LIMIT_WINDOW_MS = 60 * 1000;

const orderRateLimiter = rateLimit({
  windowMs: ORDER_RATE_LIMIT_WINDOW_MS,
  limit: ORDER_RATE_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: rateLimitVisitorKey,
  message: {
    error: "Too many order attempts. Please try again in a minute.",
  },
});

export const orderCustomerRateLimiter = rateLimit({
  windowMs: ORDER_RATE_LIMIT_WINDOW_MS,
  limit: ORDER_RATE_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req: Request) => `order-customer:${req.customer?.id ?? "unknown"}`,
  message: {
    error: "Too many order attempts. Please try again in a minute.",
  },
});

const zipSchema = z
  .string()
  .trim()
  .regex(/^\d{5}$/, "Enter a 5-digit US ZIP code.");

const shippingAddressSchema = z.object({
  name: z.string().trim().min(1, "Enter the recipient's name.").max(200),
  line1: z.string().trim().min(1, "Enter the street address.").max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1, "Enter the city.").max(120),
  state: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/, "Use a 2-letter state code.")
    .transform((value) => value.toUpperCase()),
  zip: zipSchema,
});

const createOrderSchema = z
  .object({
    items: z
      .array(
        z.object({
          product_id: z.string().uuid("A valid product id is required."),
          quantity: z
            .number()
            .int("Quantity must be a whole number.")
            .min(1, "Quantity must be at least 1.")
            .max(MAX_ORDER_QTY, `Quantity cannot exceed ${MAX_ORDER_QTY} per item.`),
        }),
      )
      .min(1, "Your cart is empty.")
      .max(50, "Your cart has too many items."),
    zip: zipSchema,
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .refine(
        (value) => z.string().email().safeParse(value).success,
        "Enter a valid email address.",
      ),
    shipping_address: shippingAddressSchema,
    discount_code: z.string().trim().min(1).max(64).optional(),
    sms_opt_in: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.shipping_address.zip !== value.zip) {
      ctx.addIssue({
        code: "custom",
        path: ["shipping_address", "zip"],
        message: "Shipping ZIP must match the delivery ZIP.",
      });
    }

    const quantities = new Map<string, number>();

    for (const item of value.items) {
      const total = (quantities.get(item.product_id) ?? 0) + item.quantity;
      quantities.set(item.product_id, total);
    }

    for (const quantity of quantities.values()) {
      if (quantity > MAX_ORDER_QTY) {
        ctx.addIssue({
          code: "custom",
          path: ["items"],
          message: `Quantity cannot exceed ${MAX_ORDER_QTY} per item.`,
        });
        break;
      }
    }
  });

function normalizeOrderBody(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return body;
  }

  const value = body as Record<string, unknown>;

  if (value.shipping_address !== undefined) {
    return value;
  }

  if (value.address !== undefined) {
    return { ...value, shipping_address: value.address };
  }

  if (
    typeof value.name === "string" &&
    typeof value.line1 === "string" &&
    typeof value.city === "string" &&
    typeof value.state === "string"
  ) {
    return {
      ...value,
      shipping_address: {
        name: value.name,
        line1: value.line1,
        line2: value.line2,
        city: value.city,
        state: value.state,
        zip: value.zip,
      },
    };
  }

  return value;
}

const DISCOUNT_ERRORS: Record<DiscountIneligibilityReason, string> = {
  inactive: "That discount code is not valid.",
  not_started: "That discount code is not active yet.",
  expired: "That discount code has expired.",
  min_order: "Your order does not meet the minimum for that discount code.",
  usage_limit: "That discount code has reached its usage limit.",
  invalid_value: "That discount code is not valid.",
};

type OrderLine = {
  product: Product;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
};

type CreatePaymentIntentParams = Stripe.PaymentIntentCreateParams & {
  payment_method_types: string[];
};

const IDEMPOTENCY_POLL_INTERVAL_MS = 200;
const IDEMPOTENCY_POLL_ATTEMPTS = 25;

function orderResponse(order: Order, clientSecret: string) {
  return {
    order_number: order.orderNumber,
    client_secret: clientSecret,
    total_cents: order.totalCents,
    breakdown: {
      subtotal_cents: order.subtotalCents,
      discount_cents: order.discountCents,
      delivery_fee_cents: order.deliveryFeeCents,
      tax_cents: order.taxCents,
      total_cents: order.totalCents,
      discount_code: order.discountCode,
    },
  };
}

async function findOrderByIdempotencyKey(
  database: Database,
  customerId: string,
  idempotencyKey: string,
): Promise<Order | null> {
  const [order] = await database
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.customerId, customerId),
        eq(orders.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);

  return order ?? null;
}

async function findOrderById(
  database: Database,
  orderId: string,
): Promise<Order | null> {
  const [order] = await database
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  return order ?? null;
}

async function waitForPaymentIntent(
  database: Database,
  orderId: string,
): Promise<Order | null> {
  let latest: Order | null = null;

  for (let attempt = 0; attempt < IDEMPOTENCY_POLL_ATTEMPTS; attempt += 1) {
    latest = await findOrderById(database, orderId);

    if (!latest || latest.status !== "pending" || latest.stripePaymentIntentId) {
      return latest;
    }

    await new Promise((resolve) =>
      setTimeout(resolve, IDEMPOTENCY_POLL_INTERVAL_MS),
    );
  }

  return latest;
}

async function replayOrder(
  database: Database,
  initialOrder: Order,
  res: Response,
): Promise<void> {
  const order =
    initialOrder.status === "pending" && !initialOrder.stripePaymentIntentId
      ? await waitForPaymentIntent(database, initialOrder.id)
      : initialOrder;

  if (!order) {
    res.status(409).json({
      error: "Your order is still being created, try again in a moment.",
    });
    return;
  }

  if (order.status !== "pending") {
    res.status(409).json({
      error: `This order can no longer be paid. Order ${order.orderNumber}.`,
      order_number: order.orderNumber,
    });
    return;
  }

  if (!order.stripePaymentIntentId) {
    res.status(409).json({
      error: "Your order is still being created, try again in a moment.",
      order_number: order.orderNumber,
    });
    return;
  }

  if (!stripe) {
    res.status(503).json({
      error: "Online payments are temporarily unavailable.",
      order_number: order.orderNumber,
    });
    return;
  }

  let paymentIntent: Stripe.PaymentIntent;

  try {
    paymentIntent = await stripe.paymentIntents.retrieve(
      order.stripePaymentIntentId,
    );
  } catch {
    res.status(502).json({
      error: "We could not reload your existing payment. Please try again.",
      order_number: order.orderNumber,
    });
    return;
  }

  if (!paymentIntent.client_secret) {
    res.status(502).json({
      error: "We could not reload your existing payment. Please try again.",
      order_number: order.orderNumber,
    });
    return;
  }

  res.set("Idempotent-Replayed", "true");
  res.status(200).json(orderResponse(order, paymentIntent.client_secret));
}

function idempotencyInput(
  input: z.infer<typeof createOrderSchema>,
): OrderIdempotencyFingerprintInput {
  return {
    items: input.items,
    zip: input.zip,
    email: input.email,
    shipping_address: input.shipping_address,
    discount_code: input.discount_code ?? null,
    sms_opt_in: input.sms_opt_in === true,
  };
}

export const ordersRouter = Router();

ordersRouter.post(
  "/orders",
  orderRateLimiter,
  requireCustomer,
  orderCustomerRateLimiter,
  async (req: Request, res: Response) => {
    const parsed = createOrderSchema.safeParse(normalizeOrderBody(req.body));

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    const idempotencyKey = (req.get(ORDER_IDEMPOTENCY_KEY_HEADER) ?? "").trim();

    if (!isUuidV4(idempotencyKey)) {
      res.status(400).json({
        error: "A valid Idempotency-Key header is required.",
      });
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const storeSettings = await readStoreSettings(db);

    if (!storeSettings.store_open) {
      res.status(503).json({ error: "The store is not open yet." });
      return;
    }

    if (!stripe) {
      res.status(503).json({
        error: "Online payments are temporarily unavailable.",
      });
      return;
    }

    const input = parsed.data;
    const verifiedState = stateForZip(input.zip);

    if (!verifiedState || !isDeliveryState(verifiedState)) {
      res.status(422).json({
        error: DELIVERY_STATE_RESTRICTION_MESSAGE,
      });
      return;
    }

    if (!zipMatchesState(input.zip, input.shipping_address.state)) {
      res.status(400).json({
        error: "This ZIP code does not match the state you chose.",
      });
      return;
    }

    const customerId = req.customer!.id;
    const idempotencyFingerprint = computeOrderIdempotencyFingerprint(
      idempotencyInput(input),
    );

    try {
      const existing = await findOrderByIdempotencyKey(
        db,
        customerId,
        idempotencyKey,
      );

      if (existing) {
        if (existing.idempotencyFingerprint !== idempotencyFingerprint) {
          res.status(422).json({
            error: "This checkout changed. Please try again.",
          });
          return;
        }

        await replayOrder(db, existing, res);
        return;
      }

      const requested = new Map<string, number>();

      for (const item of input.items) {
        requested.set(
          item.product_id,
          (requested.get(item.product_id) ?? 0) + item.quantity,
        );
      }

      const productIds = Array.from(requested.keys());
      const rows = await db
        .select()
        .from(products)
        .where(inArray(products.id, productIds));
      const productsById = new Map(rows.map((row) => [row.id, row]));

      const unavailable: Array<{
        product_id: string;
        name: string | null;
        reason: "unavailable" | "insufficient_stock";
      }> = [];
      const lines: OrderLine[] = [];

      for (const [productId, quantity] of requested) {
        const product = productsById.get(productId);

        if (!product || product.status !== "active") {
          unavailable.push({
            product_id: productId,
            name: product?.name ?? null,
            reason: "unavailable",
          });
          continue;
        }

        if (!product.madeToOrder && product.stockQty < quantity) {
          unavailable.push({
            product_id: productId,
            name: product.name,
            reason: "insufficient_stock",
          });
          continue;
        }

        const unitPriceCents =
          product.salePriceCents ?? product.priceCents;

        lines.push({
          product,
          quantity,
          unitPriceCents,
          lineTotalCents: unitPriceCents * quantity,
        });
      }

      if (unavailable.length > 0) {
        res.status(409).json({
          error:
            "Some items are no longer available. Please update your cart and try again.",
          unavailable,
        });
        return;
      }

      const subtotalCents = lines.reduce(
        (total, line) => total + line.lineTotalCents,
        0,
      );
      const { zone, computation } = await computeDeliveryQuote(
        db,
        input.zip,
        subtotalCents,
      );

      if (!zone) {
        res.status(422).json({
          error: `We do not currently deliver to ZIP ${input.zip}.`,
        });
        return;
      }

      let discountCents = 0;
      let appliedDiscountCode: string | null = null;

      if (input.discount_code) {
        const normalizedCode = input.discount_code.trim().toUpperCase();
        const [code] = await db
          .select()
          .from(discountCodes)
          .where(eq(discountCodes.code, normalizedCode))
          .limit(1);

        if (!code) {
          res.status(422).json({ error: DISCOUNT_ERRORS.inactive });
          return;
        }

        const evaluation = evaluateDiscountCode(
          {
            type: code.type,
            value: code.value,
            minOrderCents: code.minOrderCents,
            startsAt: code.startsAt,
            endsAt: code.endsAt,
            usageLimit: code.usageLimit,
            usedCount: code.usedCount,
            isActive: code.isActive,
          },
          subtotalCents,
        );

        if (!evaluation.eligible) {
          res.status(422).json({
            error: DISCOUNT_ERRORS[evaluation.reason],
          });
          return;
        }

        discountCents = evaluation.discountCents;
        appliedDiscountCode = code.code;
      }

      const address = input.shipping_address;
      let taxCents = calculateTaxCents(subtotalCents, {
        state: address.state,
        zip: address.zip,
      });
      let taxCalculationId: string | null = null;

      if (storeSettings.tax_enabled) {
        // The discount reduces each item's taxable amount in proportion to
        // its share of the subtotal.
        const taxLineItems = buildDiscountedTaxLineItems(
          lines.map((line) => ({
            reference: line.product.id,
            lineTotalCents: line.lineTotalCents,
            quantity: line.quantity,
          })),
          discountCents,
        );

        if (taxLineItems.length > 0 || computation.feeCents > 0) {
          try {
            const calculation = await getTaxClient().calculate({
              currency: "usd",
              lineItems: taxLineItems,
              shippingCents: computation.feeCents,
              address: {
                line1: address.line1,
                line2: address.line2 ?? null,
                city: address.city,
                state: address.state,
                zip: address.zip,
              },
              idempotencyKey: `tax-calculation-${customerId}-${idempotencyKey}`,
            });

            taxCents = calculation.taxCents;
            taxCalculationId = calculation.calculationId;
          } catch (error) {
            console.error(
              "Stripe Tax calculation failed:",
              error instanceof Error ? error.message : error,
            );
            // Fail closed. No order or payment is created, so the customer
            // can retry with the same Idempotency-Key.
            res.status(502).json({
              error:
                "We could not calculate sales tax for this order. Please try again or contact us.",
            });
            return;
          }
        }
      }

      const totals = calculateOrderTotals({
        subtotalCents,
        discountCents,
        deliveryFeeCents: computation.feeCents,
        taxCents,
      });

      let created: { id: string; orderNumber: string };

      try {
        created = await db.transaction(async (tx) => {
          const images = await primaryImagesByProduct(tx, productIds);
          const [existingCustomer] = await tx
            .select()
            .from(customers)
            .where(eq(customers.id, customerId))
            .for("update");

          if (!existingCustomer) {
            throw new Error("Customer account no longer exists.");
          }

          const now = new Date();
          const [customer] = await tx
            .update(customers)
            .set({
              email: input.email,
              name: existingCustomer.name || address.name,
              updatedAt: now,
              ...(input.sms_opt_in === true
                ? { smsOptIn: true, smsOptInAt: now }
                : {}),
            })
            .where(eq(customers.id, existingCustomer.id))
            .returning({
              id: customers.id,
              phone: customers.phone,
            });

          const [order] = await tx
            .insert(orders)
            .values({
              customerId: customer.id,
              email: input.email,
              status: "pending",
              subtotalCents: totals.subtotalCents,
              discountCents: totals.discountCents,
              deliveryFeeCents: totals.deliveryFeeCents,
              taxCents: totals.taxCents,
              totalCents: totals.totalCents,
              discountCode: appliedDiscountCode,
              shippingName: address.name,
              shippingLine1: address.line1,
              shippingLine2: address.line2 ?? null,
              shippingCity: address.city,
              shippingState: address.state,
              shippingZip: address.zip,
              shippingPhone: customer.phone,
              stripeTaxCalculationId: taxCalculationId,
              idempotencyKey,
              idempotencyFingerprint,
            })
            .returning({
              id: orders.id,
              orderNumber: orders.orderNumber,
            });

          await tx.insert(orderItems).values(
            lines.map((line) => ({
              orderId: order.id,
              productId: line.product.id,
              nameSnapshot: line.product.name,
              skuSnapshot: line.product.sku,
              imageUrlSnapshot: images.get(line.product.id)?.url ?? null,
              unitPriceCents: line.unitPriceCents,
              quantity: line.quantity,
              lineTotalCents: line.lineTotalCents,
            })),
          );

          await tx.insert(deliveries).values({
            orderId: order.id,
            method: null,
            status: "pending",
          });

          return order;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) {
          throw error;
        }

        const existing = await findOrderByIdempotencyKey(
          db,
          customerId,
          idempotencyKey,
        );

        if (!existing) {
          res.status(409).json({
            error: "Your order is still being created, try again in a moment.",
          });
          return;
        }

        if (existing.idempotencyFingerprint !== idempotencyFingerprint) {
          res.status(422).json({
            error: "This checkout changed. Please try again.",
          });
          return;
        }

        await replayOrder(db, existing, res);
        return;
      }

      let paymentIntent;

      try {
        const createParams: CreatePaymentIntentParams = {
          amount: totals.totalCents,
          currency: "usd",
          // Card only on purpose. Link adds bank and Klarna options.
          // Re-enable only if the client asks.
          payment_method_types: ["card"],
          metadata: {
            order_id: created.id,
            order_number: created.orderNumber,
            ...(taxCalculationId
              ? { tax_calculation_id: taxCalculationId }
              : {}),
          },
          receipt_email: input.email,
          description: `Order ${created.orderNumber}`,
        };

        paymentIntent = await stripe.paymentIntents.create(
          createParams,
          {
            idempotencyKey: `order-intent-${created.id}`,
            apiVersion: STRIPE_API_VERSION,
          },
        );

        await db
          .update(orders)
          .set({
            stripePaymentIntentId: paymentIntent.id,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, created.id));
      } catch (error) {
        console.error(
          "Stripe PaymentIntent creation failed:",
          error instanceof Error ? error.message : error,
        );

        await db
          .update(orders)
          .set({
            status: "cancelled",
            cancelledAt: new Date(),
            idempotencyKey: null,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, created.id));

        res.status(502).json({
          error:
            "We could not start the payment. Please try again or contact us.",
        });
        return;
      }

      res.status(201).json({
        order_number: created.orderNumber,
        client_secret: paymentIntent.client_secret,
        total_cents: totals.totalCents,
        breakdown: {
          subtotal_cents: totals.subtotalCents,
          discount_cents: totals.discountCents,
          delivery_fee_cents: totals.deliveryFeeCents,
          tax_cents: totals.taxCents,
          total_cents: totals.totalCents,
          discount_code: appliedDiscountCode,
        },
      });
    } catch (error) {
      console.error(
        "Failed to create order:",
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({
        error: "We could not create your order. Please try again.",
      });
    }
  },
);

ordersRouter.get(
  "/orders",
  requireCustomer,
  async (req: Request, res: Response) => {
    const parsed = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        page_size: z.coerce.number().int().min(1).max(50).default(10),
      })
      .safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const { page, page_size: pageSize } = parsed.data;
    const offset = (page - 1) * pageSize;

    try {
      const [rows, totalRows] = await Promise.all([
        db
          .select({
            orderNumber: orders.orderNumber,
            createdAt: orders.createdAt,
            totalCents: orders.totalCents,
            status: orders.status,
          })
          .from(orders)
          .where(eq(orders.customerId, req.customer!.id))
          .orderBy(desc(orders.createdAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ value: count() })
          .from(orders)
          .where(eq(orders.customerId, req.customer!.id)),
      ]);
      const total = Number(totalRows[0]?.value ?? 0);

      res.set("Cache-Control", "no-store");
      res.json({
        orders: rows.map((row) => ({
          order_number: row.orderNumber,
          created_at: row.createdAt,
          total_cents: row.totalCents,
          status: row.status,
        })),
        page,
        page_size: pageSize,
        total,
        has_more: offset + rows.length < total,
      });
    } catch (error) {
      console.error(
        "Failed to list customer orders:",
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({ error: "We could not load your orders." });
    }
  },
);

ordersRouter.get(
  "/orders/:orderNumber",
  requireCustomer,
  async (req: Request, res: Response) => {
    const parsed = z
      .string()
      .trim()
      .min(1)
      .max(40)
      .safeParse(req.params.orderNumber);

    if (!parsed.success) {
      res.status(400).json({ error: "A valid order number is required." });
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      let [order] = await db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.orderNumber, parsed.data),
            eq(orders.customerId, req.customer!.id),
          ),
        )
        .limit(1);

      if (!order) {
        res.status(404).json({ error: "Order not found." });
        return;
      }

      if (order.status === "pending" && order.stripePaymentIntentId) {
        const reconciliation = await reconcileOrderPayment(order);

        if (
          reconciliation.status === "reconciled" &&
          (reconciliation.result.status === "paid" ||
            reconciliation.result.status === "processing" ||
            reconciliation.result.status === "already_processed")
        ) {
          const [updated] = await db
            .select()
            .from(orders)
            .where(eq(orders.id, order.id))
            .limit(1);

          if (updated) {
            order = updated;
          }
        }
      }

      const [items, deliveryRows, paymentRows] = await Promise.all([
        db
          .select()
          .from(orderItems)
          .where(eq(orderItems.orderId, order.id)),
        db
          .select()
          .from(deliveries)
          .where(eq(deliveries.orderId, order.id))
          .limit(1),
        db
          .select({
            status: payments.status,
            amountCents: payments.amountCents,
          })
          .from(payments)
          .where(eq(payments.orderId, order.id)),
      ]);
      const delivery = deliveryRows[0] ?? null;
      const totalRefundedCents = paymentRows
        .filter((payment) => payment.status === "refunded")
        .reduce((total, payment) => total + payment.amountCents, 0);
      const itemProductIds = Array.from(
        new Set(
          items
            .map((item) => item.productId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const productInfoRows =
        itemProductIds.length > 0
          ? await db
              .select({
                id: products.id,
                madeToOrder: products.madeToOrder,
                categoryName: categories.name,
              })
              .from(products)
              .leftJoin(categories, eq(products.categoryId, categories.id))
              .where(inArray(products.id, itemProductIds))
          : [];
      const productInfoById = new Map(
        productInfoRows.map((row) => [row.id, row]),
      );
      const hasMadeToOrderItem = productInfoRows.some(
        (row) => row.madeToOrder,
      );
      const leadTimeText = hasMadeToOrderItem
        ? (await readStoreSettings(db)).lead_time_text.trim()
        : "";

      res.set("Cache-Control", "no-store");
      res.json({
        order_number: order.orderNumber,
        status: order.status,
        created_at: order.createdAt,
        sms_opt_in: req.customer!.smsOptIn,
        subtotal_cents: order.subtotalCents,
        discount_cents: order.discountCents,
        delivery_fee_cents: order.deliveryFeeCents,
        tax_cents: order.taxCents,
        total_cents: order.totalCents,
        total_refunded_cents: totalRefundedCents,
        discount_code: order.discountCode,
        lead_time_text: leadTimeText || null,
        address: {
          name: order.shippingName,
          line1: order.shippingLine1,
          line2: order.shippingLine2,
          city: order.shippingCity,
          state: order.shippingState,
          zip: order.shippingZip,
        },
        delivery_status: delivery?.status ?? null,
        delivery: delivery
          ? serializeCustomerDelivery(delivery)
          : null,
        items: items.map((item) => ({
          product_id: item.productId,
          name: formatProductDisplayName(
            item.nameSnapshot,
            item.productId
              ? productInfoById.get(item.productId)?.categoryName ?? null
              : null,
          ),
          sku: item.skuSnapshot,
          image_url: item.imageUrlSnapshot,
          unit_price_cents: item.unitPriceCents,
          quantity: item.quantity,
          line_total_cents: item.lineTotalCents,
        })),
      });
    } catch (error) {
      console.error(
        "Failed to load customer order:",
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({ error: "We could not load that order." });
    }
  },
);
