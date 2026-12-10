#!/usr/bin/env python3
"""Convert the Global Furniture warehouse CSV into import-ready CSV batches.

The supplier CSV is read-only input under _originals/, which is git-ignored.
Output CSV files and the local conversion report are written only under
_originals/catalog/import/. No supplier rows are stored in this script.

Run:

    python scripts/catalog/convert-global-csv.py

Tests:

    python -m unittest discover -s scripts/catalog/tests -v
"""

from __future__ import annotations

import argparse
import csv
import html
import io
import re
import sys
import unicodedata
from collections import Counter
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = REPO_ROOT / "_originals" / "catalog" / "global.csv"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "_originals" / "catalog" / "import"

IMPORT_COLUMNS = [
    "sku",
    "name",
    "category_slug",
    "colour",
    "material",
    "width_in",
    "depth_in",
    "height_in",
    "dimensions_text",
    "description",
    "price",
    "key_features",
    "style",
    "assembly_required",
    "image_urls",
]

MAX_ROWS_PER_FILE = 900
MAX_BYTES_PER_FILE = 4 * 1024 * 1024
MAX_DESCRIPTION = 5000
MAX_KEY_FEATURE = 200
MAX_PRICE = Decimal("100000")
MIN_PRICE = Decimal("0")

KEEP_UPPERCASE = {"TV", "LED", "USB", "UV", "XL"}
SIZE_WORDS = {
    "QUEEN": "Queen",
    "KING": "King",
    "TWIN": "Twin",
    "FULL": "Full",
}

# Abbreviations we deliberately leave uppercase instead of guessing an
# expansion. Every row that keeps one is counted in the conversion report.
ABBREVIATIONS = {
    "BK",
    "BLK",
    "BN",
    "BRWN",
    "BS",
    "BT",
    "CH",
    "CHS",
    "CON",
    "CRLS",
    "DC",
    "DDT",
    "DR",
    "DRK",
    "ENT",
    "FB",
    "FP",
    "GL",
    "GR",
    "GRY",
    "HB",
    "IS",
    "KG",
    "KB",
    "L",
    "LS",
    "LT",
    "MR",
    "MVP",
    "N",
    "NAT",
    "NS",
    "OTT",
    "PCRLS",
    "PHR",
    "PO",
    "PR",
    "PRS",
    "PU",
    "PWR",
    "REC",
    "QB",
    "R",
    "RS",
    "SEC",
    "SPKR",
    "SR",
    "SS",
    "TB",
    "WHT",
    "WC",
}

# One editable table: (Category, Subcategory) -> import slug.
# A tuple value means "use the first slug unless the display name says only
# END, then use the second slug" (the coffee/end table split).
CATEGORY_MAP: dict[tuple[str, str], str | tuple[str, str]] = {
    ("Bedroom", "Bedroom Collections"): "bedroom-sets",
    ("Bedroom", "Beds"): "beds",
    ("Bedroom", "Chests"): "bedroom-storage",
    ("Bedroom", "Dressers"): "dressers",
    ("Bedroom", "Mirrors"): "mirrors",
    ("Bedroom", "Nightstands"): "nightstands",
    ("Bedroom", "Vanities"): "bedroom-vanities",
    ("Dining Room", "Bar Collections"): "bar-furniture",
    ("Dining Room", "Bar Stools"): "bar-stools",
    ("Dining Room", "Bar Tables"): "bar-furniture",
    ("Dining Room", "Buffets and Servers"): "buffets-and-sideboards",
    ("Dining Room", "Dining Chairs and Benches"): "dining-chairs",
    ("Dining Room", "Dining Collections"): "dining-sets",
    ("Dining Room", "Dining Tables"): "dining-tables",
    ("Decor", "Fireplace"): "tv-stands",
    ("Living Room", "Loungers"): "accent-chairs",
    ("Living Room", "Ottomans"): "ottomans",
    ("Living Room", "Recliners"): "reclining-furniture",
    ("Living Room", "Reclining Collections"): "reclining-furniture",
    ("Living Room", "Reclining Loveseats"): "reclining-furniture",
    ("Living Room", "Reclining Sofas"): "reclining-furniture",
    ("Living Room", "Sectionals"): "sectionals",
    ("Living Room", "Sleeper Sofas"): "sleeper-sofas",
    ("Occasional", "Coffee and End Tables"): ("coffee-tables", "end-tables"),
    ("Occasional", "Occasional Collections"): "living-room-sets",
}

