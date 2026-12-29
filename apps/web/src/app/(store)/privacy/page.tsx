import type { Metadata } from "next";
import { ContentPage } from "@/components/storefront/content-page";
import { buildPageMetadata } from "@/lib/pageMetadata";

export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: "Privacy Policy",
  description:
    "How K&M Furniture Gallery collects, uses, shares and protects your information when you use kandmfurniture.com.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <ContentPage title="Privacy Policy">
      <p className="zf-page__updated">Last updated: December 29, 2026</p>

      <p>
        This policy applies to kandmfurniture.com, run by K&amp;M Furniture
        Gallery.
      </p>

      <section>
        <h2>1. Information we collect</h2>
        <p>
          We collect your name, email address, phone number, delivery address,
          order details, messages you send us, and basic technical data such
          as your IP address for security.
        </p>
      </section>

      <section>
        <h2>2. How we use it</h2>
        <p>
          We use your information to verify your phone number, process orders
          and payments, arrange delivery, send order emails, provide support,
          prevent fraud and meet legal obligations.
        </p>
      </section>

      <section>
        <h2>3. Payments</h2>
        <p>
          Payments are handled by Stripe. We do not store your full card
          number.
        </p>
      </section>

      <section>
        <h2>4. Sharing</h2>
        <p>
          We share information with service providers only as needed to run
          the store (payments: Stripe; verification texts: Twilio; email:
          Resend; hosting and security providers; delivery and fulfillment
          partners), and when required by law. We do not sell personal
          information.
        </p>
      </section>

      <section>
        <h2>5. Text messaging</h2>
        <p>
          We send login verification codes when you request them. If you opt
          in at checkout, we also send delivery texts when your order is ready
          for delivery and when it is out for delivery, and a review request
          after delivery.
        </p>
        <p>
          No mobile information will be shared or sold to third parties or
          affiliates for marketing or promotional purposes. Text messaging
          opt-in data and consent will not be shared with or sold to any third
          parties or affiliates for marketing.
        </p>
      </section>

      <section>
        <h2>6. Cookies and browser storage</h2>
        <p>
          Cookies and browser storage are used to keep you signed in and run
          the cart and checkout. Wishlist and recently viewed items stay in
          your browser.
        </p>
      </section>

      <section>
        <h2>7. Retention</h2>
        <p>
          We keep information as long as needed for orders, support, and legal
          and tax records.
        </p>
      </section>

      <section>
        <h2>8. Security</h2>
        <p>
          We use reasonable safeguards, but no system is completely secure.
        </p>
      </section>

      <section>
        <h2>9. Your choices</h2>
        <p>
          Email{" "}
          <a href="mailto:info@kandmfurniture.com">
            info@kandmfurniture.com
          </a>{" "}
          to ask to access, correct or delete your information.
        </p>
      </section>

      <section>
        <h2>10. Children</h2>
        <p>The store is not directed to children under 13.</p>
      </section>

      <section>
        <h2>11. Changes</h2>
        <p>Updates are posted on this page.</p>
      </section>

      <section>
        <h2>12. Contact</h2>
        <p>
          <a href="mailto:info@kandmfurniture.com">
            info@kandmfurniture.com
          </a>
        </p>
      </section>
    </ContentPage>
  );
}
