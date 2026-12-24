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

export function isDeliveryZipRange(
  zipStart: string,
  zipEnd: string,
): boolean {
  if (!/^\d{5}$/.test(zipStart) || !/^\d{5}$/.test(zipEnd)) {
    return false;
  }

  const start = Number(zipStart);
  const end = Number(zipEnd);

  if (start > end) {
    return false;
  }

  for (
    let prefix = Math.floor(start / 100);
    prefix <= Math.floor(end / 100);
    prefix += 1
  ) {
    const prefixZip = `${String(prefix).padStart(3, "0")}00`;

    if (!deliveryStateForZip(prefixZip)) {
      return false;
    }
  }

  return true;
}