# Deliberately unmapped: ("Bedroom", "Benches") has no seeded bedroom bench
# category, so those rows keep a blank category_slug and are reported.

MOJIBAKE_REPLACEMENTS = (
    ("\u00c3\u00a9", "\u00e9"),
    ("\u00e2\u20ac\u2122", "'"),
    ("\u00e2\u20ac\u02dc", "'"),
    ("\u00e2\u20ac\u0153", '"'),
    ("\u00e2\u20ac\u009d", '"'),
    ("\u00e2\u20ac\u201d", "-"),
    ("\u00e2\u20ac\u201c", "-"),
    ("\u00e2\u20ac\u00a6", "..."),
    ("\u00e2\u20ac\u008b", ""),
    ("\u00c2\u00a0", " "),
)

CHAR_TRANSLATION = str.maketrans(
    {
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2013": "-",
        "\u2014": "-",
        "\u2026": "...",
        "\u00a0": " ",
        "\u2122": "",
        "\u00ae": "",
        "\u00a9": "",
        "\u00bc": "1/4",
        "\u00bd": "1/2",
        "\u00be": "3/4",
        "\uff0c": ",",
        "`": "",
    }
)


def strip_html(value: str) -> str:
    value = re.sub(
        r"<(script|style)\b[^>]*>.*?</\1>",
        " ",
        value,
        flags=re.IGNORECASE | re.DOTALL,
    )
    return re.sub(r"<[^>]+>", " ", value)


def normalize_text(value: str) -> str:
    if not value:
        return ""

    text = value
    for bad, good in MOJIBAKE_REPLACEMENTS:
        text = text.replace(bad, good)

    text = html.unescape(strip_html(text))
    text = text.translate(CHAR_TRANSLATION)
    text = text.replace("''", "")

    cleaned: list[str] = []
    for character in text:
        category = unicodedata.category(character)

        if category in {"Cc", "Cf", "Cs"} and character not in "\t\n\r":
            cleaned.append(" ")
        elif category == "So" and character not in "\u00b0":
            continue
        else:
            cleaned.append(character)

    return re.sub(r"\s+", " ", "".join(cleaned)).strip()


def case_word(word: str) -> str:
    if not word:
        return word

    upper = word.upper()

    if upper in KEEP_UPPERCASE:
        return upper
    if upper in SIZE_WORDS:
        return SIZE_WORDS[upper]
    if upper in ABBREVIATIONS:
        return upper
    if any(character.isdigit() or character == '"' for character in word):
        return word

    return word[:1].upper() + word[1:].lower()


def expand_short_with(value: str) -> str:
    value = re.sub(r"(?<![A-Za-z0-9])W/\s*", "With ", value)
    value = re.sub(r"(?<![A-Za-z0-9])W/O(?![A-Za-z0-9])", "Without", value)
    return re.sub(r"(?<![A-Za-z0-9])W(?![A-Za-z0-9])", "With", value)


def readable_name(value: str) -> str:
    text = expand_short_with(normalize_text(value))
    parts = re.split(r"(\s+|[/&+,\-])", text)
    result = [case_word(part) if part and not part.isspace() and part not in "/&+,-" else part for part in parts]
    return re.sub(r"\s+", " ", "".join(result)).strip()


def sentence_case(value: str) -> str:
    text = normalize_text(value)

    if not text or any(character.islower() for character in text):
        return text

    text = expand_short_with(text)
    parts = re.split(r"(\s+|[/&+,\-])", text)
    result: list[str] = []
    at_sentence_start = True

    for part in parts:
        if not part:
            continue
        if part.isspace() or part in "/&+,-":
            result.append(part)
            continue

        upper = part.upper()

        if upper in KEEP_UPPERCASE or upper in ABBREVIATIONS:
            result.append(upper)
            at_sentence_start = False
            continue

        word = part.lower()

        if at_sentence_start and any(character.isalpha() for character in word):
            word = word[:1].upper() + word[1:]
            at_sentence_start = False
        elif any(character.isalpha() for character in word):
            at_sentence_start = False

        result.append(word)

    return re.sub(r"\s+", " ", "".join(result)).strip()


