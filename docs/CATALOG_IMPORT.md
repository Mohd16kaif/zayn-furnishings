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

## Import readiness (for the later import step)

The parser does not import anything. The later import prompt should:

- create products as `draft`
- use the reviewed display name and supplier SKU
- generate a unique slug with the existing slug rules and collision handling
- use `price_cents = 0` only when the price is missing, and keep the row
  unpublished until a real price is set
- leave stock at `0`; the supplier incoming quantity is not stock
- import no images
- match on SKU for re-imports so the same file does not create duplicates
- report created, updated and skipped rows for review

The current publish path does not enforce a positive price, so a draft with
`price_cents = 0` must not be activated until that guard is added or the price
is set. This document does not change that behaviour.
