import { stateForZip } from "./zipState";

export const DELIVERY_STATES = ["DC", "MD", "VA"] as const;

export type DeliveryState = (typeof DELIVERY_STATES)[number];

export const DELIVERY_STATE_RESTRICTION_MESSAGE =
  "We currently deliver only in Washington DC, Maryland and Virginia.";

export function isDeliveryState(
  state: string | null | undefined,
): state is DeliveryState {
  if (!state) {
    return false;
  }

  return (DELIVERY_STATES as readonly string[]).includes(
    state.trim().toUpperCase(),
  );
}

export function deliveryStateForZip(zip: string): DeliveryState | null {
  const state = stateForZip(zip);

  return isDeliveryState(state) ? state : null;
}

export function deliveryRestrictionForZip(zip: string): string | null {
  return deliveryStateForZip(zip) ? null : DELIVERY_STATE_RESTRICTION_MESSAGE;
}
