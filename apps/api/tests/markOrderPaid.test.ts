import { describe, expect, it, vi } from "vitest";
import {
  decidePaidTransition,
  markOrderPaid,
  succeededPaymentRawEventId,
} from "../src/lib/markOrderPaid";

describe("markOrderPaid helpers", () => {
  it("uses one deterministic raw event id for every succeeded path", () => {
    expect(succeededPaymentRawEventId("pi_123")).toBe("pi_succeeded:pi_123");
    expect(succeededPaymentRawEventId("pi_123")).toBe(
      succeededPaymentRawEventId("pi_123"),
    );
  });

  it("only marks a pending order with the exact total", () => {
    expect(decidePaidTransition("pending", 12500, 12500)).toBe("mark_paid");
    expect(decidePaidTransition("pending", 12499, 12500)).toBe(
      "amount_mismatch",
    );
    expect(decidePaidTransition("pending", 12501, 12500)).toBe(
      "amount_mismatch",
    );
  });

  it("never processes an order twice", () => {
    expect(decidePaidTransition("paid", 12500, 12500)).toBe(
      "already_processed",
    );
    expect(decidePaidTransition("processing", 12500, 12500)).toBe(
      "already_processed",
    );
    expect(decidePaidTransition("cancelled", 12500, 12500)).toBe(
      "already_processed",
    );
  });

  it("refuses a non-USD currency safely and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const result = await markOrderPaid({
        paymentIntentId: "pi_currency",
        amountReceivedCents: 12500,
        currency: "eur",
      });

      expect(result).toEqual({
        status: "currency_mismatch",
        stock: [],
        shortages: [],
      });
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });
});
