# Read-only design review

Date: 2026-12-02
Scope: storefront and admin review only. No storefront or admin source, CSS, copy or image was changed.
Evidence: `reports/2026-12-02-design-review/` (screenshots and JSON, gitignored).
Re-run: `pnpm review:design` (or `node scripts/design-review.mjs`).

## What already exists (3 lines)

- `docs/DESIGN_PRINCIPLES.md` defines a 10-point checklist and leaves three style defaults open: keep uppercase wide-tracked labels, keep Cormorant Garamond, keep smooth scroll and parallax.
- Playwright is already wired for scripts through `apps/web`; `scripts/audit-site.mjs` and `scripts/check-containment.mjs` provide the browser setup, and `scripts/lib/dev-catalog.mjs` provides the throwaway catalog/session helpers.
- Motion is Lenis (fine-pointer desktop only) plus `motion/react` `Reveal`, `Parallax`, `TextReveal`, `ScrollProgress` and the Craft count-up, all gated by `useReducedMotion`; theme tokens live in `apps/web/src/styles/theme.css`.

## Method and evidence

- A throwaway Postgres database (`zayn_design_review_*` on `127.0.0.1:5433`) was migrated and seeded, then dropped after the run.
- The review script created six throwaway products in a throwaway collection and attached the public home images, signed in a throwaway customer with the development phone-code stub (`123456`), and deleted every row it created in `finally`.
- The store was closed through the admin settings API to capture the Coming soon screen, then reopened.
- Pages and combinations: home, category, product, search, cart, checkout (before payment), account (signed in) and Coming soon; 390 px and 1280 px; light and dark. Order confirmation was not reachable without completing a payment (see Limits).
- Screenshots were captured with `prefers-reduced-motion: reduce` so entry animations were settled and full content was visible. The Next.js development indicator was hidden with a test-only style so it does not appear in the evidence.
- Contrast values are WCAG 2.x ratios. Ratios over photography are against the nearest opaque token colour, not the image pixels, and are marked as approximate.

## Checkpoint 1: token contrast (measured)

| Token pair | Light | Dark |
| --- | ---: | ---: |
| `--ink` on `--bg` (body) | 16.35 | 15.99 |
| `--muted` on `--bg` (secondary body) | 5.19 | 7.48 |
| `--muted` on `--bg-soft` | 4.86 | 7.14 |
| `--brand` on `--bg` (eyebrows, links) | 10.18 | 9.80 |
| `--gold` on `--bg` (gold on white / gold on dark) | **3.14** | 9.14 |
| `--gold` on `--bg-tint` | **2.61** | 8.17 |
| `--gold-soft` on `--bg-tint` | **1.60** | 11.00 |
| `--gold` on `--footer-bg` | 5.88 | 8.93 |
| `--footer-ink` on `--footer-bg` | 15.62 | 15.62 |
| `--footer-muted` on `--footer-bg` | 7.30 | 7.30 |

**Read:** body and muted text pass AA in both themes. Gold as small text on white fails AA (3.14:1, and 2.61:1 on the tint); the same gold on dark passes easily (9.14:1). Gold is safe for icons, rules and gradients, not for normal-size light-theme text.

Measured element samples:

- Lede/secondary copy: 5.19 (light), 7.48 (dark) — pass.
- Product card sale price: 10.18 (uses `--brand`) — pass.
- Product page sale price: **3.14** (uses `--gold`) at 20.8 px / weight 500 on a 390 phone — fails AA normal text; at 1280 it is 26.4 px and just passes the large-text 3:1 threshold.
- "Save $200.00": 10.18 (brand) — pass. "In stock": 9.53 light / 9.36 dark — pass.
- Room count over the room photo: 9 px, 66% white, measured against the photo is not reliable; visually fragile on bright frames.

## Checkpoint 2: per-page findings

Every reference below is a file in `reports/2026-12-02-design-review/`.

### Home (`/`)

