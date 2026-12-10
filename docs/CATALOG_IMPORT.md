# Supplier catalog PDF parser

This tool turns the supplier catalog PDF into reviewable text rows. It is a
read-only extraction step: it never changes the database, never imports
products, and never extracts or saves images.

The PDF and all extracted files are kept under `_originals/catalog/`, which is
git-ignored. Do not commit the PDF, the CSV or the summary.

## Requirements

- Python 3
- `pdfplumber` (installed in the local Python environment)

No Node PDF package is added to the repository.

## Run it

```powershell
python scripts/catalog/parse-supplier-pdf.py "_originals/catalog/<catalog>.pdf"
```

The script writes:

- `_originals/catalog/parsed-<yyyy-mm-dd>.csv`
- `_originals/catalog/parsed-<yyyy-mm-dd>-summary.md`

It refuses to write anywhere else. Re-running on the same day overwrites those
two files.

## Extraction rules

- Text only. No images are extracted or saved.
- Each page is read with the same fixed column bands:
  - SKU: left of 155pt
  - product text: 155pt to 374pt
  - short description: 374pt to 478pt
  - estimated date / quantity: 478pt and right
- Date anchors define rows. Multi-line product cells are joined into one raw
  product string.
- Collection/room headings are tracked by vertical position, including pages
  with more than one heading.
- Repeated table headers, page headers and footer/source lines are excluded.
- Pages with slightly different header positions are handled by the fixed
  column bands above; pages without a repeated header continue the previous
  table.
- Rows are never inferred from images or from the image column. "Image not
  available" text is ignored.

## Product text rules

The raw product text is kept in the CSV. It is split deterministically into:

1. Piece type: the first segment before the first comma.
2. Colour/finish: the second segment.
3. Dimensions: the remaining text.

Abbreviations are expanded only when the full form is clear from the same
catalog (for example NS/NIGHTSTAND, DR/DRESSER, CH/CHEST, CHR/CHAIR,
TBL/TABLE, COF/COFFEE, SWVL/SWIVEL, ACC/ACCENT, PWR/POWER). Ambiguous tokens
are left as-is and listed in the summary as unexpanded.

The display-name rule is:

- `<Colour> <Type>` when a colour is present
- `<Type>` when no colour is present

Examples of the rule (not catalog data): `"Blue" + "Chair"` becomes
`Blue Chair`. The summary includes 25 real samples for review.

Dimensions are parsed as width, depth and height in inches. Ranges,
diameters and two-part dimensions are recorded in the CSV notes rather than
guessed. The original dimension string is kept.

Set/bundle indicators such as SET, BUNDLE, PC or PCS are recorded separately.

## Categories

The parser maps each row's room heading and piece type to an existing
storefront category slug. It never creates categories. Unmapped combinations
are listed in the summary for a human decision.

## What the summary contains

- total rows and rows per collection, room and piece type
- duplicate SKUs
- missing SKU, type or dimensions
- rows with non-fatal parse notes
- expanded and unexpanded abbreviations
- the category mapping table and unmapped combinations
- 25 display-name samples
- estimated date range and total incoming quantity, explicitly labelled
  "supplier incoming, NOT stock"

## Converter: parsed CSV to import CSV

`scripts/catalog/make-import-csv.py` reads `_originals/catalog/parsed-<date>.csv`
and writes two git-ignored files:

- `_originals/catalog/import-<date>.csv`
- `_originals/catalog/import-<date>-review.md`

Run it with no arguments to use the latest parsed file, or name the date:

```powershell
python scripts/catalog/make-import-csv.py
python scripts/catalog/make-import-csv.py --date 2026-12-03
```

Rules:

- `name` is the I1 proposed display name. If the piece type still contains an
  unexpanded abbreviation, it is kept as written in Title Case and the SKU is
  listed in the review file.
- `category_slug` comes from the I1 mapping. The combinations the parser left
  unmapped use the closest existing top-level room category. No category is
  created. Every such SKU is listed in the review file under
  "category chosen by rule - owner to confirm".
- Rows without a parsed height keep the original string in `dimensions_text`
  and leave `height_in` empty.
- The review file also lists rows per category, duplicate names (expected; the
  SKU distinguishes them) and counts.
- No images, descriptions, prices, stock, collection codes, incoming dates or
  incoming quantities are written to the import CSV.

## Global warehouse CSV converter

`scripts/catalog/convert-global-csv.py` converts
`_originals/catalog/global.csv` into import-ready batches under
`_originals/catalog/import/`. It is offline and deterministic, writes no
supplier data outside `_originals/` and maps categories through one editable
table in the script. See `docs/CATALOG_CONVERSION.md` for the mapping rules,
output limits and the unit-test command.

## Import CSV format

The API accepts UTF-8 (a BOM is allowed), comma separated text with a header
row. The limits are 5 MB and 1000 product rows. Header names are case
insensitive. Unknown columns are rejected, and both `sku` and `name` are
required.

| Column | Required | Stored as |
| --- | --- | --- |
| `sku` | yes | `products.sku`, trimmed; compared case-insensitively |
| `name` | yes | `products.name` |
| `category_slug` | no | `products.category_id` lookup by slug |
| `colour` | no | `products.color` |
| `material` | no | `products.material` |
| `width_in` | no | `products.width_in` |
| `depth_in` | no | `products.depth_in` |
| `height_in` | no | `products.height_in` |
| `dimensions_text` | no | `products.dimensions_text` |
| `description` | no | `products.description` |
| `price` | no | `products.price_cents` |
| `key_features` | no | `products.key_features` |
| `style` | no | `products.style` |
| `assembly_required` | no | `products.assembly_required` |
| `image_urls` | no | `products.pending_image_urls` |

