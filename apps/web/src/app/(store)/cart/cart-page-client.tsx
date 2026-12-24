"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import {
  deliveryRestrictionForZip,
  formatProductDisplayName,
  MAX_ORDER_QTY,
  type PublicCategoryNode,
} from "@zayn/shared";
import {
  useCart,
  type CartItem,
} from "@/components/design/cart-provider";
import { SmartImage } from "@/components/design/smart-image";
import { CategorySuggestions } from "@/components/storefront/category-suggestions";
import { EmptyState } from "@/components/storefront/empty-state";
import {
  StorefrontToast,
  useStorefrontToast,
} from "@/components/storefront/storefront-toast";
import {
  DEFAULT_FOCAL_X,
  DEFAULT_FOCAL_Y,
} from "@/lib/imageFocus";
import { UNDO_TOAST_DURATION_MS } from "@/lib/toastTiming";
import type {
  CartValidatedItem,
  CartValidation,
} from "@/lib/publicApi";
import {
  formatDeliveryFee,
  getZipServerSnapshot,
  getZipSnapshot,
  requestDelivery,
  subscribeZipCookie,
} from "@/lib/deliveryClient";
import { formatCents } from "@/lib/money";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const MAX_QUANTITY = MAX_ORDER_QTY;

type CartPageClientProps = {
  categories: PublicCategoryNode[];
  leadTimeText: string;
};

type CartRow = {
  item: CartItem;
  displayName: string;
  slug: string;
  imageUrl: string | null;
  focalX: number;
  focalY: number;
  unitPriceCents: number;
  originalPriceCents: number | null;
  onSale: boolean;
  unavailable: boolean;
  soldOut: boolean;
  included: boolean;
  maxQty: number;
  lineTotalCents: number;
};

function quantityLabel(quantity: number): string {
  return `${quantity} ${quantity === 1 ? "piece" : "pieces"}`;
}