- **Hierarchy.** The hero is a clear focal point and the room/featured/FAQ sequence reads well. The Craft block becomes a second focal point only because it is a large empty gradient (`home-390-light-full.png`, `home-1280-light-full.png`). (D3)
- **Spacing rhythm.** Section rhythm is consistent (84 px on phones, 120 px at ≥1024 px). The home hero is the only page that is not affected by the header-offset bug because its negative margin cancels it. (D1 is described under the inner pages.)
- **Type.** Hero 51.2 px phones / 102.4 px desktop; section headings 33.6 / 53.76 px; product names 15 px phones / 19 px desktop. Cormorant is legible at these sizes but product names at 15 px wrap readily. The 7 px "Furnishings" subline and 9 px room count/product meta are the weakest labels (`home-390-light-fold.png`). (D5)
- **Colour and contrast.** Room counts are 9 px at 66% white directly over varied photography. On the 390 light capture the count sits over a light part of the bedroom image and reads poorly (`home-390-light-full.png`). Hero copy is white over a bright marble photograph; the left-to-right overlay fades from 0.72 to 0.22, so the right side of the headline sits over a lighter area (`home-1280-light-fold.png`). (D9)
- **Imagery.** Three visible placeholders at 390: the Craft image (`/images/home/craft.jpg` is absent from the repo, so `availableHomeImage` returns undefined), plus the Outdoor and Decor room tiles whose content has no image in this dataset (`home-390-light-full.png`, `home-1280-light-full.png`). The two large gradient room tiles are especially visible at 1280. Alt text on product cards repeats the product name ("… product photo") rather than describing the photo.
- **Motion.** Reveals/parallax work; on a 390 touch profile the home measured 60 fps, 0 dropped frames and 0 long tasks with motion on and off (see Checkpoint 3c). (D7 covers the reduced-motion hydration warning.)
- **States.** Carousel arrow disabled states exist; FAQ open/closed states are designed. Empty/error states on home were not induced.
- **Mobile.** No horizontal overflow at 390; all interactive targets measured ≥44 px. The room bento is 2 columns at ≤760 px; Dining Room wraps to two lines there too (`home-390-light-full.png`). (D4)
- **Accessibility.** One h1; heading order h1 → h2 → h3 is sound on home. Product/room alt text repeats the visible name.
- **Subtract first.** Craft placeholder, two image-less room tiles and the hover-only "Explore" label all add noise before adding value. (D3, D4)

### Category (`/c/<slug>`)

- **Spacing rhythm.** The largest spacing problem in the review: the sticky header is 73 px high at 390 and 183 px at 1280, and `#main` adds the same height again as `padding-top`; the first section then adds its own 40–72 px. Breadcrumb top is 186 px at 390 and 438 px at 1280 (`category-390-light-fold.png`, `category-1280-light-fold.png`). (D1)
- **Hierarchy.** Title, count, filters and grid are ordered correctly; at 390 the filters button is full width and the grid is 2 columns. The test collection name is long; a real short category name would not wrap as much.
- **Type.** Product-card names are 15 px Cormorant at 390 and wrap; meta labels are 9 px uppercase (`category-390-light-fold.png`). (D5)
- **Colour and contrast.** Sale price uses brand (10.18) and passes; the Sale badge is dark on a gold gradient (8.24). Muted meta and counts pass at 5.19.
- **Imagery.** Product-card photos are the public room images in this run, not product-specific shots; placeholders are not used on the category page.
- **Motion.** Reveals only; no measurable phone cost (category touch profile: 52.7 fps, 3 long tasks / 265 ms with motion on).
- **States.** Filter panel, active filters, sale/sold-out badges and empty-state components exist. An empty category and a filtered-empty state were not captured.
- **Mobile.** No overflow; targets ≥44 px. `FILTERS` occupies a full row.
- **Accessibility.** One h1, then product card h3s with no h2 between them (heading-level skip). (D10)
- **Subtract first.** The header offset is pure lost space; filter chrome is otherwise justified.

