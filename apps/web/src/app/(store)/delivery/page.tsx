import type { Metadata } from "next";
import { Fragment } from "react";
import { DEFAULT_DELIVERY_FEE_CENTS } from "@zayn/shared";
import { ContentPage } from "@/components/storefront/content-page";
import { DeliveryIllustration } from "@/components/storefront/content-illustrations";
import {
  DELIVERY_POLICY,
  renderDeliveryPolicyText,
} from "@/content/deliveryPolicy";
import { formatDeliveryFee } from "@/lib/deliveryClient";
import { buildPageMetadata } from "@/lib/pageMetadata";
import { getSettings } from "@/lib/publicApi";

export const instant = false;

const EMAIL_SPLIT_PATTERN =
  /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;
const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

export async function generateMetadata(): Promise<Metadata> {
  const { data: settings } = await getSettings();
  const deliveryFee = formatDeliveryFee(
    settings.delivery_fee_cents ?? DEFAULT_DELIVERY_FEE_CENTS,
  );

  return buildPageMetadata({
    title: DELIVERY_POLICY.title,
    description: renderDeliveryPolicyText(
      DELIVERY_POLICY.sections[0].paragraphs[0],
      deliveryFee,
    ),
    path: "/delivery",
  });
}

function LinkedText({ text }: { text: string }) {
  return (
    <>
      {text.split(EMAIL_SPLIT_PATTERN).map((part, index) =>
        EMAIL_PATTERN.test(part) ? (
          <a key={index} href={`mailto:${part}`}>
            {part}
          </a>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

export default async function DeliveryPage() {
  const { data: settings } = await getSettings();
  const deliveryFee = formatDeliveryFee(
    settings.delivery_fee_cents ?? DEFAULT_DELIVERY_FEE_CENTS,
  );

  return (
    <ContentPage
      title={DELIVERY_POLICY.title}
      illustration={<DeliveryIllustration />}
    >
      {DELIVERY_POLICY.sections.map((section, sectionIndex) => (
        <section key={section.heading ?? `delivery-${sectionIndex}`}>
          {section.heading ? <h2>{section.heading}</h2> : null}
          {section.paragraphs.map((paragraph) => {
            const text = renderDeliveryPolicyText(
              paragraph,
              deliveryFee,
            );

            return (
              <p key={paragraph}>
                <LinkedText text={text} />
              </p>
            );
          })}
        </section>
      ))}
    </ContentPage>
  );
}
