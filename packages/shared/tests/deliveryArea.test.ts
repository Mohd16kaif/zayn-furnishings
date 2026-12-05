import { describe, expect, it } from "vitest";
import {
  DELIVERY_STATE_RESTRICTION_MESSAGE,
  DELIVERY_STATES,
  deliveryRestrictionForZip,
  deliveryStateForZip,
  isDeliveryState,
} from "../src/deliveryArea";

describe("DMV delivery area", () => {
  it("keeps the allowed states in one shared list", () => {
    expect(DELIVERY_STATES).toEqual(["DC", "MD", "VA"]);
  });

  it.each([
    ["20001", "DC"],
    ["21201", "MD"],
    ["22201", "VA"],
  ])("accepts %s as %s", (zip, state) => {
    expect(deliveryStateForZip(zip)).toBe(state);
    expect(deliveryRestrictionForZip(zip)).toBeNull();
  });

  it.each(["90210", "10001", "75201"])(
    "rejects %s with the shared message",
    (zip) => {
      expect(deliveryStateForZip(zip)).toBeNull();
      expect(deliveryRestrictionForZip(zip)).toBe(
        DELIVERY_STATE_RESTRICTION_MESSAGE,
      );
    },
  );

  it("rejects a ZIP that cannot be mapped to a state the same way", () => {
    expect(deliveryStateForZip("00000")).toBeNull();
    expect(deliveryRestrictionForZip("00000")).toBe(
      DELIVERY_STATE_RESTRICTION_MESSAGE,
    );
  });

  it("checks state codes case-insensitively", () => {
    expect(isDeliveryState("dc")).toBe(true);
    expect(isDeliveryState(" md ")).toBe(true);
    expect(isDeliveryState("va")).toBe(true);
    expect(isDeliveryState("ny")).toBe(false);
    expect(isDeliveryState(null)).toBe(false);
  });
});
