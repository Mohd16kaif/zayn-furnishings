# Deployment guide

Status: the deployment target is Docker Compose on a single VPS. The old
Render/Vercel hosting notes are retired and were removed in the legacy
cleanup. The current, tested instructions live in:

- [docs/DOCKER.md](DOCKER.md) - images, Compose stack, edge/Caddy, tunnel, and
  smoke tests.
- [docs/BACKUPS.md](BACKUPS.md) - backup, restore, and the restore drill.
- A dedicated VPS setup runbook (Docker install, deploy user, firewall,
  fail2ban, unattended upgrades, swap, disk alerts, systemd, backup timers) is
  still to be written. Until it exists, use `docs/DOCKER.md` and
  `docs/BACKUPS.md`.

The historical audit and phase record is kept in
[docs/SUPABASE_REMOVAL_PLAN.md](SUPABASE_REMOVAL_PLAN.md). It is a record, not
current deployment guidance.

Nothing is deployed yet. Replace every `<...>` placeholder with the real value
for your environment. Never put a real secret in a tracked file; set secrets in
the Compose `.env` file or the server's secret store.

Example origins only: the production web URL can be
`https://kandmfurniture.com` and the production API URL can be
`https://api.kandmfurniture.com`. Replace them with the real origins.

## 0. The stack

| | Staging | Production |
| --- | --- | --- |
| API | Docker service `api` from `apps/api/Dockerfile` | Docker service `api` from `apps/api/Dockerfile` |
| Web | Docker service `web` from `apps/web/Dockerfile` | Docker service `web` from `apps/web/Dockerfile` |
| Edge | Caddy `edge` service | Caddy `edge` service (behind Cloudflare Tunnel) |
| Database | plain PostgreSQL service `postgres` | plain PostgreSQL service `postgres` |
| API URL | `<staging-api>` | `<production-api>` |
| Web URL | `<staging-web>` | `<production-web>` |
| Stripe mode | test mode | live mode |
| Store default | open (staging) | open only after the owner opens it |

Use separate staging and production databases and volumes. Do not point staging
at the production database, even for a quick test.

## 1. API environment variables

Set these in the Compose environment (`.env.compose` for the stack). Real values
are never committed.

| Variable | What it is | Notes |
| --- | --- | --- |
| `APP_ENV` | App mode used by shared code (`development`, `staging`, `production`) | `staging` or `production` |
| `NODE_ENV` | Node runtime mode; turns on the production config checks | `production` |
| `DATABASE_URL` | Plain PostgreSQL connection string | Staging or production database |
| `MEDIA_DIR` | Absolute media directory inside the API runtime | Container path, backed by the media volume |
| `MEDIA_PUBLIC_BASE_URL` | Public API origin used for `/media` image URLs; no path or trailing slash | The public API origin |
| `ADMIN_AUTH_SECRET` | Secret used to hash admin tokens and derive the authenticator secret encryption key; at least 32 characters | Different value per environment |
| `OWNER_EMAIL` | Owner/admin email used by the app | Inbox you control |
| `WEB_ORIGIN` | Exact web origin allowed by CORS; no trailing slash | The staging or production web origin |
| `STOREFRONT_API_KEY` | Random shared secret between the web server and API | One random value; same value on API and web |
| `RESEND_API_KEY` | Resend API key for order/sign-in emails | Staging/test key or production key for the verified domain |
| `EMAIL_FROM` | Sender shown on transactional email | Resend verified sender; example: `EMAIL_FROM="K&M Furniture Gallery <orders@kandmfurniture.com>"` |
| `STRIPE_SECRET_KEY` | Stripe secret or restricted API key | `sk_test_...`, `rk_test_...`, `sk_live_...`, or `rk_live_...` |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for that environment's webhook endpoint | Staging endpoint's `whsec_...` or production endpoint's |
| `TWILIO_ACCOUNT_SID` | Twilio account SID (`AC...`) | Required with the API key; all four Twilio values are required for production phone sign-in |
| `TWILIO_API_KEY_SID` | Twilio API key SID (`SK...`) | Optional on staging; required for production phone sign-in |
| `TWILIO_API_KEY_SECRET` | Twilio API key secret | Optional on staging; required for production phone sign-in |
| `TWILIO_VERIFY_SERVICE_SID` | Twilio Verify service SID (`VA...`) | Optional on staging; required for production phone sign-in |

