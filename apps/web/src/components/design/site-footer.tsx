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

  return Promise.all([getCategories(), getSettings(), getContentHome()]);
}

/** Server component: fetches live data once for the client footer. */
export async function SiteFooter() {
  const [categories, settings, content] = await loadFooterData();

  return (
    <Footer
      categories={categories.data}
      settings={settings.data}
      showFaq={faqItemsFromContent(content.data).length > 0}
    />
  );
}
