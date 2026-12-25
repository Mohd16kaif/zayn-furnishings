import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import type {
  PublicCategoryNode,
  PublicContentBlock,
  PublicProductCard,
} from "@zayn/shared";
import {
  getCategories,
  getContentHome,
  getProducts,
  getSettings,
  PUBLIC_CATEGORIES_TAG,
  PUBLIC_CONTENT_TAG,
  PUBLIC_SETTINGS_TAG,
} from "@/lib/publicApi";
import { faqItemsFromContent } from "@/lib/faqContent";
import { MotionProvider } from "@/components/motion/motion-provider";
import { IntroOverlay } from "@/components/design/intro-overlay";
import { BRAND } from "@/config/brand";
import { buildPageMetadata } from "@/lib/pageMetadata";
import { availableHomeImage } from "@/lib/homeImages";
import { Hero, type HeroSlide } from "@/components/storefront/hero";
import { Rooms, type RoomTile } from "@/components/storefront/rooms";
import {
  CategoryTiles,
  type CategoryTile,
} from "@/components/storefront/category-tiles";
import {
  FeaturedCarousel,
} from "@/components/storefront/featured-carousel";
import { MoreWaysToShop } from "@/components/storefront/more-ways-to-shop";
import type { ProductCardData } from "@/components/storefront/product-card";
import { Craft, type CraftStat } from "@/components/storefront/craft";
import { Promo, type PromoCard } from "@/components/storefront/promo";
import { InfoCards, type InfoCard } from "@/components/storefront/info-cards";
import { Faq, type FaqItem } from "@/components/storefront/faq";

export const instant = false;

/**
 * The storefront API fetches run in a cache scope so Cache Components can
 * validate the page without treating runtime fetch internals (which read the
 * current time) as blocking data. The API still filters scheduled content by
 * starts_at/ends_at; the cache lifetime is the existing 60-second refresh.
 */
async function loadHomeData() {
  "use cache";
  cacheLife("minutes");
  cacheTag(PUBLIC_SETTINGS_TAG, PUBLIC_CONTENT_TAG, PUBLIC_CATEGORIES_TAG);

  const [
    settingsResult,
    contentResult,
    categoriesResult,
    featuredResult,
    newestResult,
    saleResult,
    allProducts,
  ] = await Promise.all([
    getSettings(),
    getContentHome(),
    getCategories(),
    getProducts({ featured: true, pageSize: 16 }),
    getProducts({ sort: "newest", hasImage: true, pageSize: 24 }),
    getProducts({ onSale: true, sort: "newest", pageSize: 8 }),
    getProducts({ pageSize: 1 }),
  ]);

  const newestItems = newestResult.ok
    ? newestResult.data.items.filter((product) =>
        Boolean(product.primary_image_url),
      )
    : [];
  const newArrivalItems = newestItems.slice(0, 12);
  const newArrivalIds = new Set(
    newArrivalItems.map((product) => product.id),
  );
  const featuredPool = featuredResult.ok
    ? featuredResult.data.items.filter((product) =>
        Boolean(product.primary_image_url),
      )
    : [];
  const featuredItems: PublicProductCard[] = [];
  const featuredIds = new Set<string>();

  const addFeatured = (product: PublicProductCard) => {
    if (featuredItems.length >= 12 || featuredIds.has(product.id)) {
      return;
    }

    featuredIds.add(product.id);
    featuredItems.push(product);
  };

  for (const product of featuredPool) {
    if (!newArrivalIds.has(product.id)) {
      addFeatured(product);
    }
  }

  for (const product of newestItems) {
    if (featuredItems.length >= 12) {
      break;
    }

    if (!newArrivalIds.has(product.id)) {
      addFeatured(product);
    }
  }

  if (featuredItems.length < 8) {
    for (const product of newestItems) {
      if (featuredItems.length >= 12) {
        break;
      }

      addFeatured(product);
    }
  }

  const categoryProducts = await Promise.all(
    categoriesResult.data.map(async (category) => ({
      category,
      result: await getProducts({
        categorySlug: category.slug,
        hasImage: true,
        pageSize: 1,
      }),
    })),
  );

  const roomSlugs = Array.from(
    new Set(
      blocksOf(
        contentResult.ok ? contentResult.data : {},
        "room_tile",
      )
        .map((block) => slugFromLink(block.link_url))
        .filter((slug): slug is string => Boolean(slug)),
    ),
  );
  const roomFallbackProducts = new Map<string, PublicProductCard>();

  for (const { category, result } of categoryProducts) {
    const product = result.ok
      ? result.data.items.find((item) => Boolean(item.primary_image_url))
      : undefined;

    if (product) {
      roomFallbackProducts.set(category.slug, product);
    }
  }

  const missingRoomSlugs = roomSlugs.filter(
    (slug) => !roomFallbackProducts.has(slug),
  );

  if (missingRoomSlugs.length > 0) {
    const roomResults = await Promise.all(
      missingRoomSlugs.map((slug) =>
        getProducts({
          categorySlug: slug,
          hasImage: true,
          pageSize: 1,
        }),
      ),
    );

    roomResults.forEach((result, index) => {
      if (!result.ok) {
        return;
      }

      const product = result.data.items.find((item) =>
        Boolean(item.primary_image_url),
      );

      if (product) {
        roomFallbackProducts.set(missingRoomSlugs[index], product);
      }
    });
  }

  return {
    settingsResult,
    contentResult,
    categoriesResult,
    featuredResult,
    featuredItems,
    newArrivalItems,
    saleResult,
    categoryProducts,
    roomFallbackProducts,
    allProducts,
  };
}