def truncate_wordwise(value: str, limit: int) -> str:
    if len(value) <= limit:
        return value

    cut = value[:limit]

    if " " in cut:
        word_cut = cut.rsplit(" ", 1)[0].rstrip()
        if word_cut:
            return word_cut

    return cut.rstrip()


def split_feature(value: str) -> str:
    return normalize_text(value).replace("|", "/")


def price_text(value: str) -> str:
    raw = value.strip()

    if not raw:
        return ""

    try:
        amount = Decimal(raw)
    except (InvalidOperation, ValueError):
        return ""

    if not amount.is_finite() or amount < MIN_PRICE or amount > MAX_PRICE:
        return ""

    return f"{amount.quantize(Decimal('0.01')):.2f}"


def dimension_text(value: str) -> str | None:
    raw = value.strip()

    if not raw:
        return None

    try:
        amount = Decimal(raw)
    except (InvalidOperation, ValueError):
        return None

    if not amount.is_finite() or amount < 0 or amount > Decimal("9999.99"):
        return None

    # The import column is numeric(6, 2), so round to the stored precision.
    text = f"{amount.quantize(Decimal('0.01')).normalize():f}"

    return "0" if text == "0" else text


def clean_image_url(value: str) -> str | None:
    raw = html.unescape(value.strip())

    if not raw:
        return None

    raw = "".join(character for character in raw if ord(character) >= 32).strip()

    if not raw:
        return None

    try:
        parsed = urlparse(raw)
    except ValueError:
        return None

    if parsed.scheme.lower() != "https" or not parsed.netloc:
        return None

    return raw


def image_urls(row: dict[str, str]) -> tuple[list[str], int]:
    seen: set[str] = set()
    urls: list[str] = []
    duplicates = 0

    for column in (
        "Main Product Image",
        "Product Image 1",
        "Product Image 2",
        "Product Image 3",
    ):
        url = clean_image_url(row.get(column, ""))

        if not url:
            continue

        if url in seen:
            duplicates += 1
            continue

        seen.add(url)
        urls.append(url)

    return urls[:4], duplicates


def resolve_category(row: dict[str, str], display_name: str) -> str:
    category = normalize_text(row.get("Category", ""))
    subcategory = normalize_text(row.get("Subcategory", ""))
    mapped = CATEGORY_MAP.get((category, subcategory))

    if mapped is None:
        return ""

    if isinstance(mapped, tuple):
        default_slug, end_slug = mapped
        upper_name = display_name.upper()

        if "END" in upper_name and "COFFEE" not in upper_name:
            return end_slug

        return default_slug

    return mapped


def member_sentence(row: dict[str, str]) -> str:
    pieces: list[str] = []

    for index in range(1, 11):
        item = normalize_text(row.get(f"Member Item {index}", ""))
        quantity = normalize_text(row.get(f"Member Item Quantity {index}", ""))

        if item:
            pieces.append(f"{item} x {quantity or '1'}")

    if not pieces:
        return ""

    return f"Includes: {', '.join(pieces)}."


def build_description(row: dict[str, str]) -> tuple[str, str]:
    romance = normalize_text(row.get("Product Romance", ""))
    short = normalize_text(row.get("Description", ""))

    if romance:
        description = romance
        source = "romance"
    elif short:
        description = sentence_case(short)
        source = "description"
    else:
        description = ""
        source = "none"

    if normalize_text(row.get("Type", "")).lower() == "kit":
        sentence = member_sentence(row)

        if sentence:
            description = f"{description} {sentence}".strip()

    return truncate_wordwise(description, MAX_DESCRIPTION), source


def build_key_features(row: dict[str, str]) -> tuple[str, int]:
    features: list[str] = []
    truncated = 0

    for index in range(1, 5):
        feature = split_feature(row.get(f"Key Feature #{index}", ""))

        if not feature:
            continue

        shortened = truncate_wordwise(feature, MAX_KEY_FEATURE)

        if shortened != feature:
            truncated += 1

        features.append(shortened)

    return "|".join(features), truncated


