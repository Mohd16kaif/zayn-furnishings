import type { Metadata } from "next";
import Link from "next/link";
import { ContentPage } from "@/components/storefront/content-page";
import { buildPageMetadata } from "@/lib/pageMetadata";

export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: "Terms of Service",
  description:
    "Terms for using kandmfurniture.com and ordering from K&M Furniture Gallery, including orders, payment, delivery, cancellations and SMS codes.",
  path: "/terms",
});

export default function TermsPage() {
  return (
    <ContentPage title="Terms of Service">
      <p className="zf-page__updated">Last updated: December 24, 2026</p>

      <section>
        <h2>1. About</h2>
        <p>
          These terms apply to your use of kandmfurniture.com, run by K&amp;M
          Furniture Gallery. By using the site or ordering, you agree to them.
        </p>
      </section>

      <section>
        <h2>2. Orders</h2>
        <p>
          Prices are in US dollars. We may decline or cancel an order, for
          example for a pricing error or an unavailable item, and refund any
          amount paid for it.
        </p>
      </section>

      <section>
        <h2>3. Products</h2>
        <p>
          Many items are ordered from our supplier after you pay. Colors may
          look different on your screen.
        </p>
      </section>

      <section>
        <h2>4. Payment</h2>
        <p>Payment is processed by Stripe at checkout.</p>
      </section>

      <section>
        <h2>5. Delivery</h2>
        <p>
          Delivery is available in Washington, D.C., Maryland and Virginia
          only, at $199 per order, setup included. Delivery is in 7 to 10 days
          when the item is available in our supplier&apos;s warehouse. See{" "}
          <Link href="/delivery" prefetch={false}>
            /delivery
          </Link>
          .
        </p>
      </section>

      <section>
        <h2>6. Cancellations and damage</h2>
        <p>
          Once an order is submitted it cannot be cancelled. Report damage or
          manufacturing defects at delivery or within 24 hours; we will then
          exchange the item. See{" "}
          <Link href="/returns" prefetch={false}>
            /returns
          </Link>
          .
        </p>
      </section>

      <section>
        <h2>7. SMS program &quot;K&amp;M Furniture Gallery verification codes&quot;</h2>
        <p>
          We send one-time codes when you request one to sign in or check out.
          Message frequency varies with your requests. Message and data rates
          may apply. Reply STOP to opt out, HELP for help, or email{" "}
          <a href="mailto:info@kandmfurniture.com">
            info@kandmfurniture.com
          </a>
          . Carriers are not liable for delayed or undelivered messages. See{" "}
          <Link href="/privacy" prefetch={false}>
            /privacy
          </Link>
          .
        </p>
      </section>

      <section>
        <h2>8. Site content</h2>
        <p>
          Do not copy or misuse the site or interfere with its operation.
        </p>
      </section>

      <section>
        <h2>9. Changes and contact</h2>
        <p>
          Updates are posted here.{" "}
          <a href="mailto:info@kandmfurniture.com">
            info@kandmfurniture.com
          </a>
        </p>
      </section>
    </ContentPage>
  );
}