### Product (`/p/<slug>`)

- **Spacing rhythm.** Same header-offset dead space: breadcrumb starts 186 px down at 390 and 438 px down at 1280 (`product-390-light-fold.png`, `product-1280-light-fold.png`). (D1)
- **Hierarchy.** Gallery and buy column are clear at 1280; on 390 the gallery, title, price, stock, quantity and Add to cart stack in a sensible order. The related-products section is separated cleanly.
- **Type.** Product title 33.6 px at 390 / 53.76 px at 1280; the long test name wraps to 2–3 lines. "Specifications" and "Delivery" render as 10 px Cormorant weight 500 although the CSS intends 10 px Jost weight 600; the base `.zf h2`/`.zf h3` selector wins on specificity (`product-390-light-full.png`). (D6)
- **Colour and contrast.** The sale price is gold on white: 3.14:1 at 20.8 px / weight 500 on the 390 capture, below AA normal text (`product-390-light-fold.png`). It passes the large-text threshold at 1280. In dark it is 9.14:1 (`product-390-dark-fold.png`). (D2)
- **Imagery.** One large gallery image and a related-product image; both loaded, no broken images. Alt text is the product name.
- **Motion.** Reveals/parallax only; no phone motion cost attributable to the page.
- **States.** In-stock badge, quantity select, Add to cart, ZIP delivery check and a closed "Delivery and returns" accordion are present. Sold-out and payment states were not induced.
- **Mobile.** No overflow; targets ≥44 px. The quantity control is a native select, which is visually inconsistent with the custom controls around it.
- **Accessibility.** h1 → h2 → h3 order is correct. Breadcrumb wraps with long names but keeps its links at 44 px.
- **Subtract first.** No major removal beyond the duplicate "Checkout" pattern that appears on checkout.

### Search (`/search?q=…`)

- **Spacing rhythm.** Same header offset (`search-390-light-fold.png`); ~113 px of blank above the breadcrumb at 390. (D1)
- **Hierarchy.** Title, filters and grid read correctly. The test query "Review" returns 6 products.
- **Type.** Same card/meta sizes as category; long names wrap in the 2-column grid.
- **Colour and contrast.** Same as category; sale price brand passes.
- **Imagery.** Product images load; no placeholders.
- **Motion.** Reveals only.
- **States.** No-results state exists in code but was not captured.
- **Mobile.** No overflow; targets ≥44 px.
- **Accessibility.** One h1, then product h3s without an h2 (heading skip). (D10)
- **Subtract first.** The header offset is wasted space.

### Cart (`/cart`)

- **Spacing rhythm.** Same header offset (`cart-390-light-full.png`, `cart-1280-light-fold.png`); breadcrumb starts 178 px down at 390. (D1)
- **Hierarchy.** Item list and summary are clear; the primary CTA is the strongest element. Quantity stepper, Remove and Continue shopping recede correctly.
- **Type.** Muted "Secure checkout" and "Continue shopping" are small but legible; the "each" label is 9 px uppercase.
- **Colour and contrast.** Gold CTA uses dark text on the gradient and is legible; the ZIP "CHECK" button is small but ≥44 px and high contrast.
- **Imagery.** One thumbnail; loaded.
- **Motion.** Reveals only.
- **States.** Quantity and Remove controls; ZIP validation copy is present. Empty-cart state was not captured.
- **Mobile.** Stacks correctly; no overflow; targets ≥44 px.
- **Accessibility.** One h1; landmarks are present.
- **Subtract first.** Nothing obvious beyond the header offset.

### Checkout (`/checkout`, before payment)