Notes:

- The API refuses to start outside `APP_ENV=production` if
  `STRIPE_SECRET_KEY` starts with `sk_live_` or `rk_live_`. Staging must use a
  test key (`sk_test_...` or `rk_test_...`).
- With `NODE_ENV=production`, the API requires `DATABASE_URL`,
  `MEDIA_DIR`, `MEDIA_PUBLIC_BASE_URL`, `STRIPE_SECRET_KEY`, and
  `STRIPE_WEBHOOK_SECRET` even on staging. Set real values.
- `ADMIN_AUTH_SECRET` is required whenever `APP_ENV` is `staging` or
  `production`. Use a random value of at least 32 characters, and never reuse
  the staging value in production. Development falls back to a built-in
  dev-only secret with a startup warning.
- Twilio Verify authenticates with the API key SID and secret; the account SID
  supplies the account context required for API key auth. `TWILIO_AUTH_TOKEN`
  is no longer read. If any of the four Twilio values is missing, production
  phone sign-in is unavailable and non-production falls back to the development
  stub.
- Staging phone sign-in uses Twilio and sends real SMS when all four Twilio
  values are set. If any Twilio value is missing while `APP_ENV` is `staging`,
  the API falls back to the development stub: the code `123456` is accepted.
  This is useful for testing, but it means staging must never be used by real
  customers. The API's `dev_mode` hint is hidden when `NODE_ENV=production`,
  but the stub code still works.
- Missing Resend settings do not stop the API. It logs a warning and writes
  emails to the log instead of sending them.
- Admin sign-in uses the API's own email + password, password reset token and
  session tables. No external auth service key is required.

Generate a storefront key without adding any dependency:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run that twice: once for staging and once for production. Within one
environment, use the same value on the API and the web service.

## 2. Web environment variables

Set these on the `web` service (and in the image build where noted).

