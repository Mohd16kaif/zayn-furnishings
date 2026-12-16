import { Reveal } from "@/components/motion/reveal";
import { ArrowRightIcon } from "@/components/design/icons";
import { MORE_WAYS_TO_SHOP } from "@/content/moreWaysToShop";

export function MoreWaysToShop() {
  return (
    <section
      className="zf-section zf-more-ways"
      id="ways-to-shop"
      aria-labelledby="ways-to-shop-title"
    >
      <div className="zf-container">
        <Reveal className="zf-section-head" variant="fade">
          <div className="zf-section-head__copy">
            <span className="zf-eyebrow">{MORE_WAYS_TO_SHOP.eyebrow}</span>
            <h2 className="zf-heading" id="ways-to-shop-title">
              {MORE_WAYS_TO_SHOP.heading}
            </h2>
          </div>
        </Reveal>

        <div className="zf-info-grid">
          <Reveal className="zf-info-card zf-info-card--compact" variant="rise">
            <h3 className="zf-info-card__title">
              {MORE_WAYS_TO_SHOP.delivery.title}
            </h3>
            <p className="zf-info-card__body">
              {MORE_WAYS_TO_SHOP.delivery.body}
            </p>
          </Reveal>

          <Reveal
            className="zf-info-card zf-info-card--compact"
            variant="rise"
            delay={0.06}
          >
            <h3 className="zf-info-card__title">
              {MORE_WAYS_TO_SHOP.leadTime.title}
            </h3>
            <p className="zf-info-card__body">
              {MORE_WAYS_TO_SHOP.leadTime.body}
            </p>
          </Reveal>

          <Reveal
            className="zf-info-card zf-info-card--compact"
            variant="rise"
            delay={0.12}
          >
            <h3 className="zf-info-card__title">
              {MORE_WAYS_TO_SHOP.policies.title}
            </h3>
            <div className="zf-more-ways__links">
              {MORE_WAYS_TO_SHOP.policies.links.map((link) => (
                <a
                  className="zf-info-card__link zf-more-ways__link"
                  href={link.href}
                  key={link.href}
                >
                  {link.label}
                  <ArrowRightIcon aria-hidden="true" />
                </a>
              ))}
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
