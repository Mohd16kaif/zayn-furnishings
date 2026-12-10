# Global warehouse CSV converter

`scripts/catalog/convert-global-csv.py` is a deterministic offline converter
for `_originals/catalog/global.csv`. It never calls an AI model, never fetches
image URLs and never touches the database.

The supplier CSV, converted CSV batches and local conversion report stay under
`_originals/`, which is git-ignored. Only the script, its tests and this
documentation are committed.

## Run

```powershell
python scripts/catalog/convert-global-csv.py
```

The script writes:

- `_originals/catalog/import/global-import-01.csv`, `-02.csv`, ... (at most
  900 rows and 4 MB each)
- `_originals/catalog/import/conversion-report.md`

It overwrites those local files on each run and refuses to write outside
`_originals/catalog/`.

## Tests

The unit tests use obviously fake rows only and can run without the supplier
file:

```powershell
python -m unittest discover -s scripts/catalog/tests -v
```

## Mapping summary

- `sku` is the trimmed supplier `Name`; empty or duplicate names are skipped
  and listed in the conversion report.
- `name` is the `Display Name` in readable title case. `TV`, `LED`, `USB`,
  `UV` and `XL` stay uppercase; Queen, King, Twin and Full stay readable.
  `W/` becomes With, `W/O` becomes Without and a standalone W becomes With.
  Other uncertain abbreviations stay uppercase and are counted in the report.
- `description` is `Product Romance` when present, otherwise the short
  `Description` converted to sentence case. Kit rows append a plain
  `Includes: <item> x <qty>, ...` sentence built from `Member Item 1..10`.
- `key_features` joins `Key Feature #1..#4` with `|`, skipping blanks. A
  feature longer than 200 characters is shortened at a word boundary and
  counted in the report.
- `style`, `colour` and `material` come from `Style`, `Color` and `Material`;
  `Fabric/Finish` is used only when `Material` is empty.
- `assembly_required` is `yes`/`no` from `Assembly Required`; anything else is
  blank.
- `width_in`, `depth_in`, `height_in` use `Item Width`, `Item Length` (depth)
  and `Item Height` in inches. `dimensions_text` is written only when all
  three are numeric, as `<W>W x <D>D x <H>H in`.
- `price` is dollars with two decimals; a missing, invalid or out-of-range
  value is blank.
- `image_urls` uses `Main Product Image`, `Product Image 1..3`, in that order.
  Only https URLs are kept, duplicates are removed and the list is capped at
  four. `Product Information Link` is ignored.
- `category_slug` comes from the single editable `CATEGORY_MAP` table in the
  script. A pair with no confident mapping stays blank and is reported with
  its row count. The coffee/end table pair uses the display name to choose
  between `coffee-tables` and `end-tables`.

Text is normalised to clean UTF-8: curly quotes become straight quotes,
mojibake punctuation is repaired, HTML/control characters and stray
backticks/double apostrophes are removed, and legitimate accents are kept.