export function CartPageClient({
  categories,
  leadTimeText,
}: CartPageClientProps) {
  const { items, setQuantity, remove, restore } = useCart();
  const { toast, showToast, dismissToast } = useStorefrontToast();
  const [validation, setValidation] = useState<CartValidation | null>(null);
  const [validatedBody, setValidatedBody] = useState("");
  const [validationError, setValidationError] = useState(false);
  const [adjustmentNotice, setAdjustmentNotice] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const savedZip = useSyncExternalStore(
    subscribeZipCookie,
    getZipSnapshot,
    getZipServerSnapshot,
  );
  const [zip, setZip] = useState<string | null>(null);
  const [deliveryError, setDeliveryError] = useState("");
  const [zipValue, setZipValue] = useState("");
  const [zipBusy, setZipBusy] = useState(false);
  const [zipEditing, setZipEditing] = useState(false);
  const inFlight = useInFlightGuard();

  const activeZipForRequest = zip ?? savedZip;

  const requestBody = useMemo(
    () =>
      items.length === 0
        ? ""
        : JSON.stringify({
            items: items.map((item) => ({
              product_id: item.productId,
              quantity: item.quantity,
            })),
            ...(activeZipForRequest
              ? { zip: activeZipForRequest }
              : {}),
          }),
    [items, activeZipForRequest],
  );

  useEffect(() => {
    if (!requestBody) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/cart-validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: requestBody,
          signal: controller.signal,
        });
        const data: unknown = await response.json().catch(() => null);

        if (
          !response.ok ||
          typeof data !== "object" ||
          data === null
        ) {
          throw new Error("Cart validation failed");
        }

        const parsed = data as CartValidation;
        const adjusted = parsed.items.filter(
          (item) => item.qty_adjusted && item.clamped_qty > 0,
        );

        setValidation(parsed);
        setValidatedBody(requestBody);
        setValidationError(false);

        if (adjusted.length > 0) {
          setAdjustmentNotice(true);

          for (const entry of adjusted) {
            setQuantity(entry.id, entry.clamped_qty);
          }
        }
      } catch {
        if (controller.signal.aborted) {
          return;
        }

        setValidationError(true);
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [requestBody, setQuantity]);

  const current = Boolean(
    validation && !validationError && validatedBody === requestBody,
  );
  const pending = Boolean(requestBody) && !validationError && !current;

  const rows = useMemo<CartRow[]>(() => {
    const serverById = new Map(
      (validation?.items ?? []).map((item) => [item.id, item]),
    );

    return items.map((item) => {
      const server: CartValidatedItem | null =
        validation && !validationError
          ? serverById.get(item.productId) ?? null
          : null;

      if (server) {
        const onSale =
          server.sale_price_cents !== null &&
          server.sale_price_cents < server.price_cents;
        const soldOut = !server.in_stock;
        const maxQty = Number.isFinite(server.max_qty)
          ? server.max_qty
          : MAX_QUANTITY;
        const clampedQty = Number.isFinite(server.clamped_qty)
          ? server.clamped_qty
          : item.quantity;

        return {
          item,
          displayName: formatProductDisplayName(
            server.name,
            server.category_name,
          ),
          slug: server.slug,
          imageUrl: server.primary_image_url,
          focalX: server.primary_image_focal_x,
          focalY: server.primary_image_focal_y,
          unitPriceCents: server.effective_price_cents,
          originalPriceCents: onSale ? server.price_cents : null,
          onSale,
          unavailable: false,
          soldOut,
          included: !soldOut,
          maxQty,
          lineTotalCents: server.effective_price_cents * clampedQty,
        };
      }

      if (current) {
        return {
          item,
          displayName: formatProductDisplayName(
            item.name,
            item.category_name,
          ),
          slug: item.slug,
          imageUrl: item.image_url,
          focalX: DEFAULT_FOCAL_X,
          focalY: DEFAULT_FOCAL_Y,
          unitPriceCents: item.price_cents,
          originalPriceCents: null,
          onSale: false,
          unavailable: true,
          soldOut: false,
          included: false,
          maxQty: MAX_QUANTITY,
          lineTotalCents: 0,
        };
      }

      return {
        item,
          displayName: formatProductDisplayName(
            item.name,
            item.category_name,
          ),
          slug: item.slug,
          imageUrl: item.image_url,
          focalX: DEFAULT_FOCAL_X,
          focalY: DEFAULT_FOCAL_Y,
          unitPriceCents: item.price_cents,
          originalPriceCents: null,
          onSale: false,
          unavailable: false,
        soldOut: false,
        included: true,
        maxQty: MAX_QUANTITY,
        lineTotalCents: item.price_cents * item.quantity,
      };
    });
  }, [items, validation, validationError, current]);

  const subtotalCents = rows.reduce(
    (total, row) => total + (row.included ? row.lineTotalCents : 0),
    0,
  );
  const unavailableCount = rows.filter(
    (row) => row.unavailable || row.soldOut,
  ).length;
  const totalPieces = items.reduce(
    (total, item) => total + item.quantity,
    0,
  );
  const deliveryLeadTime = leadTimeText.trim();
  const hasMadeToOrderItem = (validation?.items ?? []).some(
    (item) => item.made_to_order,
  );

  const activeZip = zipEditing ? null : zip ?? savedZip;
  const delivery = validation?.delivery ?? null;
  const deliveryAvailable = Boolean(activeZip && delivery?.available);
  const deliveryFeeCents =
    deliveryAvailable && delivery && !delivery.is_free
      ? delivery.fee_cents ?? 0
      : 0;
  const estimatedTotalCents = subtotalCents + deliveryFeeCents;

  function quantityLimit(row: CartRow): number {
    return Math.max(1, Math.min(MAX_QUANTITY, row.maxQty));
  }

  function changeQuantity(row: CartRow, next: number) {
    const value = Math.min(quantityLimit(row), Math.max(1, next));

    if (value === row.item.quantity) {
      return;
    }

    setQuantity(row.item.productId, value);
    setAnnouncement(
      `Quantity for ${row.displayName} is now ${value}.`,
    );
  }

  function removeRow(row: CartRow) {
    const removed = remove(row.item.productId);

    if (!removed) {
      showToast({
        message: "We couldn't remove that item. Please try again.",
        role: "alert",
      });
      return;
    }

    showToast(
      {
        message: "Item removed from your cart.",
        action: {
          label: "Undo",
          onClick: () => {
            if (!restore(removed.item, removed.index)) {
              showToast({
                message:
                  "We couldn't restore that item. Please add it again.",
                role: "alert",
              });
            }
          },
        },
      },
      UNDO_TOAST_DURATION_MS,
    );
  }

  function startEditingZip() {
    setZipEditing(true);
    setZipValue(activeZip ?? "");
    setDeliveryError("");
  }

  async function onSubmitZip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = zipValue.trim();

    if (!/^\d{5}$/.test(next)) {
      setDeliveryError("Enter a 5-digit US ZIP code.");
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setZip(next);
    setZipEditing(false);
    setZipBusy(true);
    setDeliveryError("");

    const outcome = await requestDelivery(next, subtotalCents);

    setDeliveryError(outcome.error);
    setZipValue(next);
    inFlight.end();
    setZipBusy(false);
    setAnnouncement(
      outcome.result?.available
        ? `Delivery ZIP set to ${next}.`
        : "Delivery ZIP could not be checked.",
    );
  }

  function renderDelivery() {
    if (zipBusy || (activeZip && pending)) {
      return (
        <p className="zf-cart-summary__delivery-note" aria-live="polite">
          Checking delivery
          {activeZip ? ` to ${activeZip}` : ""}…
        </p>
      );
    }

    if (!activeZip) {
      return (
        <form className="zf-delivery__form" onSubmit={onSubmitZip}>
          <label className="zf-sr-only" htmlFor="cart-zip">
            ZIP code for delivery estimate
          </label>
          <div className="zf-delivery__row">
            <input
              id="cart-zip"
              name="zip"
              inputMode="numeric"
              autoComplete="postal-code"
              maxLength={5}
              placeholder="e.g. 20001"
              value={zipValue}
              onChange={(event) => {
                setZipValue(event.target.value.replace(/\D/g, ""));
                setDeliveryError("");
              }}
            />
            <button type="submit">Check</button>
          </div>
          <p className="zf-cart-summary__delivery-note">
            Enter a ZIP code to calculate delivery.
          </p>
          {deliveryError ? (
            <p className="zf-cart-summary__delivery-note zf-cart-summary__delivery-note--error">
              {deliveryError}
            </p>
          ) : null}
        </form>
      );
    }

    if (deliveryError || validationError) {
      return (
        <div className="zf-cart-summary__delivery">
          <p className="zf-cart-summary__delivery-note zf-cart-summary__delivery-note--error">
            {deliveryError ||
              "We couldn't check delivery right now."}
          </p>
          <button
            type="button"
            className="zf-delivery__change"
            onClick={startEditingZip}
          >
            Try another ZIP
          </button>
        </div>
      );
    }

    if (!delivery) {
      return (
        <p className="zf-cart-summary__delivery-note" aria-live="polite">
          Checking delivery to {activeZip}…
        </p>
      );
    }

    if (!delivery.available) {
      const restriction = activeZip
        ? deliveryRestrictionForZip(activeZip)
        : null;

      return (
        <div className="zf-cart-summary__delivery">
          {restriction ? (
            <p className="zf-cart-summary__delivery-note zf-cart-summary__delivery-note--error">
              {restriction}
            </p>
          ) : (
            <p className="zf-cart-summary__delivery-note">
              Delivery to {activeZip}: not available
            </p>
          )}
          <button
            type="button"
            className="zf-delivery__change"
            onClick={startEditingZip}
          >
            Change ZIP
          </button>
        </div>
      );
    }

    return (
      <div className="zf-cart-summary__delivery">
        <p className="zf-cart-summary__delivery-note">
          Delivery to {activeZip}:{" "}
          {delivery.is_free
            ? "Free"
            : formatDeliveryFee(delivery.fee_cents ?? 0)}
          {!delivery.is_free &&
          delivery.free_over_cents !== null
            ? ` · Free over ${formatDeliveryFee(delivery.free_over_cents)}`
            : ""}
        </p>
        <button
          type="button"
          className="zf-delivery__change"
          onClick={startEditingZip}
        >
          Change ZIP
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <>
        <section className="zf-cart-page">
          <div className="zf-container">
            <nav className="zf-breadcrumb" aria-label="Breadcrumb">
              <ol>
                <li>
                  <Link href="/" prefetch={false}>Home</Link>
                </li>
                <li aria-current="page">Cart</li>
              </ol>
            </nav>

            <div className="zf-cart-page__head">
              <h1 className="zf-cart-page__title">Your cart</h1>
            </div>

            <EmptyState
              title="Your cart is empty"
              body="Browse the collection and add the pieces you love."
            >
              {categories.length > 0 ? (
                <CategorySuggestions
                  categories={categories}
                  heading="Shop by room"
                />
              ) : null}
              <Link className="zf-btn zf-btn--primary" href="/" prefetch={false}>
                Continue shopping
              </Link>
            </EmptyState>
          </div>
        </section>
        <StorefrontToast toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <section className="zf-cart-page">
      <div className="zf-container">
        <nav className="zf-breadcrumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href="/" prefetch={false}>Home</Link>
            </li>
            <li aria-current="page">Cart</li>
          </ol>
        </nav>

        <div className="zf-cart-page__head">
          <h1 className="zf-cart-page__title">Your cart</h1>
          <p className="zf-cart-page__count">
            {quantityLabel(totalPieces)}
          </p>
        </div>

        {validationError ? (
          <p className="zf-cart-page__notice" role="status">
            We couldn&apos;t refresh prices right now. Your saved cart is
            shown and prices will be refreshed shortly.
          </p>
        ) : pending ? (
          <p className="zf-cart-page__refreshing" aria-live="polite">
            Refreshing prices…
          </p>
        ) : null}

        {adjustmentNotice ? (
          <p className="zf-cart-page__notice" role="status">
            We adjusted some quantities to what is available.
          </p>
        ) : null}

        {unavailableCount > 0 ? (
          <p className="zf-cart-page__notice">
            Some items are no longer available and are excluded from your
            subtotal.
          </p>
        ) : null}

        <p className="zf-sr-only" role="status" aria-live="polite">
          {announcement}
        </p>

        <div className="zf-cart-page__layout">
          <div className="zf-cart-page__items">
            <ul className="zf-cart-list">
              {rows.map((row) => (
                <li className="zf-cart-item" key={row.item.productId}>
                  <div className="zf-cart-item__media">
                    <SmartImage
                      src={row.imageUrl ?? undefined}
                      alt={`${row.displayName} product photo`}
                  sizes="(max-width: 640px) 88px, 120px"
                  tone={2}
                  label={row.displayName}
                  focalX={row.focalX}
                  focalY={row.focalY}
                  fit="contain"
                />
                  </div>

                  <div className="zf-cart-item__body">
                    <div className="zf-cart-item__head">
                      <Link
                        className="zf-cart-item__name"
                        href={`/p/${row.slug}`}
                        prefetch={false}
                      >
                        {row.displayName}
                      </Link>
                      {row.unavailable ? (
                        <span className="zf-cart-item__status">
                          No longer available
                        </span>
                      ) : row.soldOut ? (
                        <span className="zf-cart-item__status">
                          Sold out
                        </span>
                      ) : null}
                    </div>

                    <div className="zf-cart-item__price">
                      {row.unavailable ? (
                        <span className="zf-cart-item__muted">
                          Price unavailable
                        </span>
                      ) : (
                        <>
                          {row.onSale &&
                          row.originalPriceCents !== null ? (
                            <>
                              <strong>
                                {formatCents(row.unitPriceCents)}
                              </strong>
                              <s>
                                {formatCents(row.originalPriceCents)}
                              </s>
                            </>
                          ) : (
                            <strong>
                              {formatCents(row.unitPriceCents)}
                            </strong>
                          )}
                          <span className="zf-cart-item__each">each</span>
                        </>
                      )}
                    </div>

                    <div className="zf-cart-item__actions">
                      <div
                        className="zf-qty-stepper"
                        role="group"
                        aria-label={`Quantity for ${row.displayName}`}
                      >
                        <button
                          type="button"
                          className="zf-qty-stepper__btn"
                          aria-label={`Decrease quantity for ${row.displayName}`}
                          disabled={row.item.quantity <= 1}
                          onClick={() =>
                            changeQuantity(row, row.item.quantity - 1)
                          }
                        >
                          −
                        </button>
                        <span className="zf-qty-stepper__value">
                          {row.item.quantity}
                        </span>
                        <button
                          type="button"
                          className="zf-qty-stepper__btn"
                          aria-label={`Increase quantity for ${row.displayName}`}
                          disabled={
                            row.unavailable ||
                            row.soldOut ||
                            row.item.quantity >= quantityLimit(row)
                          }
                          onClick={() =>
                            changeQuantity(row, row.item.quantity + 1)
                          }
                        >
                          +
                        </button>
                      </div>

                      {!row.unavailable &&
                      !row.soldOut &&
                      row.maxQty > 0 &&
                      row.item.quantity >= row.maxQty ? (
                        <span className="zf-cart-item__limit">
                          Only {row.maxQty} available
                        </span>
                      ) : null}

                      <button
                        type="button"
                        className="zf-cart-item__remove"
                        aria-label={`Remove ${row.displayName} from cart`}
                        onClick={() => removeRow(row)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  <div className="zf-cart-item__line">
                    <span className="zf-sr-only">Line total</span>
                    {row.unavailable || row.soldOut ? (
                      <span className="zf-cart-item__muted">Excluded</span>
                    ) : (
                      <strong>{formatCents(row.lineTotalCents)}</strong>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <aside
            className="zf-cart-summary"
            aria-labelledby="cart-summary-title"
          >
            <h2 id="cart-summary-title" className="zf-cart-summary__title">
              Order summary
            </h2>

            <dl className="zf-cart-summary__rows">
              <div>
                <dt>Subtotal</dt>
                <dd>{formatCents(subtotalCents)}</dd>
              </div>
              <div>
                <dt>Delivery</dt>
                <dd>{renderDelivery()}</dd>
              </div>
            </dl>

            <p className="zf-cart-summary__tax">
              Sales tax is calculated at checkout
            </p>

            {hasMadeToOrderItem && deliveryLeadTime ? (
              <p
                className="zf-cart-summary__lead-time"
                data-testid="cart-lead-time"
              >
                {deliveryLeadTime}
              </p>
            ) : null}

            <div className="zf-cart-summary__total">
              <span>Estimated total</span>
              <strong>{formatCents(estimatedTotalCents)}</strong>
            </div>

            <div className="zf-cart-summary__actions">
              {unavailableCount === 0 && current ? (
                <Link
                  className="zf-btn zf-btn--primary zf-cart-summary__checkout"
                  href="/checkout"
                >
                  Proceed to checkout
                </Link>
              ) : (
                <button
                  type="button"
                  className="zf-btn zf-btn--primary zf-cart-summary__checkout"
                  disabled
                  aria-describedby="checkout-helper"
                >
                  Proceed to checkout
                </button>
              )}
              <p
                id="checkout-helper"
                className="zf-cart-summary__helper"
              >
                {validationError
                  ? "We could not refresh your cart. Try again shortly."
                  : pending
                    ? "Checking availability…"
                    : unavailableCount > 0
                      ? "Remove unavailable items to continue to checkout."
                      : "Secure checkout"}
              </p>
              <Link className="zf-cart-summary__continue" href="/" prefetch={false}>
                Continue shopping
              </Link>
            </div>
          </aside>
        </div>
      </div>
      <StorefrontToast toast={toast} onDismiss={dismissToast} />
    </section>
  );
}
