# Stripe Tax

Stripe Tax is built into checkout, but it is **off by default**. With the
setting off, orders, totals and screens stay exactly as they are today and tax
is always `$0.00`.

This document describes how the integration works, what the owner must set up
in Stripe, how to test it in Stripe test mode, and the questions to take to the
client's tax professional. It does not give tax advice and does not state tax
rates or tax rules as facts.

## How it works

1. The owner turns on **Calculate sales tax with Stripe Tax** in
   **Admin > Settings**. The setting is stored as `tax_enabled` and is
   owner-only and audit-logged like the other store settings.
2. When the setting is on, the API recomputes item prices, the discount and the
   delivery fee on the server, then asks Stripe Tax to calculate tax for the
   verified US shipping address.
3. Item lines are sent with a default tangible-goods product tax code
   (`txcd_99999999`). Delivery is sent as its own shipping line with the
   shipping tax code (`txcd_92010001`). Both codes live in one place in
   `apps/api/src/lib/stripeTax.ts`.
4. The discount reduces each item's taxable amount in proportion to that
   item's share of the subtotal.
5. The result is stored on the order as `tax_cents` plus the Stripe Tax
   calculation id. The PaymentIntent amount is
   `items - discount + delivery + tax`, and the calculation id is copied into
   the PaymentIntent metadata.
6. If the Stripe Tax call fails, checkout fails closed. No order or payment is
   created, the customer sees a safe message, and the same idempotency key can
   be retried. The app never silently falls back to `$0` tax while the setting
   is on.
7. Stripe Tax calculation ids are reused on an idempotent replay, so the
   customer sees the same tax and the same total instead of a second
   calculation.
8. After payment, the app creates the Stripe Tax transaction from the
   calculation. This is idempotent, and it never fails the payment
   confirmation. If it fails, the order audit log records the failure and
   `orders:reconcile` retries it.
9. On a refund, the owner refund route asks Stripe Tax to reverse the matching
   tax. If the reversal cannot be created, the order audit log records
   `order.tax_reversal_pending_manual` instead of failing the refund.

## Setting behaviour

- Default: **off**.
- With it off, tax is `$0.00` and totals are unchanged from before this
  feature.
- Only the owner can change it.
- The change is written to the audit log with the other settings.
- In production, opening the store while tax is off shows a confirm dialog
  warning that orders will have no sales tax. It is a warning only; it does not
  block opening the store.

## What the owner must do in Stripe

Before turning the setting on:

1. Enable Stripe Tax in the Stripe Dashboard.
2. Set the business head-office address in Stripe Tax settings.
3. Add the Stripe Tax registrations for each state where the business must
   collect tax. Stripe only calculates tax in jurisdictions where an active
   registration exists; without one the calculation can return zero.
4. Confirm the product tax code. The app sends the general tangible-goods code
   by default. If the business needs a more specific category in Stripe, agree
   that with the tax professional first.
5. Confirm whether delivery should be taxable where the business ships.
6. Switch to **Admin > Settings > Calculate sales tax with Stripe Tax** and save.
7. Place Stripe test-mode orders in the states where registrations exist, as
   described below, before using live mode.

## Testing in Stripe test mode

Use Stripe test keys and test-mode registrations only. Expected amounts depend
on the Stripe account, the head-office address and the registrations in that
account, so treat the numbers below as behaviour checks, not fixed rates.

Suggested states:

- **CA** - a state where the test account has a registration.
- **NY** - a second registered state with different local rules.
- **TX** - a third registered state with different local rules.
- **OR** - use this as the "no sales tax" control. Oregon is commonly used as a
  state with no general state sales tax. Confirm this with the tax
  professional.

For each test order:

1. Put one or more active products in the cart.
2. Enter a valid address inside one of the states above.
3. Continue to payment and review the order summary.
4. With tax on and a registration in that state, the summary shows a real Tax
   amount and the total includes it.
5. In OR, or in any state where the account has no registration, expect Stripe
   Tax to return zero tax for that order. Confirm this is what the tax
   professional expects.
6. Complete a test payment and check the order in the admin and in Stripe:
   `tax_cents`, the Stripe Tax calculation id, and the Stripe Tax transaction
   should be present.
7. Issue a test refund and check that a matching tax reversal is created, or
   that the order audit log records `order.tax_reversal_pending_manual`.
8. Repeat the same checkout request (same idempotency key) and confirm the tax
   and total do not change.

What has been verified in this repository: unit and database-backed tests with
an injected fake tax client. The app has **not** been tested against the real
Stripe Tax API, and no real tax rates or registrations were used.

## Open questions for the client's tax professional

- Is delivery taxable in each state where the business collects tax?
- Which states must the business register in, and from which date?
- Are all products correctly described by the general tangible-goods tax code,
  or does any product need a more specific Stripe product tax code?
- Should discounts reduce the taxable amount the way this app applies them
  proportionally across item lines?
- How should the business handle tax on refunds, exchanges and partial
  refunds?
- Are there local taxes, fees or holidays that Stripe Tax needs configured in
  the account?
- What should the business do if Stripe Tax cannot calculate at checkout?
