import type { Metadata } from "next";
import { ContentPage } from "@/components/storefront/content-page";
import { DeliveryIllustration } from "@/components/storefront/content-illustrations";
import { DELIVERY_POLICY } from "@/content/deliveryPolicy";
import { buildPageMetadata } from "@/lib/pageMetadata";

export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: DELIVERY_POLICY.title,
  description: DELIVERY_POLICY.sections[0].paragraphs[0],
  path: "/delivery",
});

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
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      ))}
    </ContentPage>
  );
}