def convert_row(row: dict[str, str]) -> dict[str, str]:
    display_name = normalize_text(row.get("Display Name", ""))
    sku = (row.get("Name") or "").strip()
    width = dimension_text(row.get("Item Width", ""))
    depth = dimension_text(row.get("Item Length", ""))
    height = dimension_text(row.get("Item Height", ""))
    urls, _ = image_urls(row)
    features, _ = build_key_features(row)
    description, _ = build_description(row)
    material = normalize_text(row.get("Material", "")) or normalize_text(
        row.get("Fabric/Finish", "")
    )
    assembly = normalize_text(row.get("Assembly Required", "")).lower()

    return {
        "sku": sku,
        "name": readable_name(display_name) or sku,
        "category_slug": resolve_category(row, display_name),
        "colour": normalize_text(row.get("Color", "")),
        "material": material,
        "width_in": width or "",
        "depth_in": depth or "",
        "height_in": height or "",
        "dimensions_text": (
            f"{width}W x {depth}D x {height}H in"
            if width is not None and depth is not None and height is not None
            else ""
        ),
        "description": description,
        "price": price_text(row.get("Price", "")),
        "key_features": features,
        "style": normalize_text(row.get("Style", "")),
        "assembly_required": assembly if assembly in {"yes", "no"} else "",
        "image_urls": "|".join(urls),
    }


def abbreviation_tokens(name: str) -> list[str]:
    tokens = re.findall(r"(?<![A-Za-z0-9])[A-Z]{1,6}(?![A-Za-z0-9])", name)
    return sorted({token for token in tokens if token in ABBREVIATIONS})


def select_batches(rows: list[dict[str, str]]) -> list[list[dict[str, str]]]:
    header_size = len(",".join(IMPORT_COLUMNS)) + 2
    batches: list[list[dict[str, str]]] = []
    current: list[dict[str, str]] = []
    current_bytes = header_size

    for row in rows:
        buffer = io.StringIO()
        csv.writer(buffer, lineterminator="\r\n").writerow(
            [row[column] for column in IMPORT_COLUMNS]
        )
        row_bytes = len(buffer.getvalue().encode("utf-8"))

        if current and (
            len(current) >= MAX_ROWS_PER_FILE
            or current_bytes + row_bytes > MAX_BYTES_PER_FILE
        ):
            batches.append(current)
            current = []
            current_bytes = header_size

        current.append(row)
        current_bytes += row_bytes

    if current:
        batches.append(current)

    return batches


def write_batches(
    rows: list[dict[str, str]], output_dir: Path
) -> list[Path]:
    output_dir.mkdir(parents=True, exist_ok=True)

    for stale in output_dir.glob("global-import-*.csv"):
        stale.unlink()

    paths: list[Path] = []

    for index, batch in enumerate(select_batches(rows), start=1):
        path = output_dir / f"global-import-{index:02d}.csv"

        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=IMPORT_COLUMNS)
            writer.writeheader()
            writer.writerows(batch)

        size = path.stat().st_size

        if size > MAX_BYTES_PER_FILE:
            raise SystemExit(
                f"{path.name} is {size} bytes, over the 4 MB limit."
            )
        if len(batch) > MAX_ROWS_PER_FILE:
            raise SystemExit(
                f"{path.name} has {len(batch)} rows, over the 900 row limit."
            )

        paths.append(path)

    return paths


def table(counter: Counter[str], header: str, empty: str = "None.") -> list[str]:
    if not counter:
        return [empty, ""]

    lines = [f"| {header} | Rows |", "| --- | --- |"]

    for key, value in sorted(counter.items(), key=lambda item: (-item[1], item[0])):
        lines.append(f"| {key or '(blank)'} | {value} |")

    lines.append("")
    return lines