export async function generateMetadata(): Promise<Metadata> {
  const { data: settings } = await getSettings();

  if (!settings.store_open) {
    return buildPageMetadata({
      title: `${settings.store_name} | Coming soon`,
      absoluteTitle: true,
      description: `${settings.store_name} is preparing to open. Please check back soon.`,
      path: "/",
      noindex: true,
    });
  }

  return buildPageMetadata({
    title: BRAND.name,
    absoluteTitle: true,
    description: `Shop living room, bedroom, dining, office, and outdoor furniture at ${BRAND.name}. Browse available pieces by room and category.`,
    path: "/",
  });
}

const TONES = [1, 2, 3, 4, 5, 6] as const;

function toneFor(index: number): (typeof TONES)[number] {
  return TONES[index % TONES.length];
}

function fitTwoRows<T>(items: T[]): T[] {
  if (items.length < 8 || items.length % 2 === 0) {
    return items;
  }

  return items.slice(0, -1);
}

function toProductCard(
  product: PublicProductCard,
  index: number,
): ProductCardData {
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    category: product.category_name,
    description: product.short_description,
    priceCents: product.price_cents,
    salePriceCents: product.sale_price_cents,
    inStock: product.in_stock,
    imageUrl: product.primary_image_url,
    secondaryImageUrl: product.secondary_image_url,
    focalX: product.primary_image_focal_x,
    focalY: product.primary_image_focal_y,
    tone: toneFor(index),
  };
}

function blocksOf(
  content: Record<string, PublicContentBlock[]>,
  type: string,
): PublicContentBlock[] {
  const blocks = content[type];

  return Array.isArray(blocks) ? blocks : [];
}

function slugFromLink(link: string | null): string | null {
  if (!link) {
    return null;
  }

  const match = /^\/c\/([^/?#]+)/.exec(link);

  return match ? match[1] : null;
}

function categoryCounts(
  tree: PublicCategoryNode[],
): Map<string, number> {
  const counts = new Map<string, number>();

  function walk(nodes: PublicCategoryNode[]) {
    for (const node of nodes) {
      counts.set(node.slug, node.product_count);
      walk(node.children);
    }
  }

  walk(tree);

  return counts;
}

function categoryNodesBySlug(
  tree: PublicCategoryNode[],
): Map<string, PublicCategoryNode> {
  const nodes = new Map<string, PublicCategoryNode>();

  function walk(list: PublicCategoryNode[]) {
    for (const node of list) {
      nodes.set(node.slug, node);
      walk(node.children);
    }
  }

  walk(tree);

  return nodes;
}

function faqJsonLd(faqs: FaqItem[]) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer,
      },
    })),
  }).replace(/</g, "\\u003c");
}

