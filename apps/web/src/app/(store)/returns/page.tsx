import type { Metadata } from "next";
import { ContentPage } from "@/components/storefront/content-page";
import { ReturnsIllustration } from "@/components/storefront/content-illustrations";
import { RETURNS_POLICY } from "@/content/returnsPolicy";
import { buildPageMetadata } from "@/lib/pageMetadata";

export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: RETURNS_POLICY.title,
  description: RETURNS_POLICY.paragraphs.join(" "),
  path: "/returns",
});

export default function ReturnsPage() {
  return (
    <ContentPage
      title={RETURNS_POLICY.title}
      illustration={<ReturnsIllustration />}
    >
      {RETURNS_POLICY.paragraphs.map((paragraph) => (
        <p key={paragraph}>{paragraph}</p>
      ))}
    </ContentPage>
  );
}
