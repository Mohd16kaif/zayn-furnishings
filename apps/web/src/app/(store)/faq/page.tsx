import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContentPage } from "@/components/storefront/content-page";
import { FaqIllustration } from "@/components/storefront/content-illustrations";
import { FaqAccordion } from "@/components/storefront/faq";
import { BRAND } from "@/config/brand";
import { faqItemsFromContent } from "@/lib/faqContent";
import { buildPageMetadata, fitDescription } from "@/lib/pageMetadata";
import { getContentHome } from "@/lib/publicApi";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const { data: content } = await getContentHome();
  const faqs = faqItemsFromContent(content);

  if (faqs.length === 0) {
    return buildPageMetadata({
      title: "FAQ",
      description: BRAND.defaultDescription,
      path: "/faq",
      noindex: true,
    });
  }

  return buildPageMetadata({
    title: "FAQ",
    description: fitDescription(
      [faqs.map((faq) => `${faq.question} ${faq.answer}`).join(" ")],
      BRAND.defaultDescription,
    ),
    path: "/faq",
  });
}

export default async function FaqPage() {
  const { data: content } = await getContentHome();
  const faqs = faqItemsFromContent(content);

  if (faqs.length === 0) {
    notFound();
  }

  return (
    <ContentPage title="FAQ" illustration={<FaqIllustration />}>
      <div className="zf-faq__list">
        <FaqAccordion faqs={faqs} headingLevel={2} />
      </div>
    </ContentPage>
  );
}