export default async function HomePage() {
  const {
    settingsResult,
    contentResult,
    categoriesResult,
    featuredResult,
    featuredItems,
    newArrivalItems,
    saleResult,
    categoryProducts,
    roomFallbackProducts,
    allProducts,
  } = await loadHomeData();

  const settings = settingsResult.data;
  const content = contentResult.data;
  const categoryTree = categoriesResult.data;

  const counts = categoryCounts(categoryTree);
  const categoryNodes = categoryNodesBySlug(categoryTree);

  const heroSlides: HeroSlide[] = blocksOf(content, "hero")
    .filter((block) => Boolean(block.title && block.image_url))
    .map((block) => ({
      title: block.title as string,
      subtitle: block.subtitle,
      image: block.image_url,
      focalX: block.focal_x,
      focalY: block.focal_y,
    }));

  const roomTiles: RoomTile[] = blocksOf(content, "room_tile")
    .filter((block) => Boolean(block.title))
    .flatMap((block, index): RoomTile[] => {
      const title = block.title as string;
      const slug = slugFromLink(block.link_url);
      const categoryNode = slug ? categoryNodes.get(slug) : undefined;
      const count = slug ? counts.get(slug) : undefined;
      const fallbackProduct = slug
        ? roomFallbackProducts.get(slug)
        : undefined;
      const adminImage = block.image_url || null;
      const image =
        adminImage ??
        fallbackProduct?.primary_image_url ??
        categoryNode?.image_url ??
        null;

      if (!image) {
        return [];
      }

      const useMat = !adminImage;
      const links = (categoryNode?.children ?? [])
        .slice(0, 3)
        .map((child) => ({
          label: child.name,
          href: `/c/${child.slug}`,
        }));

      return [
        {
          name: title,
          href: block.link_url ?? (slug ? `/c/${slug}` : "#rooms"),
          count:
            count === undefined || count === 0
              ? null
              : `${count} ${count === 1 ? "piece" : "pieces"}`,
          tone: toneFor(index),
          image,
          focalX: useMat
            ? (fallbackProduct?.primary_image_focal_x ??
              categoryNode?.focal_x ??
              50)
            : block.focal_x,
          focalY: useMat
            ? (fallbackProduct?.primary_image_focal_y ??
              categoryNode?.focal_y ??
              50)
            : block.focal_y,
          alt:
            useMat && fallbackProduct
              ? `${fallbackProduct.name} product photo`
              : useMat
                ? `${title} category photo`
                : `${title} collection`,
          imageFit: useMat ? "contain" : "cover",
          mat: useMat,
          links,
        },
      ];
    });

  const craftImage = availableHomeImage("/images/home/craft.jpg");

  const promoBlock = blocksOf(content, "promo_card")[0];
  const promoCard: PromoCard | null =
    promoBlock && promoBlock.title
      ? {
          eyebrow: promoBlock.subtitle,
          title: promoBlock.title,
          body: promoBlock.body,
          buttonText: promoBlock.button_text,
          linkUrl: promoBlock.link_url,
          image: promoBlock.image_url,
          focalX: promoBlock.focal_x,
          focalY: promoBlock.focal_y,
        }
      : null;

  const infoCards: InfoCard[] = blocksOf(content, "info_card")
    .filter((block) => Boolean(block.title && block.body))
    .map((block) => ({
      title: block.title as string,
      body: block.body as string,
      linkUrl: block.link_url,
      linkText: block.button_text,
    }));

  const faqs: FaqItem[] = faqItemsFromContent(content);

  const productCards: ProductCardData[] =
    featuredItems.length >= 4
      ? fitTwoRows(featuredItems).map(toProductCard)
      : [];

  const qualifyingCategories = categoryProducts.flatMap(
    ({ category, result }) => {
      if (!result.ok || result.data.total < 3) {
        return [];
      }

      const product = result.data.items[0];

      if (!product?.primary_image_url) {
        return [];
      }

      return [
        {
          name: category.name,
          slug: category.slug,
          image: product.primary_image_url,
          focalX: product.primary_image_focal_x,
          focalY: product.primary_image_focal_y,
          count: result.data.total,
        },
      ];
    },
  );

  qualifyingCategories.sort((left, right) => right.count - left.count);

  const qualifyingCount = Math.min(12, qualifyingCategories.length);
  const tileCount =
    qualifyingCount >= 4 ? Math.floor(qualifyingCount / 4) * 4 : 0;
  const categoryTiles: CategoryTile[] = qualifyingCategories
    .slice(0, tileCount)
    .map((tile, index) => ({
      name: tile.name,
      slug: tile.slug,
      image: tile.image,
      focalX: tile.focalX,
      focalY: tile.focalY,
      tone: toneFor(index),
    }));

  const newArrivalCards: ProductCardData[] =
    newArrivalItems.length >= 4
      ? fitTwoRows(newArrivalItems).map(toProductCard)
      : [];

  const saleItems = saleResult.ok
    ? saleResult.data.items
        .filter(
          (product) =>
            product.sale_price_cents !== null &&
            product.sale_price_cents < product.price_cents,
        )
        .slice(0, 8)
    : [];
  const saleCards: ProductCardData[] =
    saleItems.length >= 4 ? saleItems.map(toProductCard) : [];

  const showMoreWays =
    categoryTiles.length >= 4 ||
    newArrivalCards.length >= 4 ||
    productCards.length >= 4 ||
    saleCards.length >= 4;

  const craftStats: CraftStat[] = [];

  if (allProducts.ok && allProducts.data.total > 0) {
    craftStats.push({
      value: allProducts.data.total,
      label: "curated pieces",
    });
  }

  if (categoryTree.length > 0) {
    craftStats.push({
      value: categoryTree.length,
      label: "collections",
    });
  }

  const organizationJsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Organization",
    name: settings.store_name,
    url: BRAND.siteUrl,
  }).replace(/</g, "\\u003c");
  const websiteJsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: settings.store_name,
    url: BRAND.siteUrl,
  }).replace(/</g, "\\u003c");

  // With every public endpoint down, render only the shell (the header shows
  // a friendly notice); no empty sections, no static marketing filler.
  const apiDown =
    !contentResult.ok && !categoriesResult.ok && !featuredResult.ok;

  if (apiDown) {
    return null;
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: organizationJsonLd }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: websiteJsonLd }}
      />
      {faqs.length > 0 ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: faqJsonLd(faqs) }}
        />
      ) : null}
      <IntroOverlay />

      <MotionProvider>
        <div className="zf-home">
        {heroSlides.length > 0 ? (
          <Hero slides={heroSlides} />
        ) : (
          <section className="zf-hero" aria-labelledby="home-title">
            <div className="zf-container zf-hero__inner">
              <div className="zf-hero__copy">
                <h1 className="zf-hero__title" id="home-title">
                  {settings.store_name}
                </h1>
              </div>
            </div>
          </section>
        )}
        <Rooms tiles={roomTiles} />
        {categoryTiles.length >= 4 ? (
          <CategoryTiles tiles={categoryTiles} />
        ) : null}
        {newArrivalCards.length >= 4 ? (
          <FeaturedCarousel
            products={newArrivalCards}
            heading="New arrivals"
            lede={null}
            eyebrow="Just in"
            sectionId="new-arrivals"
            viewAllHref="/new"
            carouselLabel="New arrivals"
            allowTwoRows
          />
        ) : null}
        {productCards.length >= 4 ? (
          <FeaturedCarousel
            products={productCards}
            heading="Pieces with presence, made for everyday living."
            lede={null}
            allowTwoRows
          />
        ) : null}
        {saleCards.length >= 4 ? (
          <FeaturedCarousel
            products={saleCards}
            heading="Sale"
            lede={null}
            eyebrow="On sale"
            sectionId="sale"
            viewAllHref="/sale"
            carouselLabel="Sale"
          />
        ) : null}
        {showMoreWays ? <MoreWaysToShop /> : null}
        {craftStats.length === 2 && craftImage ? (
          <Craft stats={craftStats} image={craftImage} />
        ) : null}
        {promoCard ? <Promo card={promoCard} /> : null}
        <InfoCards cards={infoCards} />
        <Faq
          faqs={faqs}
          email={settings.email}
          phone={settings.phone}
        />
        </div>
      </MotionProvider>
    </>
  );
}