- **Spacing rhythm.** Same header offset (`checkout-390-light-full.png`, `checkout-1280-light-fold.png`). At 1280 the breadcrumb starts 438 px down. (D1)
- **Hierarchy.** Order summary, Contact, Delivery address, Continue to payment and Payment are numbered and ordered well. The label "Checkout" appears in the breadcrumb, as an eyebrow and as the h1, which is redundant (`checkout-390-light-full.png`). (D11)
- **Type.** Form labels are 11 px uppercase with strong contrast; the SMS-consent paragraph is dense 12 px copy with inline links (`checkout-390-light-full.png`). (D12)
- **Colour and contrast.** Body and labelled fields pass; muted helper text is 5.19 at 390. The gold "Continue to payment" CTA uses dark text and passes.
- **Imagery.** No imagery; not needed.
- **Motion.** Reveals only.
- **States.** Field focus styles exist (gold outline, 3.14:1 non-text, meets the 3:1 indicator threshold). Disabled/error states were not induced.
- **Mobile.** The form is single-column, the summary card stacks above it, and all measured targets are ≥44 px. No overflow.
- **Accessibility.** One h1; form fields are labelled; the signed-in phone is masked.
- **Subtract first.** Remove the duplicate "Checkout" eyebrow (D11) and simplify the consent block (D12).

### Account (`/account`, signed in)

- **Spacing rhythm.** Same header offset (`account-390-light-fold.png`, `account-1280-light-fold.png`); ~113 px blank at 390 and ~255 px at 1280. (D1)
- **Hierarchy.** "Hello, there", Sign out, the details card and Orders are clear. The empty-orders state ("No orders yet" + Browse the collection) is designed, not browser default.
- **Type.** Greeting and Orders use Cormorant; detail labels and values are clear. Phone masking (`+1******0123`) is legible.
- **Colour and contrast.** All measured text passes; the details card uses `--bg-soft`.
- **Imagery.** No imagery; not needed.
- **Motion.** Reveals only.
- **States.** Signed-in and empty-order states captured. Error/loading states were not induced.
- **Mobile.** Details stack; no overflow; targets ≥44 px.
- **Accessibility.** One h1; Sign out is a labelled button; the empty state has a heading and CTA.
- **Subtract first.** Nothing beyond the header offset.

### Coming soon (store closed)

- **Hierarchy.** Clear single message and contact block (`coming-soon-390-light-fold.png`, `coming-soon-1280-light-fold.png`).
- **Type.** Uses Tailwind's system sans and stone palette, not Cormorant/Jost or theme tokens. "ZAYN FURNISHINGS" is 400-weight sans with wide tracking.
- **Colour and contrast.** Light-only; dark and light captures are byte-identical (`coming-soon-390-dark-fold.png` vs `coming-soon-390-light-fold.png`). The storefront claims light and dark are both first-class, so this screen breaks that promise.
- **Imagery.** None.
- **Motion.** None.
- **States.** This is itself the closed-store state.
- **Mobile.** Centred, no overflow, one h1.
- **Accessibility.** One h1; email/phone links if present.
- **Subtract first.** Nothing to remove; the issue is brand inconsistency. (D8)

## Checkpoint 3: the three open style decisions, with evidence

### (a) Uppercase, wide-tracked labels — keep the system, soften the micro-labels

Where used (measured at 390, light):

| Usage group | Example | Size | Tracking | Contrast | Recommendation |
| --- | --- | ---: | ---: | ---: | --- |
| Brand subline | "Furnishings" | 7 px | 3.92 px | 5.19 | Keep as logo art, or raise to 8–9 px; do not widen further |
| Eyebrows | "Shop by room", "Featured pieces" | 11 px | 2.64 px | 9.53 | Keep |
| Buttons/CTAs | "Add to cart", "Proceed to checkout" | 11–16 px | ~1.98–2.88 px | ≥15.3 | Keep |
| Navigation | "Living Room", "Dining Room" | 11–13 px | 0.06em | 15.99 | Keep |
| Footer headings | "Shop", "Company", "Care" | 10 px | 2.2 px | 15.62 | Keep |
| Breadcrumb | "Home / Living Room" | 10 px | 1.4 px | 5.19 | Keep |
| Form labels | "Email", "Full name" | 11 px | 1.32 px | 16.35 | Keep |
| Product meta | "Living Room" on a card | 9 px | 1.44 px | 5.19 | Soften (raise to 10 px, cap tracking) |
| Room count | "2 pieces" over a photo | 9 px | 2.16 px | photo-dependent | Soften (raise to 10 px, more opaque) |
| Sale badge | "Sale" | 9 px | 1.62 px | 8.24 | Soften to 10 px |
| "Explore" overlay | "Explore" | 9 px | ~2 px | photo-dependent | Remove from layout flow (see D4) |

