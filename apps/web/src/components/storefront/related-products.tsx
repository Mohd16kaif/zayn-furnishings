import type { PublicProductCard } from "@zayn/shared";
import { ArrowRightIcon } from "@/components/design/icons";
import {
  ProductCard,
  type ProductTone,
} from "@/components/storefront/product-card";

const TONES: ReadonlyArray<ProductTone> = [1, 2, 3, 4, 5, 6];

function toCardProduct(product: PublicProductCard, index: number) {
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
    tone: TONES[index % TONES.length],
  };
}

export function RelatedProducts({
  products,
}: {
  products: PublicProductCard[];
}) {
  if (products.length < 4) {
    return null;
  }

  const showGrid = products.length >= 8;

  return (
    <section className="zf-related" aria-labelledby="related-title">
      <div className="zf-container">
        <div className="zf-section-head zf-related__head">
          <div className="zf-section-head__copy">
            <span className="zf-eyebrow">You may also like</span>
            <h2 className="zf-heading" id="related-title">
              Pieces that live well together.
            </h2>
          </div>
        </div>

        {showGrid ? (
          <div className="zf-product-grid zf-related__grid">
            {products.map((product, index) => (
              <ProductCard
                key={product.id}
                product={toCardProduct(product, index)}
              />
            ))}
          </div>
        ) : (
          <>
            <div
              className="zf-carousel"
              role="region"
              aria-label="Related products"
              tabIndex={0}
            >
              {products.map((product, index) => (
                <ProductCard
                  key={product.id}
                  layout="carousel"
                  product={toCardProduct(product, index)}
                />
              ))}
            </div>
            <p className="zf-carousel-hint">
              Swipe for more
              <ArrowRightIcon aria-hidden="true" />
            </p>
          </>
        )}
      </div>
    </section>
  );
}
