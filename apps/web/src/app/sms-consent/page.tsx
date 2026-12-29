import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { buildPageMetadata } from "@/lib/pageMetadata";
import {
  SMS_CONSENT_CHECKBOX_TEXT,
  SMS_CONSENT_CONFIRMATION_TEXT,
} from "@/lib/smsConsent";

export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: "Text Message Consent",
  description:
    "How customers opt in to SMS delivery and review request texts at K&M Furniture Gallery checkout.",
  path: "/sms-consent",
  noindex: true,
});

export default function SmsConsentPage() {
  return (
    <section className="zf-section zf-sms-consent">
      <div className="zf-container">
        <div className="zf-sms-consent__intro">
          <p className="zf-eyebrow">SMS Consent</p>
          <h1>Text message consent</h1>
          <p>
            Customers opt in to SMS delivery and review request texts during
            checkout by ticking the optional checkbox. The checkbox is unticked
            by default, and consent is not a condition of purchase.
          </p>
        </div>

        <div className="zf-sms-consent__block">
          <h2>Checkout checkbox</h2>
          <blockquote className="zf-sms-consent__quote">
            {SMS_CONSENT_CHECKBOX_TEXT}
          </blockquote>
          <p>
            The checkbox text links to our{" "}
            <Link href="/terms" prefetch={false}>
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link href="/privacy" prefetch={false}>
              Privacy Policy
            </Link>
            .
          </p>
        </div>

        <div className="zf-sms-consent__block">
          <h2>Order confirmation</h2>
          <p>
            After an order is placed with the box ticked, the confirmation page
            shows:
          </p>
          <blockquote className="zf-sms-consent__quote">
            {SMS_CONSENT_CONFIRMATION_TEXT}
          </blockquote>
        </div>

        <div className="zf-sms-consent__block">
          <h2>Screenshots</h2>
          <p>
            Checkout with the optional box unticked, and the order confirmation
            page after an order placed with the box ticked.
          </p>
          <div className="zf-sms-consent__grid">
            <figure className="zf-sms-consent__figure">
              <figcaption>Checkout, desktop (1280 px), box unticked</figcaption>
              <Image
                src="/sms-consent/checkout-1280.png"
                alt="Checkout contact section with the optional SMS consent checkbox unticked, followed by the Terms and Privacy links."
                width={1280}
                height={1000}
                sizes="(min-width: 1024px) 960px, 100vw"
              />
            </figure>
            <figure className="zf-sms-consent__figure">
              <figcaption>
                Order confirmation, desktop (1280 px), box ticked
              </figcaption>
              <Image
                src="/sms-consent/order-confirmation-1280.png"
                alt="Order confirmation page showing the message that the customer agreed to receive delivery and review request texts."
                width={1280}
                height={900}
                sizes="(min-width: 1024px) 960px, 100vw"
              />
            </figure>
            <div className="zf-sms-consent__mobile-row">
              <figure className="zf-sms-consent__figure zf-sms-consent__figure--mobile">
                <figcaption>
                  Checkout, mobile (390 px), box unticked
                </figcaption>
                <Image
                  src="/sms-consent/checkout-390.png"
                  alt="Mobile checkout contact section with the optional SMS consent checkbox unticked, followed by the Terms and Privacy links."
                  width={390}
                  height={1000}
                  sizes="390px"
                />
              </figure>
              <figure className="zf-sms-consent__figure zf-sms-consent__figure--mobile">
                <figcaption>
                  Order confirmation, mobile (390 px), box ticked
                </figcaption>
                <Image
                  src="/sms-consent/order-confirmation-390.png"
                  alt="Mobile order confirmation page showing the message that the customer agreed to receive delivery and review request texts."
                  width={390}
                  height={900}
                  sizes="390px"
                />
              </figure>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
