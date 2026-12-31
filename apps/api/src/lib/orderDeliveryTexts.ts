import { normalizeUsPhone } from "@zayn/shared";

export type DeliveryTextCustomer = {
  smsOptIn: boolean;
  phone: string | null;
} | null;

export type DeliveryTextRecipient =
  | { ok: true; phone: string }
  | { ok: false; reason: string };

export function resolveDeliveryTextRecipient(
  customer: DeliveryTextCustomer,
): DeliveryTextRecipient {
  if (!customer) {
    return {
      ok: false,
      reason: "No customer record is linked to this order.",
    };
  }

  if (customer.smsOptIn !== true) {
    return {
      ok: false,
      reason: "Customer did not tick delivery-text consent.",
    };
  }

  const rawPhone = customer.phone?.trim() ?? "";

  if (!rawPhone) {
    return {
      ok: false,
      reason: "No phone number is tied to this consent.",
    };
  }

  const phone = normalizeUsPhone(rawPhone);

  if (!phone) {
    return {
      ok: false,
      reason: "The consent phone number is not a valid US number.",
    };
  }

  return { ok: true, phone };
}