**Verdict:** keep the uppercase language for eyebrows, buttons, navigation and footer headings — it is legible and part of the brand. Soften the 7–9 px micro-labels by raising them to at least 10 px and capping tracking at roughly `0.14em`; the wide tracking is what makes the smallest ones hard to read. Do not remove uppercase generally.

### (b) Cormorant Garamond — keep; adjust two specific sizes

Evidence:

- Loaded/used weights: 400 and 500 load and render; 600 is configured but no 600 Cormorant text appears on the reviewed pages, so it is not loaded by the browser (`document.fonts.check` returned false for 600 at the time of measurement). This is not a defect.
- No Cormorant text overflowed or clipped. Product names at 15 px (390) / 19 px (1280) wrap to two lines with long names; FAQ questions at 16 px wrap because of length, not clipping; headings at 33.6–102.4 px are clean.
- Numerals are not a Cormorant problem: prices use Jost with `font-variant-numeric: tabular-nums` (measured 15 px / 20.8 px, weights 400–500). Cormorant numerals only appear at large sizes (stat values 32–41 px), where they render cleanly.
- The real type defect is the 10 px "Specifications"/"Delivery" labels: the CSS sets them to Jost 10 px / 600, but `.zf h2`/`.zf h3` wins on specificity and renders Cormorant 10 px / 500 — too small and thin (`product-390-light-full.png`). This is a cascade fix, not a font change. (D6)

**Verdict:** keep Cormorant Garamond. Fix the two 10 px labels so they use the intended sans at a legible size; consider raising the 15 px product-card name to 16 px only if a real catalogue shows awkward wraps. Do not replace the font.

### (c) Smooth scroll and parallax — keep; real phones do not run Lenis

Environment: Playwright Chromium, 390 × 844, CDP `Emulation.setCPUThrottlingRate` = 4, scripted wheel scroll to the bottom, frame deltas from `requestAnimationFrame`, long tasks from `PerformanceObserver`. "Phone" = `isMobile`/`hasTouch`; "narrow desktop" = fine pointer at 390 so Lenis activates. Motion off = `prefers-reduced-motion: reduce` (disables Lenis, parallax, reveals and the count-up).

| Page / profile | Motion | Avg fps | p95 frame | Max | Dropped >33.4 ms | Long tasks / total | TBT | Lenis active |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Home, phone | on | 60.0 | 16.7 ms | 16.8 | 0 | 0 / 0 ms | 0 | no |
| Home, phone | off | 60.0 | 16.8 ms | 16.8 | 0 | 0 / 0 ms | 0 | no |
| Home, narrow desktop | on | 54.1 | 16.8 ms | 116.7 | 10 | 5 / 384 ms | 134 | yes |
| Home, narrow desktop | off | 46.9 | 33.4 ms | 200 | 12 | 3 / 299 ms | 149 | no |
| Category, phone | on | 52.7 | 16.8 ms | 150 | 7 | 3 / 265 ms | 115 | no |
| Category, phone | off | 53.5 | 16.8 ms | 166.8 | 4 | 2 / 179 ms | 79 | no |
| Category, narrow desktop | on | 55.8 | 16.8 ms | 150 | 9 | 4 / 303 ms | 103 | yes |
| Category, narrow desktop | off | 53.4 | 16.8 ms | 166.7 | 7 | 2 / 184 ms | 84 | no |

