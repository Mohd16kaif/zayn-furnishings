export const ORDER_TEXT_EVENTS = [
  "ready_for_delivery",
  "out_for_delivery",
] as const;

export type OrderTextEvent = (typeof ORDER_TEXT_EVENTS)[number];

export const ORDER_TEXT_STATUSES = ["sent", "failed", "skipped"] as const;

export type OrderTextStatus = (typeof ORDER_TEXT_STATUSES)[number];

export function isOrderTextEvent(value: string): value is OrderTextEvent {
  return (ORDER_TEXT_EVENTS as readonly string[]).includes(value);
}

export function orderTextLabel(event: OrderTextEvent): string {
  return event === "ready_for_delivery"
    ? "Ready for delivery"
    : "Out for delivery";
}

export function buildOrderText(
  event: OrderTextEvent,
  orderNumber: string,
): string {
  if (event === "ready_for_delivery") {
    return `K&M Furniture Gallery: your order ${orderNumber} is ready for delivery. We will contact you to arrange it. Reply STOP to opt out, HELP for help.`;
  }

  return `K&M Furniture Gallery: your order ${orderNumber} is out for delivery today. Reply STOP to opt out, HELP for help.`;
}
