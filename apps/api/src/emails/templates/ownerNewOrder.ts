import { escapeHtml, safeHeader } from "./escape";
import { formatEmailMoney } from "./format";
import { renderEmailLayout } from "./layout";

const INK = "#2A1D14";
const GOLD = "#B8893B";
const MUTED = "#6B5A4E";
const BORDER = "#E5D9CC";

export type OwnerNewOrderItem = {
  sku: string | null;
  name: string;
  quantity: number;
};

export type OwnerNewOrderAddress = {
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};

export type OwnerNewOrderData = {
  orderNumber: string;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  shippingAddress: OwnerNewOrderAddress;
  items: OwnerNewOrderItem[];
  deliveryFeeCents: number;
  totalCents: number;
  taxCents?: number;
  webOrigin: string;
  storeName: string;
};

export type OwnerNewOrderEmail = {
  subject: string;
  html: string;
  text: string;
};

function addressLines(address: OwnerNewOrderAddress): string[] {
  const cityState = [address.city, address.state]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(", ");
  const cityStateZip = [cityState, address.zip]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" ");

  return [
    address.name,
    address.line1,
    address.line2,
    cityStateZip,
  ].filter((value): value is string => Boolean(value?.trim()));
}

export function renderOwnerNewOrder(
  data: OwnerNewOrderData,
): OwnerNewOrderEmail {
  const orderUrl = `${data.webOrigin}/admin/orders/${encodeURIComponent(
    data.orderNumber,
  )}`;
  const customerName =
    data.customerName?.trim() ||
    data.shippingAddress.name?.trim() ||
    "Customer";
  const customerPhone = data.customerPhone?.trim() || "Not provided";
  const customerEmail = data.customerEmail?.trim() || "Not provided";
  const total = formatEmailMoney(data.totalCents);
  const deliveryFee = formatEmailMoney(data.deliveryFeeCents);
  const lines = addressLines(data.shippingAddress);
  const addressHtml =
    lines.length > 0
      ? lines.map((line) => `<div>${escapeHtml(line)}</div>`).join("")
      : "Not provided";
  const addressText = lines.length > 0 ? lines.join("\n") : "Not provided";
  const itemsHtml = data.items
    .map(
      (item) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid ${BORDER};color:${MUTED};">${escapeHtml(item.sku?.trim() || "—")}</td>
        <td style="padding:8px 8px;border-bottom:1px solid ${BORDER};color:${INK};">${escapeHtml(item.name)}</td>
        <td align="right" style="padding:8px 0;border-bottom:1px solid ${BORDER};color:${INK};white-space:nowrap;">${escapeHtml(item.quantity)}</td>
      </tr>`,
    )
    .join("");
  const itemsText = data.items
    .map(
      (item) =>
        `- SKU: ${item.sku?.trim() || "—"} | Item: ${item.name} | Qty: ${item.quantity}`,
    )
    .join("\n");

  const bodyHtml = `
    <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.3;color:${INK};">
      New paid order
    </h1>
    <p style="margin:0 0 20px 0;color:${MUTED};">
      Order <strong style="color:${INK};">${escapeHtml(data.orderNumber)}</strong>
      has been paid.
    </p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;">
      <tr>
        <td style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${MUTED};">Customer</td>
        <td align="right" style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${INK};">${escapeHtml(customerName)}</td>
      </tr>
      <tr>
        <td style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${MUTED};">Phone</td>
        <td align="right" style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${INK};">${escapeHtml(customerPhone)}</td>
      </tr>
      <tr>
        <td style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${MUTED};">Email</td>
        <td align="right" style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${INK};">${escapeHtml(customerEmail)}</td>
      </tr>
      <tr>
        <td style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${MUTED};">Delivery fee</td>
        <td align="right" style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${INK};">${escapeHtml(deliveryFee)}</td>
      </tr>
      ${
        (data.taxCents ?? 0) > 0
          ? `<tr>
        <td style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${MUTED};">Tax</td>
        <td align="right" style="padding:6px 0;border-bottom:1px solid ${BORDER};color:${INK};">${escapeHtml(formatEmailMoney(data.taxCents ?? 0))}</td>
      </tr>`
          : ""
      }
      <tr>
        <td style="padding:10px 0 0 0;color:${INK};font-weight:bold;">Total</td>
        <td align="right" style="padding:10px 0 0 0;color:${INK};font-weight:bold;">${escapeHtml(total)}</td>
      </tr>
    </table>

    <h2 style="margin:0 0 8px 0;font-family:Georgia,'Times New Roman',serif;font-size:18px;color:${INK};">
      Delivery address
    </h2>
    <div style="margin:0 0 24px 0;color:${MUTED};line-height:1.7;">
      ${addressHtml}
    </div>

    <h2 style="margin:0 0 8px 0;font-family:Georgia,'Times New Roman',serif;font-size:18px;color:${INK};">
      Items
    </h2>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;border-collapse:collapse;">
      <tr>
        <th align="left" style="padding:0 0 8px 0;border-bottom:1px solid ${BORDER};font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">SKU</th>
        <th align="left" style="padding:0 8px 8px 8px;border-bottom:1px solid ${BORDER};font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">Item</th>
        <th align="right" style="padding:0 0 8px 0;border-bottom:1px solid ${BORDER};font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">Qty</th>
      </tr>
      ${itemsHtml}
    </table>

    <p style="margin:0;">
      <a href="${escapeHtml(orderUrl)}" style="display:inline-block;padding:12px 20px;background:${GOLD};color:#FFFFFF;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;">
        Open the order
      </a>
    </p>`;

  return {
    subject: safeHeader(
      `New order ${data.orderNumber} (${total})`,
    ),
    html: renderEmailLayout({
      title: `New order ${data.orderNumber}`,
      storeName: data.storeName,
      bodyHtml,
    }),
    text: `${data.storeName}

New paid order ${data.orderNumber}

Customer: ${customerName}
Phone: ${customerPhone}
Email: ${customerEmail}

Delivery address:
${addressText}

Items:
${itemsText || "No items."}

Delivery fee: ${deliveryFee}
${
  (data.taxCents ?? 0) > 0
    ? `Tax: ${formatEmailMoney(data.taxCents ?? 0)}\n`
    : ""
}Total: ${total}

Open the order: ${orderUrl}
`,
  };
}
