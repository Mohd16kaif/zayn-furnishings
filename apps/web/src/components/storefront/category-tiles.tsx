import { Reveal } from "@/components/motion/reveal";
import { ArrowRightIcon } from "@/components/design/icons";
import { SmartImage } from "@/components/design/smart-image";
import type { ProductTone } from "@/components/storefront/product-card";

export type CategoryTile = {
  name: string;
  slug: string;
  image: string;
  focalX?: number;
  focalY?: number;
  tone: ProductTone;
};

const CATEGORY_IMAGE_SIZES =
  "(max-width: 760px) calc(50vw - 26px), (max-width: 1320px) calc(25vw - 24px), 300px";

export function CategoryTiles({ tiles }: { tiles: CategoryTile[] }) {
  if (tiles.length === 0) {
    return null;
  }

  return (
    <section
      className="zf-section"
      id="shop-by-category"
      aria-labelledby="shop-by-category-title"
    >
      <div className="zf-container">
        <Reveal className="zf-section-head" variant="fade">
          <div className="zf-section-head__copy">
            <span className="zf-eyebrow">Shop by category</span>
            <h2 className="zf-heading" id="shop-by-category-title">
              Browse the collection.
            </h2>
          </div>
        </Reveal>

        <Reveal variant="rise">
          <div className="zf-rooms zf-rooms--categories">
            {tiles.map((tile) => (
              <a
                className="zf-room zf-room--category"
                href={`/c/${tile.slug}`}
                key={tile.slug}
              >
                <div className="zf-room__media">
                  <SmartImage
                    src={tile.image}
                    alt={`${tile.name} furniture`}
                    sizes={CATEGORY_IMAGE_SIZES}
                    tone={tile.tone}
                    label={tile.name}
                    focalX={tile.focalX}
                    focalY={tile.focalY}
                    fit="contain"
                  />
                </div>
                <span
                  className="zf-room__shade zf-room__shade--mat"
                  aria-hidden="true"
                />
                <span className="zf-room__content">
                  <span className="zf-room__name">{tile.name}</span>
                  <span className="zf-room__explore">
                    <span>Explore</span>
                    <ArrowRightIcon aria-hidden="true" />
                  </span>
                </span>
              </a>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