**Read:** On a real touch phone Lenis is intentionally off (`smooth-scroll.tsx` returns early for reduced motion, coarse pointers and touch), so the phone comparison is parallax/reveals only. Home on the phone is a clean 60 fps with no long tasks in both modes; category is ~53 fps and within noise between on and off. Where Lenis does run (fine-pointer 390), it is not slower than off in this test and it keeps p95 at 16.8 ms on the home page, while the off run has more layout work because reveals are not deferred. Long tasks on the category page are small and not clearly attributable to motion.

**Verdict:** keep both. Real-device behaviour is unverified. Fix the reduced-motion hydration warning separately (D7) because it affects the users most likely to ask for less motion.

## Checkpoint 4: known polish items

### Dining Room wraps in its room tile (390 and 1280)

Measured against the live DOM (`home-1280-light-fold.png`, `home-390-light-full.png`):

- 1280: tile 284 px; content 232 px; name wrapper 146 px; the hidden "Explore" affordance occupies 74 px plus a 12 px gap; Cormorant 29.44 px; natural "Dining Room" width 157 px > 146 px, so it wraps to two lines (name box 67 px vs 35 px line height).
- 390: tile 167 px; content 131 px; name wrapper 103 px; "Explore" 16 px plus 12 px gap; font 20.8 px; natural width 111 px > 103 px, so it wraps (51 px vs 25 px).

**Smallest fix:** take `.zf-room__explore` out of the flex flow (`position: absolute; right: 26px; bottom: 24px;`) so the name can use the full content width (232 px at 1280, 131 px at 390). The natural widths then fit on one line. This is subtract-first: it removes space reserved by a hover-only affordance instead of shrinking the brand type. Optionally hide Explore below 640 px. Do not implement here.

### Price-change skipped rows show a negative "new price"

- Component: `apps/web/src/app/admin/(protected)/products/price-change-panel.tsx`, the "New price" cell (around lines 912–921) always renders `formatCents(row.new_price_cents)`.
- Data: `packages/shared/src/bulkPriceChange.ts` intentionally computes the candidate price for blocked rows; when a decrease would take a price below the $1.00 floor it returns a negative candidate. `apps/api/src/lib/priceChanges.ts` serialises it unchanged.
- Reproduction against the throwaway database: a $1.00 product with a $5.00 amount decrease returned `new_price_cents: -400`, `status: "blocked"`, reason "The new regular price would be below $1.00." The panel therefore shows "-$4.00".

**Smallest fix:** in the New price cell (and its sale-price line), render "—" whenever `row.status !== "ok"`, mirroring what the Difference cell already does (around lines 922–934). This is subtract-first and removes a misleading number. Do not implement here.

## Checkpoint 5: ranked fixes

Ranked by impact on a first-time buyer on a phone. Effort: S/M/L. Risk: low/med/high. "Subtract" means the fix removes something.

