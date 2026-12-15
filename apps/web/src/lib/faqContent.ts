import type { PublicHomeContent } from "@zayn/shared";

export type FaqItem = {
  question: string;
  answer: string;
};

export function faqItemsFromContent(
  content: PublicHomeContent | null | undefined,
): FaqItem[] {
  const blocks = content?.faq;

  if (!Array.isArray(blocks)) {
    return [];
  }

  return blocks
    .filter((block) => Boolean(block.title && block.body))
    .map((block) => ({
      question: block.title as string,
      answer: block.body as string,
    }));
}