| Variable | What it is | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_ENV` | Web app mode; controls the STAGING banner and noindex | `staging` or `production` |
| `NEXT_PUBLIC_API_URL` | API base URL used by the browser and server code | Public API URL |
| `NEXT_PUBLIC_MEDIA_BASE_URL` | Public origin that serves `/media` images through `next/image`; no path or trailing slash | Must equal the API's `MEDIA_PUBLIC_BASE_URL` |
| `NEXT_PUBLIC_SITE_URL` | Public web origin used for canonical links, the sitemap, and the admin same-origin check | Your domain |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe public key used by checkout | `pk_test_...` or `pk_live_...` |
| `STOREFRONT_API_KEY` | Server-only shared secret sent to the API | Same value as the API's `STOREFRONT_API_KEY` |
| `APPLE_PAY_DOMAIN_ASSOCIATION` | Server-only contents of the Apple Pay domain association file | Usually empty (route returns 404); set only when testing Apple Pay |

Notes:

- `STOREFRONT_API_KEY` must not be prefixed with `NEXT_PUBLIC_`. The browser
  must never see it.
- `APPLE_PAY_DOMAIN_ASSOCIATION` must not be prefixed with `NEXT_PUBLIC_`.
- `NEXT_PUBLIC_MEDIA_BASE_URL` is read at build time and inlined into the
  `next/image` allow-list. Set it to the exact same origin (scheme, hostname,
  and port) as the API's `MEDIA_PUBLIC_BASE_URL`. It must not include a path.
- `NEXT_PUBLIC_SITE_URL` must equal the public origin that users and admins
  visit. Behind a tunnel or reverse proxy, use the public origin, not the
  internal container URL. The admin BFF compares the `Origin` and
  `Sec-Fetch-Site` headers with this origin and rejects same-site mutations
  when it does not match.

## 3. Stripe setup

### 3.1 Keys

- Staging uses Stripe test mode keys (`sk_test_...`, `rk_test_...`,
  `pk_test_...`).
- Production uses live mode keys (`sk_live_...`, `rk_live_...`, `pk_live_...`).
  A live restricted key works only if it has the permissions listed in section
  3.4.

### 3.2 Webhook endpoint

Create one webhook endpoint per environment in the Stripe Dashboard:

| Environment | Endpoint URL | Events |
| --- | --- | --- |
| Staging | `<staging-api>/webhooks/stripe` | `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` |
| Production | `<production-api>/webhooks/stripe` | `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` |

Copy each endpoint's signing secret (`whsec_...`) into that environment's
`STRIPE_WEBHOOK_SECRET`. The two environments must not share a signing secret.

The API reads the raw request body for signature verification, so the endpoint
must stay at `<api>/webhooks/stripe` with no proxy that rewrites the body.

### 3.3 Apple Pay domain file

The web app serves this path:

```text
/.well-known/apple-developer-merchantid-domain-association
```

The route is outside the `(store)` route group and outside the store-closed
screen, so it works while the shop shows "Coming soon". It returns
`text/plain` with status 200 when `APPLE_PAY_DOMAIN_ASSOCIATION` is set, and a
plain 404 when it is empty.

Steps in the Stripe Dashboard (labels may vary slightly):

1. Open the Apple Pay domain settings for the account.
2. Add the production web domain.
3. Download or copy the domain association file contents.
4. Set `APPLE_PAY_DOMAIN_ASSOCIATION` on the production web service to that
   exact content.
5. Redeploy, then check the file:

```powershell
curl.exe -i https://<production-web>/.well-known/apple-developer-merchantid-domain-association
```

The response should be 200, `content-type: text/plain`, and no redirect. If the
variable is empty, the expected response is 404.

### 3.4 Restricted key permissions

A restricted secret key (`rk_live_...` or `rk_test_...`) needs:

| Stripe API call | Used by | Permission |
| --- | --- | --- |
| `paymentIntents.create` | Order checkout | PaymentIntents: write |
| `paymentIntents.retrieve` | Checkout replay, payment reconciliation, order cancellation | PaymentIntents: read |
| `paymentIntents.cancel` | Order cancellation and stale-order script | PaymentIntents: write |
| `paymentIntents.confirm` | Local e2e checkout helper | PaymentIntents: write |
| `refunds.create` | Admin refunds | Refunds: write |
| `tax.calculations.create` | Checkout tax calculation when tax is enabled | Tax: write |
| `tax.transactions.createFromCalculation` | Recording tax on paid orders | Tax: write |
| `tax.transactions.createReversal` | Recording tax reversal on refunds | Tax: write |

`stripe.webhooks.constructEvent` and `generateTestHeaderString` are local
signature helpers and make no Stripe API request. Stripe Dashboard permission
labels may vary slightly; grant the equivalent read/write scopes above.

## 4. Database, admin auth, and media

- Set `DATABASE_URL` to a plain PostgreSQL database. No external database or
  auth provider is required.
- Admin sign-in uses the API's own email + password endpoints, an
  RFC 6238 authenticator second step, one-time recovery codes, one-time
  password reset links, and the `admin_password_tokens` / `admin_sessions` /
  `admin_login_challenges` / `admin_recovery_codes` tables. Set
  `ADMIN_AUTH_SECRET` and `OWNER_EMAIL`; bootstrap the first owner with
  `pnpm --filter @zayn/api admin:create-owner`. The script prints a one-time
  set-password link that is secret and must be sent privately. The first
  password sign-in after deployment, and after an authenticator reset, shows
  the "Set up your authenticator" enrollment screen.
- To reset an owner's authenticator when they lose their device or codes, run
  the server script with `OWNER_EMAIL` set. It clears the authenticator
  secret, recovery codes, login challenges and sessions, writes an audit
  entry, and forces enrollment again on the next sign-in:

```powershell
docker compose -f docker-compose.stack.yml --env-file .env.compose run --rm api node dist/scripts/resetAdminTotp.js
```

  From a source checkout with `DATABASE_URL` and `OWNER_EMAIL` set:

```powershell
pnpm --filter @zayn/api admin:reset-totp
```
- Uploaded images are written under `MEDIA_DIR` and served from the API at
  `/media`. Set `MEDIA_PUBLIC_BASE_URL` on the API and
  `NEXT_PUBLIC_MEDIA_BASE_URL` on the web project to the same public origin.
- The full database, media-volume, reverse-proxy, and backup procedure is in
  `docs/DOCKER.md` and `docs/BACKUPS.md`.

## 5. Database migrations

Migrations are **additive by default** so existing data is preserved:

- Add columns and tables.
- Do not rename or drop columns or tables without an explicit, reviewed
  removal task and a pre-migration backup.
- Do not change a column's type in a way that can lose data.

Routine:

1. Generate and review the migration locally (`pnpm db:generate`).
2. Prove the full chain on a throwaway plain-Postgres database, including the
   app flows the change affects.
3. Take a database backup before every production migration.
4. Apply the migration to staging first: `pnpm db:migrate` with staging
   `DATABASE_URL`.
5. Check the staging app.
6. Apply the same migration to production with production `DATABASE_URL`.
7. Keep the backup until the production check passes.

`pnpm db:migrate` runs the role bootstrap and Drizzle migrations from
`apps/api`. Run it as a separate step, never automatically inside the API start
command.

## 6. Release and rollback

Release:

1. Check staging: health, storefront, admin login, test checkout, webhook.
2. Promote the tested image or commit to production.
3. Confirm the production services run the new version.
4. Run the post-deploy checklist.
5. Open the store only when the owner is ready.

Rollback:

- Redeploy the last known good image or commit.
- Database changes are **not** rolled back automatically. Additive changes can
  usually stay in place while the previous app version runs. If a migration
  caused the problem, restore the database backup taken before the migration.

## 7. Post-deploy checklist

Run this on staging first, then on production where applicable.

- [ ] `GET <api>/health` returns 200 with `"status": "ok"`.
- [ ] `"db": true` in the health response (database connected).
- [ ] The storefront loads and product images appear.
- [ ] `/admin/login` loads; the owner can sign in with their email and password
      (use the one-time set-password link printed by `admin:create-owner` first
      if needed), enroll an authenticator on first login, and complete the
      six-digit code step afterwards.
- [ ] On staging, complete a checkout with the Stripe test card
      `4242 4242 4242 4242`, any future expiry, any CVC.
- [ ] The Stripe Dashboard webhook delivery shows HTTP 200 for
      `payment_intent.succeeded`.
- [ ] Refunding the test payment produces a `charge.refunded` delivery with
      HTTP 200.
- [ ] The staging site shows the yellow "STAGING: test site, no real orders"
      banner.
- [ ] Staging `robots.txt` disallows everything (`Disallow: /`).
- [ ] The admin "Coming soon" / store-open switch works: close the store and
      confirm the storefront shows the Coming soon screen; reopen it and
      confirm the shop returns.
- [ ] Apple Pay domain file returns 200 `text/plain` on production and 404 when
      the variable is intentionally empty on staging.

## 8. Archived hosting notes

The previous Render API and Vercel web hosting sections are retired. Their
files (`render.yaml` and `docs/render.production.example.yaml`) were deleted in
the legacy cleanup. Do not recreate them. Use the Docker Compose stack in
`docs/DOCKER.md`.
