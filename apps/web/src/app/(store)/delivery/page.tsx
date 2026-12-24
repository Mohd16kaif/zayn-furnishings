import type { Metadata } from "next";
import { Fragment } from "react";
import { ContentPage } from "@/components/storefront/content-page";
import { DeliveryIllustration } from "@/components/storefront/content-illustrations";
import { DELIVERY_POLICY } from "@/content/deliveryPolicy";
import { buildPageMetadata } from "@/lib/pageMetadata";

export const instant = false;

const EMAIL_SPLIT_PATTERN =
  /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;
const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

export const metadata: Metadata = buildPageMetadata({
  title: DELIVERY_POLICY.title,
  description: DELIVERY_POLICY.sections[0].paragraphs[0],
  path: "/delivery",
});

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

export default function DeliveryPage() {
  return (
    <ContentPage
      title={DELIVERY_POLICY.title}
      illustration={<DeliveryIllustration />}
    >
      {DELIVERY_POLICY.sections.map((section, sectionIndex) => (
        <section key={section.heading ?? `delivery-${sectionIndex}`}>
          {section.heading ? <h2>{section.heading}</h2> : null}
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph}>
              <LinkedText text={paragraph} />
            </p>
          ))}
        </section>
      ))}
    </ContentPage>
  );
}