def write_report(
    source: Path,
    rows_in: int,
    converted: list[dict[str, str]],
    skipped: list[dict[str, str]],
    output_paths: list[Path],
    stats: dict[str, object],
    report_path: Path,
) -> None:
    category_counts = Counter(row["category_slug"] for row in converted)
    pair_counts = Counter(
        (
            normalize_text(row.get("Category", "")),
            normalize_text(row.get("Subcategory", "")),
        )
        for row in stats["source_rows"]
    )
    mapping_rows = []

    for pair, count in sorted(pair_counts.items(), key=lambda item: (-item[1], item[0])):
        mapped = CATEGORY_MAP.get(pair)
        mapping_rows.append((pair, count, mapped))

    lines: list[str] = [
        f"# Global CSV conversion report - {datetime.now().date().isoformat()}",
        "",
        f"Source: `{source.name}` (git-ignored).",
        "Output files:",
        "",
    ]

    for path in output_paths:
        lines.append(f"- `{path.name}` ({path.stat().st_size:,} bytes)")

    lines.extend(
        [
            "",
            "> No supplier data is committed. This file is a local review aid.",
            "",
            "## Counts",
            "",
            "| Metric | Value |",
            "| --- | --- |",
            f"| Rows in source | {rows_in} |",
            f"| Converted rows | {len(converted)} |",
            f"| Skipped rows | {len(skipped)} |",
            f"| Rows without a price | {stats['without_price']} |",
            f"| Rows with no https image | {stats['without_image']} |",
            f"| Rows without a category | {stats['without_category']} |",
            f"| Rows keeping an abbreviation | {len(stats['abbreviation_rows'])} |",
            f"| Key features shortened to 200 chars | {stats['truncated_features']} |",
            f"| Descriptions shortened to 5000 chars | {stats['truncated_descriptions']} |",
            f"| Kit rows with a member sentence | {stats['kit_rows']} |",
            f"| Rows with all three dimensions | {stats['all_dimensions']} |",
            f"| Rows with partial dimensions | {stats['partial_dimensions']} |",
            f"| Rows with no dimensions | {stats['no_dimensions']} |",
            f"| Rows with dimensions_text | {stats['text_dimensions']} |",
            f"| Duplicate image cells removed | {stats['duplicate_images']} |",
            "",
            "Dimensions use Item Width, Item Length (depth) and Item Height in",
            "inches. The source has no unit column; the ranges (0 to 120) match",
            "furniture inches and the import expects inches.",
            "",
            "## Category mapping",
            "",
            "| Category | Subcategory | Rows | Import slug |",
            "| --- | --- | --- | --- |",
        ]
    )

    for (category, subcategory), count, mapped in mapping_rows:
        if mapped is None:
            slug = "(unmapped)"
        elif isinstance(mapped, tuple):
            slug = " / ".join(mapped)
        else:
            slug = mapped

        lines.append(f"| {category or '(blank)'} | {subcategory or '(blank)'} | {count} | {slug} |")

    lines.extend(["", "## Converted rows per category slug", ""])
    lines.extend(table(category_counts, "Category slug"))

    unmapped = [
        (pair, count)
        for pair, count, mapped in mapping_rows
        if mapped is None
    ]

    lines.extend(["## Unmapped Category/Subcategory pairs", ""])

    if unmapped:
        lines.extend(["| Category | Subcategory | Rows |", "| --- | --- | --- |"])

        for (category, subcategory), count in unmapped:
            lines.append(f"| {category or '(blank)'} | {subcategory or '(blank)'} | {count} |")

        lines.append("")
    else:
        lines.extend(["None.", ""])

    lines.extend(["## Abbreviations kept in names", ""])
    abbreviation_counts: Counter[str] = Counter()

    for tokens in stats["abbreviation_rows"]:
        for token in set(tokens):
            abbreviation_counts[token] += 1

    lines.extend(table(abbreviation_counts, "Abbreviation"))
    lines.extend(
        [
            "## Skipped rows",
            "",
        ]
    )

    if skipped:
        lines.extend(["| Row | Name | Reason |", "| --- | --- | --- |"])

        for row in skipped:
            lines.append(f"| {row['row']} | {row['name']} | {row['reason']} |")

        lines.append("")
    else:
        lines.extend(["None.", ""])

    lines.extend(
        [
            "## 10 sample converted rows",
            "",
            "| Sample | SKU | Name | Category | Price | Description (120 chars) |",
            "| --- | --- | --- | --- | --- | --- |",
        ]
    )

    for index, row in enumerate(converted[:10], start=1):
        description = row["description"][:120].replace("|", "/")
        lines.append(
            f"| {index} | {row['sku']} | {row['name']} | "
            f"{row['category_slug'] or '(blank)'} | {row['price'] or '(blank)'} | "
            f"{description} |"
        )

    lines.extend(
        [
            "",
            "## Notes",
            "",
            "- Prices are dollars rounded to two decimals; missing or invalid",
            "  prices are blank.",
            "- Pending image URLs are https only, de-duplicated and capped at 4.",
            "- Product Information Link (Dropbox) is ignored.",
            "- Curly quotes, mojibake punctuation, HTML, control characters,",
            "  stray backticks and double apostrophes are cleaned. Legitimate",
            "  accents are kept.",
            "- `W/` becomes With, `W/O` becomes Without and a standalone W becomes",
            "  With. Other uncertain abbreviations stay uppercase.",
            "",
        ]
    )

    report_path.write_text("\n".join(lines), encoding="utf-8")


