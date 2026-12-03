import { eq } from "drizzle-orm";
import { db } from "../db/client";
import { auditLog, orders } from "../db/schema";
import { truncateError } from "../emails/outbox";
import { getTaxClient } from "./stripeTax";

export type EnsureTaxTransactionResult =
  | { status: "skipped" }
  | { status: "created"; transactionId: string }
  | { status: "failed"; error: string };

/**
 * Creates the Stripe Tax transaction for a paid order once. Safe to call on
 * every webhook retry or reconciliation run: it does nothing once the order
 * already has a transaction id, and Stripe also deduplicates the request with
 * a stable idempotency key.
 */
export async function ensureOrderTaxTransaction(
  orderId: string,
): Promise<EnsureTaxTransactionResult> {
  if (!db) {
    return { status: "skipped" };
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (
    !order ||
    !order.stripeTaxCalculationId ||
    order.stripeTaxTransactionId
  ) {
    return { status: "skipped" };
  }

  try {
    const transaction = await getTaxClient().createTransaction({
      calculationId: order.stripeTaxCalculationId,
      reference: `order-${order.id}`,
      metadata: {
        order_id: order.id,
        order_number: order.orderNumber,
      },
      idempotencyKey: `tax-transaction-${order.id}`,
    });

    await db
      .update(orders)
      .set({
        stripeTaxTransactionId: transaction.transactionId,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));

    await db.insert(auditLog).values({
      action: "order.tax_transaction_created",
      entity: "order",
      entityId: order.id,
      details: {
        order_number: order.orderNumber,
        calculation_id: order.stripeTaxCalculationId,
        transaction_id: transaction.transactionId,
      },
    });

    return { status: "created", transactionId: transaction.transactionId };
  } catch (error) {
    const message = truncateError(
      error instanceof Error ? error.message : "Unknown Stripe Tax error.",
    );

    try {
      await db.insert(auditLog).values({
        action: "order.tax_transaction_failed",
        entity: "order",
        entityId: order.id,
        details: {
          order_number: order.orderNumber,
          calculation_id: order.stripeTaxCalculationId,
          error: message,
        },
      });
    } catch {
      // The failure is already surfaced through the return value. Never fail
      // the payment confirmation because audit logging failed.
    }

    return { status: "failed", error: message };
  }
}

export type TaxReversalResult = {
  status: "created" | "pending_manual" | "skipped";
  transactionId?: string;
  error?: string;
};

export type TaxReversalInput = {
  orderId: string;
  orderNumber: string;
  taxTransactionId: string | null;
  refundId: string;
  refundAmountCents: number;
  mode: "full" | "partial";
  adminUserId: string | null;
};

/**
 * Reverses the matching tax transaction for a refund. Never throws: if the
 * reversal cannot be created, the order audit log records that a manual tax
 * reversal is required.
 */
export async function recordTaxReversalForRefund(
  input: TaxReversalInput,
): Promise<TaxReversalResult> {
  if (!db) {
    return { status: "skipped" };
  }

  async function recordPending(reason: string): Promise<void> {
    try {
      await db!.insert(auditLog).values({
        adminUserId: input.adminUserId,
        action: "order.tax_reversal_pending_manual",
        entity: "order",
        entityId: input.orderId,
        details: {
          order_number: input.orderNumber,
          stripe_refund_id: input.refundId,
          amount_cents: input.refundAmountCents,
          mode: input.mode,
          reason,
        },
      });
    } catch {
      // Never fail a completed refund because the audit write failed.
    }
  }

  if (!input.taxTransactionId) {
    await recordPending("No Stripe Tax transaction is recorded for this order.");
    return {
      status: "pending_manual",
      error: "No Stripe Tax transaction is recorded for this order.",
    };
  }

  try {
    const transaction = await getTaxClient().createReversal({
      originalTransactionId: input.taxTransactionId,
      reference: `order-${input.orderId}-refund-${input.refundId}`,
      mode: input.mode,
      ...(input.mode === "partial"
        ? { amountCents: input.refundAmountCents }
        : {}),
      idempotencyKey: `tax-reversal-${input.refundId}`,
    });

    await db.insert(auditLog).values({
      adminUserId: input.adminUserId,
      action: "order.tax_reversal_created",
      entity: "order",
      entityId: input.orderId,
      details: {
        order_number: input.orderNumber,
        stripe_refund_id: input.refundId,
        amount_cents: input.refundAmountCents,
        mode: input.mode,
        transaction_id: transaction.transactionId,
      },
    });

    return { status: "created", transactionId: transaction.transactionId };
  } catch (error) {
    const message = truncateError(
      error instanceof Error
        ? error.message
        : "Unknown Stripe Tax reversal error.",
    );

    await recordPending(message);

    return { status: "pending_manual", error: message };
  }
}