`price` is dollars with optional cents, for example `404` or `404.00`, from 0
to 100000. A blank price is stored as 0. It is converted to integer cents
before it is written. `description` is limited to 5000 characters.
`key_features` holds up to 8 items of at most 200 characters, separated by a
pipe (`|`). `assembly_required` accepts `yes`, `no` or blank.
`image_urls` holds up to 4 https URLs separated by a pipe (`|`), main image
first. HTML and control characters are stripped from imported text.

The pending image URLs are stored only as source data for a later
image-download step. The import creates no `product_images` rows; the pending
URLs are not exposed by any public API and are not rendered on the storefront.

Imported products are created as made to order, because the owner orders them
from the supplier after the customer pays. Existing SKUs are still skipped and
never modified, so a re-import does not change a product the owner edited.

Rows are validated with the existing product rules: required name and SKU,
length limits, non-negative finite dimensions and the database numeric range.
Unknown category slugs produce a warning and the product is imported
uncategorised. Cells that look like spreadsheet formulas (`=`, `+`, `-`, `@`)
are stored as plain text.

## Admin import API

Both routes are under `/admin`, require an admin session and are owner-only;
staff receive `403`. The admin proxy already forwards multipart bodies.

### `POST /admin/products/import/preview`

Multipart form with one CSV file in the `file` field. Preview never writes to
the database. Each row returns:

- `create`
- `skip_existing_sku` (the SKU already exists; it will never be modified)
- `error` with a plain reason

The response also includes totals, warnings, a file hash and `preview_token`.
The token is an HMAC bound to the file hash and expires after 15 minutes.

### `POST /admin/products/import/apply`

Multipart form with the same CSV in `file` and the token in `preview_token`.
The whole import runs in one transaction:

- every created product is `draft`, `stock_qty = 0`, `made_to_order = true`
- `price_cents` is the imported price, or 0 when the price cell is blank
- description, key features, style, dimensions text, assembly and the pending
  image source URLs are stored when present
- no images and no stock movements are written
- `slug` is the existing `slugify(name + "-" + sku)` with the existing
  collision suffixes
- existing SKUs are skipped, so a re-import never overwrites owner edits
- a stale or tampered token returns `409`
- any failure rolls back every row
- one `audit_log` entry records the batch counts and the first 50 created SKUs,
  plus the existing per-product create entry

## Download pending product images

`downloadPendingImages` turns the `products.pending_image_urls` saved by the
import into normal product photos. It reuses the admin upload pipeline
(`processImage`: rotate, resize inside 2000x2000 without enlargement, WebP
quality 82) and writes the same `product_images` fields the admin upload sets:
one row per image in URL order, `alt_text` is the product name, focal point
50/50, and the first URL becomes the primary image (`sort_order` 0). It never
changes product status, price, stock or any other product field; imported
products stay drafts.

Only products with pending URLs and no existing `product_images` are touched.
A product is saved in one transaction (rows plus clearing
`pending_image_urls`). If any URL for a product fails, images already written
for that run are removed and the product keeps its pending URLs, so a re-run
resumes it without duplicates. Re-running after success skips it.

Run it inside the API container after `docker compose -f
docker-compose.stack.yml up -d`:

```powershell
docker compose -f docker-compose.stack.yml exec api node dist/scripts/downloadPendingImages.js --confirm
```

Preview without writing anything first:

```powershell
docker compose -f docker-compose.stack.yml exec api node dist/scripts/downloadPendingImages.js --confirm --dry-run
```

Options:

| Option | Meaning |
| --- | --- |
| `--dry-run` | List what would be downloaded. Writes no rows, files or reports. |
| `--limit N` | Process at most N products. |
| `--sku SKU` | Process one SKU only. |
| `--allow-host HOST` | Allow this host. Repeatable and comma separated. |
| `--failures-file PATH` | JSON failure report. Default: an os temp file (`/tmp` in the container). |
| `--verbose` | Also print each saved image. |
| `--confirm` | Required because the container runs with `NODE_ENV=production`. |

Safety limits: https only; hosts must be the ones found in the selected URLs
or passed with `--allow-host`; redirects are re-checked and may not leave the
allow list; private, loopback and link-local addresses are blocked (DNS is
resolved through a validating lookup); 20 s timeout, 15 MB per file,
`content-type: image/*`, and the bytes must decode as JPG/PNG/WebP; at most 4
images per product. Requests are retried up to 3 tries with backoff on network
errors, `429` and `5xx`; `403`/`404` are not retried. Three products are
processed at a time with a small delay between requests. If the media disk
falls below `MEDIA_MIN_FREE_MB`, the run stops cleanly and exits non-zero.

The console summary prints only each host and the last 8 URL characters; full
URLs (which may contain supplier tokens) are written only to the failures JSON,
with `sku`, `url` and `reason`. Exit code is `0` when every selected product is
done or skipped, and `1` when any URL or product failed or the run stopped on
low disk.

## Publish price guard

Creating or updating a product to status `active` (the create form, the edit
form and the publish toggle all use the same routes) now requires
`price_cents >= 100` and a non-empty name and SKU. Otherwise the API returns
`422` with:

> Set a price of at least $1.00 before publishing.

Existing active products are not modified by this guard. Price math, sale
prices, discounts, the bulk price tool and checkout are unchanged.
