import { describe, expect, it } from "vitest";
import {
  ORDER_TEXT_EVENTS,
  buildOrderText,
  isOrderTextEvent,
  orderTextLabel,
} from "../src/orderTexts";

describe("order text templates", () => {
  it("lists only the two delivery texts", () => {
    expect(ORDER_TEXT_EVENTS).toEqual([
      "ready_for_delivery",
      "out_for_delivery",
    ]);
  });

  it("builds the exact ready-for-delivery text", () => {
    expect(buildOrderText("ready_for_delivery", "ZF-100001")).toBe(
      "K&M Furniture Gallery: your order ZF-100001 is ready for delivery. We will contact you to arrange it. Reply STOP to opt out, HELP for help.",
    );
  });

  it("builds the exact out-for-delivery text", () => {
    expect(buildOrderText("out_for_delivery", "ZF-100001")).toBe(
      "K&M Furniture Gallery: your order ZF-100001 is out for delivery today. Reply STOP to opt out, HELP for help.",
    );
  });

  it("uses the requested action labels", () => {
    expect(orderTextLabel("ready_for_delivery")).toBe(
      "Ready for delivery",
    );
    expect(orderTextLabel("out_for_delivery")).toBe("Out for delivery");
  });

  it("recognises only the supported events", () => {
    expect(isOrderTextEvent("ready_for_delivery")).toBe(true);
    expect(isOrderTextEvent("out_for_delivery")).toBe(true);
    expect(isOrderTextEvent("review_request")).toBe(false);
    expect(isOrderTextEvent("marketing")).toBe(false);
  });
});