def convert_rows(
    source_rows: list[dict[str, str]],
) -> tuple[list[dict[str, str]], list[dict[str, str]], dict[str, object]]:
    converted: list[dict[str, str]] = []
    skipped: list[dict[str, str]] = []
    seen_skus: set[str] = set()
    stats: dict[str, object] = {
        "source_rows": source_rows,
        "without_price": 0,
        "without_image": 0,
        "without_category": 0,
        "abbreviation_rows": [],
        "truncated_features": 0,
        "truncated_descriptions": 0,
        "kit_rows": 0,
        "all_dimensions": 0,
        "partial_dimensions": 0,
        "no_dimensions": 0,
        "text_dimensions": 0,
        "duplicate_images": 0,
    }
    abbreviation_rows: list[list[str]] = []

    for index, row in enumerate(source_rows, start=2):
        name = (row.get("Name") or "").strip()

        if not name:
            skipped.append({"row": index, "name": "", "reason": "empty Name"})
            continue

        normalized_sku = name.lower()

        if normalized_sku in seen_skus:
            skipped.append(
                {"row": index, "name": name, "reason": "duplicate Name"}
            )
            continue

        seen_skus.add(normalized_sku)
        converted_row = convert_row(row)
        converted.append(converted_row)

        if not converted_row["price"]:
            stats["without_price"] += 1
        if not converted_row["image_urls"]:
            stats["without_image"] += 1
        if not converted_row["category_slug"]:
            stats["without_category"] += 1

        tokens = abbreviation_tokens(converted_row["name"])

        if tokens:
            abbreviation_rows.append(tokens)

        _, truncated_count = build_key_features(row)
        stats["truncated_features"] += truncated_count

        description, _ = build_description(row)
        if len(description) >= MAX_DESCRIPTION:
            stats["truncated_descriptions"] += 1

        if normalize_text(row.get("Type", "")).lower() == "kit" and member_sentence(row):
            stats["kit_rows"] += 1

        width = dimension_text(row.get("Item Width", ""))
        depth = dimension_text(row.get("Item Length", ""))
        height = dimension_text(row.get("Item Height", ""))
        count = sum(value is not None for value in (width, depth, height))

        if count == 3:
            stats["all_dimensions"] += 1
        elif count == 0:
            stats["no_dimensions"] += 1
        else:
            stats["partial_dimensions"] += 1

        if converted_row["dimensions_text"]:
            stats["text_dimensions"] += 1

        _, duplicates = image_urls(row)
        stats["duplicate_images"] += duplicates

    stats["abbreviation_rows"] = abbreviation_rows

    return converted, skipped, stats


def convert(
    source: Path, output_dir: Path
) -> tuple[list[dict[str, str]], list[dict[str, str]], dict[str, object]]:
    with source.open("r", encoding="utf-8-sig", newline="") as handle:
        source_rows = list(csv.DictReader(handle))

    return convert_rows(source_rows)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Convert the Global Furniture warehouse CSV for import."
    )
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    args = parser.parse_args()

    source = args.input.resolve()
    output_dir = args.output_dir.resolve()
    allowed_root = (REPO_ROOT / "_originals" / "catalog").resolve()

    if not source.is_file():
        print(f"Input CSV not found: {source}", file=sys.stderr)
        return 2

    if allowed_root not in output_dir.parents and output_dir != allowed_root:
        print("Refusing to write outside _originals/catalog/.", file=sys.stderr)
        return 2

    converted, skipped, stats = convert(source, output_dir)
    output_paths = write_batches(converted, output_dir)
    report_path = output_dir / "conversion-report.md"
    write_report(source, len(stats["source_rows"]), converted, skipped, output_paths, stats, report_path)

    print(f"Read {len(stats['source_rows'])} rows from {source}")
    print(f"Converted {len(converted)} rows; skipped {len(skipped)}.")
    print(f"Wrote {len(output_paths)} CSV file(s) and {report_path.name}.")
    print(f"Rows without price: {stats['without_price']}.")
    print(f"Rows without image: {stats['without_image']}.")
    print(f"Rows without category: {stats['without_category']}.")
    print(f"Rows keeping an abbreviation: {len(stats['abbreviation_rows'])}.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
