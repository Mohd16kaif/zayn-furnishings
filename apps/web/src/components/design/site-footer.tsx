import { cacheLife, cacheTag } from "next/cache";
import {
  getCategories,
  getContentHome,
  getSettings,
  PUBLIC_CATEGORIES_TAG,
  PUBLIC_CONTENT_TAG,
  PUBLIC_SETTINGS_TAG,
} from "@/lib/publicApi";
import { faqItemsFromContent } from "@/lib/faqContent";
import { Footer } from "./footer";

async function loadFooterData() {
  "use cache";
  cacheLife("minutes");
  cacheTag(
    PUBLIC_CATEGORIES_TAG,
    PUBLIC_SETTINGS_TAG,
    PUBLIC_CONTENT_TAG,
  );

  const [categories, settings, content] = await Promise.all([
    getCategories(),
    getSettings(),
    getContentHome(),
  ]);

  return {
    categories,
    settings,
    content,
    year: new Date().getFullYear(),
  };
}

/** Server component: fetches live data once for the footer. */
export async function SiteFooter() {
  const { categories, settings, content, year } = await loadFooterData();

  return (
    <Footer
      categories={categories.data}
      settings={settings.data}
      showFaq={faqItemsFromContent(content.data).length > 0}
      year={year}
    />
  );
}
