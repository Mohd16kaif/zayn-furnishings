import Link from "next/link";
import { SmartImage } from "@/components/design/smart-image";
import { formatCents } from "@/lib/money";

export type ProductTone = 1 | 2 | 3 | 4 | 5 | 6;

export type ProductCardData = {
  id: string;
  name: string;
  /** When present, the whole card links to /p/<slug>. */
  slug?: string | null;
  category?: string | null;
  description?: string | null;
  priceCents?: number;
  salePriceCents?: number | null;
  /** Pre-formatted price overrides. */
  priceLabel?: string;
  salePriceLabel?: string;
  inStock?: boolean;
  imageUrl?: string | null;
  focalX?: number;
  focalY?: number;
  tone?: ProductTone;
};

export function ProductCard({
  product,
  headingLevel = 3,
}: {
  product: ProductCardData;
  headingLevel?: 2 | 3;
}) {
  const {
    name,
    slug,
    category,
    description,
    priceCents = 0,
    salePriceCents,
    priceLabel,
    salePriceLabel,
    inStock = true,
    imageUrl,
    focalX,
    focalY,
    tone = 1,
  } = product;

  const onSale =
    salePriceLabel !== undefined ||
    (salePriceCents !== null && salePriceCents !== undefined);
  const effectivePrice = priceLabel ?? formatCents(priceCents);
  const effectiveSale = salePriceLabel ?? formatCents(salePriceCents);

  const contents = (
    <>
      <div className="zf-product__media">
        <SmartImage
          src={imageUrl ?? undefined}
          alt={`${name} product photo`}
          sizes="(max-width: 560px) 82vw, (max-width: 1099px) 45vw, (max-width: 1535px) 31vw, 24vw"
          tone={tone}
          label="Product"
          focalX={focalX}
          focalY={focalY}
          fit="contain"
        />
        {inStock === false ? (
          <span className="zf-product__badge">Sold out</span>
        ) : onSale ? (
          <span className="zf-product__badge">Sale</span>
        ) : null}
      </div>
      <div className="zf-product__body">
        {category ? <span className="zf-product__meta">{category}</span> : null}
        {headingLevel === 2 ? (
          <h2 className="zf-product__name">{name}</h2>
        ) : (
          <h3 className="zf-product__name">{name}</h3>
        )}
        {description ? (
          <p className="zf-product__description">{description}</p>
        ) : null}
        <div
          className={`zf-product__price${
            onSale ? " zf-product__price--sale" : ""
          }`}
        >
          {onSale ? (
            <>
              <s>{effectivePrice}</s>
              <strong>{effectiveSale}</strong>
            </>
          ) : (
            <strong>{effectivePrice}</strong>
          )}
        </div>
      </div>
    </>
  );

  if (slug) {
    return (
      <Link className="zf-product" href={`/p/${slug}`}>
        {contents}
      </Link>
    );
  }

  return <article className="zf-product">{contents}</article>;
}