| ID | Page / area | Problem | Evidence | Proposed smallest fix | Effort | Risk | Subtract |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | All inner pages (category, product, search, cart, checkout, account) | Sticky header height is added again as `#main` padding: 73 px dead space at 390, 183 px at 1280, pushing breadcrumb to 186/438 px | `category-390-light-fold.png`, `category-1280-light-fold.png`, `product-1280-light-fold.png` | Remove `#main` `padding-top` and the home hero's compensating negative margin (two rules in `theme.css`); home stays visually identical | S | low | yes |
| D2 | Product (also search suggestions, drawer sale row) | Gold sale price on white is 3.14:1 at 20.8 px/500, below AA normal text | `product-390-light-fold.png`; `product-390-dark-fold.png` passes | Use `--brand` (10.18:1) or a darker gold for gold text on light surfaces; keep gold in dark | S | low | no |
| D3 | Home | Craft ships a permanent placeholder because `public/images/home/craft.jpg` is missing; image-less room tiles (Outdoor, Decor here) also render gradient placeholders | `home-390-light-full.png`, `home-1280-light-full.png` | Render Craft only when the image resolves; skip room tiles with no image (or require an image) | S | low | yes |
| D4 | Home room tiles | "Dining Room" wraps to two lines at 1280 and 390 because the hidden Explore label reserves 74 px + gap | `home-1280-light-fold.png`, `home-390-light-full.png` | Position `.zf-room__explore` absolutely so the name gets the full content width; optionally hide it under 640 px | S | low | yes |
| D5 | Global micro-labels | 7–9 px uppercase labels with 1.4–3.9 px tracking (wordmark subline, room count, product meta, sale badge) are fragile | `home-390-light-fold.png`, `category-390-light-fold.png` | Raise to at least 10 px and cap tracking at ~0.14em; keep the wordmark as logo art | S/M | low | no |
| D6 | Product details | "Specifications" and "Delivery" render as 10 px Cormorant/500 because `.zf h2/h3` beats the intended Jost/600 rule | `product-390-light-full.png` | Raise the specificity of `.zf-specs__title`/`.zf-delivery__title` (or scope the base heading rule) | S | low | no |
| D7 | Global (reduced motion) | Reveal/Parallax branch on `useReducedMotion`, so SSR and client differ when reduce-motion is on; React logs a hydration mismatch | `home-390-light-full.png` + console evidence (no error without reduce-motion) | Move reduced-motion handling to CSS `@media (prefers-reduced-motion)` or gate the client branch after mount | M | med | no |
| D8 | Coming soon | Tailwind stone/sans screen, light-only; dark and light captures are identical | `coming-soon-390-light-fold.png`, `coming-soon-390-dark-fold.png` | Render inside the `.zf` theme tokens/fonts and support dark | M | low | no |
| D9 | Home hero | White headline/subtitle sit over bright parts of the photograph; the overlay fades to 0.22 by 58% | `home-1280-light-fold.png`, `home-390-light-fold.png` | Strengthen the overlay or add a restrained text shadow | S | low | no |
| D10 | Category, search | Heading order skips h1 → h3 (product card names) with no h2 between | `category-390-light-fold.png`, `search-390-light-fold.png` | Use h2 for listing card titles, or add a visually quiet h2 section label | S | low | no |
| D11 | Checkout | "Checkout" appears in the breadcrumb, eyebrow and h1 | `checkout-390-light-full.png` | Remove the eyebrow (or the breadcrumb segment) | S | low | yes |
| D12 | Checkout | SMS-consent paragraph is dense 12 px copy with inline legal links | `checkout-390-light-full.png` | Raise to 13 px/1.6 and split into two short lines without changing the text | S | low | no |

### Batches (each batch can be one small prompt)

- **Batch A — phone first impression (5):** D1, D3, D2, D4, D5.
- **Batch B — type, motion and accessibility (5):** D6, D7, D8, D9, D10.
- **Batch C — checkout polish (2):** D11, D12.

## Limits of this review

- Order confirmation was not reachable without completing a payment. Creating one would exercise payment logic, which this task forbids changing; the account empty state and checkout-before-payment are the nearest evidence.
- Empty-category, no-search-results, loading, error, sold-out, discount-error and payment-failure states were not induced.
- The admin UI was not captured as screenshots; the negative-price finding was reproduced through the admin preview API and located in the component.
- Contrast over photography is approximate (nearest token colour, not image pixels); the hero and room-count judgements are visual risks, not pixel-measured passes/fails.
- The throwaway catalogue used public room photos as product images and a long "Review …" naming pattern to stress wrapping; real catalogue copy and photography will differ.
- Motion was measured only in headless Chromium with 4× CPU throttling and scripted wheel scrolling. Real iOS/Android behaviour is unverified.
- The Next.js development indicator was hidden for screenshots; the reduced-motion hydration warning it exposed was verified separately in the console.
- No real-device screen reader, zoom, or 360/430 px pass was performed; the existing `check-containment` matrix covers 320–1280 for containment, not this visual review.
