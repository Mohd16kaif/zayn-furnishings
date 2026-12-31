export const DELIVERY_FEE_TOKEN = "{{delivery_fee}}";

export function renderDeliveryPolicyText(
  text: string,
  deliveryFeeLabel: string,
): string {
  return text.split(DELIVERY_FEE_TOKEN).join(deliveryFeeLabel);
}

export const DELIVERY_POLICY = {
  title: "Delivery",
  sections: [
    {
      heading: null,
      paragraphs: [
        "Delivery is {{delivery_fee}} per order within our service area in Washington, D.C., Maryland, and Virginia. We'll contact you when your order is ready to schedule delivery. If you need to reschedule or update your address, email us at info@kandmfurniture.com.",
        "Flat-rate delivery with setup included in Washington, D.C., Maryland, and Virginia.",
        "Delivery in 7 to 10 days.",
      ],
    },
    {
      heading: "Preparing for Delivery",
      paragraphs: [
        "Please measure doorways, hallways, stairs, and elevators to make sure your furniture will fit. Let us know in advance about any parking or building access instructions.",
      ],
    },
    {
      heading: "Receiving Your Order and Reporting Damage",
      paragraphs: [
        "Inspect the packaging and any visible furniture surfaces before signing the delivery receipt. Describe any visible damage on the receipt before signing. If you notice significant damage and are considering refusing delivery, contact K&M Furniture for instructions.",
        "Please report delivery damage within 24 hours of receiving your order by emailing info@kandmfurniture.com. Include your order number, a brief description of the damage, and clear photos of the damaged item and its packaging. Please keep the packaging until we've reviewed your claim.",
      ],
    },
    {
      heading: "Manufacturer warranties",
      paragraphs: [
        "Some products come with a manufacturer's limited warranty. Contact K&M Furniture for help submitting a claim and confirming the applicable repair, replacement, or shipping terms.",
      ],
    },
    {
      heading: "Clearance merchandise",
      paragraphs: [
        "Clearance items are sold as-is and are final sale, subject to applicable law. Clearance mattresses and foundations are eligible for shipment. Other clearance items are available for pickup only.",
      ],
    },
  ],
} as const;
