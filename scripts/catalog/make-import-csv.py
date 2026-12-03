#!/usr/bin/env python3
"""Turn the I1 parsed supplier CSV into the product import CSV plus a review file.

Input lives under _originals/catalog/ and is git-ignored. The script writes only
to _originals/catalog/. It never touches the database and contains no supplier
rows, SKUs, prices or images.

Run:

    python scripts/catalog/make-import-csv.py
    python scripts/catalog/make-import-csv.py --date 2026-12-03
"""

from __future__ import annotations

import argparse
import csv
import re
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CATALOG_DIR = REPO_ROOT / "_originals" / "catalog"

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
]

UNEXPANDED_TYPE_TOKENS = {
    "RECL",
    "CNTR",
    "C.HT",
    "C.CHR",
    "C.CHAIR",
    "CON",
    "FP",
    "TVS",
    "BRDG",
    "EXE.",
    "W/DESK",
    "C/DESK",
    "LAF",
    "RAF",
    "L",
}

# The I1 parser leaves these combinations unmapped. Choose the closest existing
# top-level room category; no category is ever created here.
PIECE_FALLBACK_CATEGORY = {
    "ACCENT BENCH": "living-room",
    "S.BENCH": "living-room",
    "SHOE CABINET": "bedroom",
    "ACCENT CABINET": "living-room",
    "CON TBL": "living-room",
    "CONSOLE": "living-room",
}

ROOM_FALLBACK_CATEGORY = {
    "BEDROOM": "bedroom",
    "DINING ROOM": "dining-room",
    "ENTRYWAY & DECOR": "rugs-and-decor",
    "HOME OFFICE": "office",
    "LIVING ROOM": "living-room",
}


def collapse(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def upper_collapse(value: str) -> str:
    return collapse(value).upper()


def title_case(value: str) -> str:
    if not value:
        return ""
    return collapse(value.title())


def unexpanded_tokens(piece_type: str) -> list[str]:
    upper = upper_collapse(piece_type)
    return [
        token
        for token in sorted(UNEXPANDED_TYPE_TOKENS)
        if re.search(rf"\b{re.escape(token)}\b", upper)
    ]


def choose_category(row: dict) -> tuple[str, str | None]:
    mapped = (row.get("category_slug") or "").strip()

    if mapped:
        return mapped, None

    piece = upper_collapse(row.get("piece_type_raw") or "")
    room = upper_collapse(row.get("room_heading") or "")

    if piece in PIECE_FALLBACK_CATEGORY:
        return PIECE_FALLBACK_CATEGORY[piece], "piece rule"

    if room in ROOM_FALLBACK_CATEGORY:
        return ROOM_FALLBACK_CATEGORY[room], "room rule"

    return "", "unmapped"


def find_parsed_csv(date_stamp: str | None) -> Path:
    if date_stamp:
        candidate = CATALOG_DIR / f"parsed-{date_stamp}.csv"

        if not candidate.is_file():
            raise SystemExit(f"Parsed CSV not found: {candidate}")

        return candidate

    candidates = sorted(
        path
        for path in CATALOG_DIR.glob("parsed-*.csv")
        if re.fullmatch(r"parsed-\d{4}-\d{2}-\d{2}\.csv", path.name)
    )

    if not candidates:
        raise SystemExit(
            "No parsed-<yyyy-mm-dd>.csv files found under _originals/catalog/."
        )

    return candidates[-1]


def date_from_path(path: Path) -> str:
    match = re.fullmatch(r"parsed-(\d{4}-\d{2}-\d{2})\.csv", path.name)

    if match:
        return match.group(1)

    return datetime.now().date().isoformat()


def build_import_rows(
    parsed_rows: list[dict],
) -> tuple[list[dict], list[dict]]:
    import_rows: list[dict] = []
    rule_rows: list[dict] = []

    for row in parsed_rows:
        sku = (row.get("sku") or "").strip()
        name = (row.get("display_name") or "").strip()

        if not name:
            name = title_case(
                f"{row.get('colour') or ''} {row.get('piece_type') or ''}"
            )

        category_slug, rule = choose_category(row)

        if rule:
            rule_rows.append(
                {
                    "sku": sku,
                    "name": name,
                    "piece_type_raw": row.get("piece_type_raw") or "",
                    "room_heading": row.get("room_heading") or "",
                    "category_slug": category_slug,
                    "rule": rule,
                }
            )

        height = (row.get("height_in") or "").strip()
        dimensions_text = ""

        if not height:
            dimensions_text = (row.get("dimension_raw") or "").strip()

        import_rows.append(
            {
                "sku": sku,
                "name": name,
                "category_slug": category_slug,
                "colour": (row.get("colour") or "").strip(),
                "material": "",
                "width_in": (row.get("width_in") or "").strip(),
                "depth_in": (row.get("depth_in") or "").strip(),
                "height_in": height,
                "dimensions_text": dimensions_text,
            }
        )

    return import_rows, rule_rows


def write_import_csv(rows: list[dict], output_path: Path) -> None:
    with output_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=IMPORT_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)


def count_table(title: str, counter: Counter) -> list[str]:
    lines = [f"### {title}", ""]

    if not counter:
        lines.extend(["None.", ""])
        return lines

    lines.extend(["| Key | Rows |", "| --- | --- |"])

    for key, value in sorted(
        counter.items(), key=lambda item: (-item[1], item[0])
    ):
        lines.append(f"| {key or '(empty)'} | {value} |")

    lines.append("")
    return lines


def write_review(
    parsed_rows: list[dict],
    import_rows: list[dict],
    rule_rows: list[dict],
    output_path: Path,
    source_name: str,
    csv_name: str,
) -> None:
    category_counts = Counter(row["category_slug"] for row in import_rows)
    missing_height = [
        row for row in import_rows if not row["height_in"]
    ]
    with_dimensions_text = [
        row
        for row in import_rows
        if not row["height_in"] and row["dimensions_text"]
    ]
    piece_type_by_sku = {
        (row.get("sku") or "").strip(): row.get("piece_type_raw") or ""
        for row in parsed_rows
    }
    unexpanded_rows = []

    for row in import_rows:
        tokens = sorted(
            set(unexpanded_tokens(piece_type_by_sku.get(row["sku"], "")))
        )

        if tokens:
            unexpanded_rows.append(
                {
                    "sku": row["sku"],
                    "name": row["name"],
                    "tokens": tokens,
                }
            )

    name_groups: dict[str, list[str]] = {}
    for row in import_rows:
        name_groups.setdefault(row["name"], []).append(row["sku"])
    duplicate_names = {
        name: skus for name, skus in name_groups.items() if len(skus) > 1
    }
    unmapped = [row for row in rule_rows if row["rule"] == "unmapped"]

    lines: list[str] = [
        f"# Product import review - {datetime.now().date().isoformat()}",
        "",
        f"Source: `{source_name}` (git-ignored).",
        f"Import CSV: `{csv_name}` (git-ignored).",
        "",
        "> No supplier data is committed. This file is a local review aid.",
        "",
        "## Counts",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Parsed rows | {len(parsed_rows)} |",
        f"| Import rows | {len(import_rows)} |",
        f"| Rows with a category | {sum(1 for row in import_rows if row['category_slug'])} |",
        f"| Rows chosen by a fallback rule | {len(rule_rows)} |",
        f"| Rows left uncategorised | {len(unmapped)} |",
        f"| Rows missing height | {len(missing_height)} |",
        f"| Rows keeping dimensions_text | {len(with_dimensions_text)} |",
        f"| Rows with an unexpanded abbreviation | {len(unexpanded_rows)} |",
        f"| Duplicate name groups | {len(duplicate_names)} |",
        "",
    ]

    lines.extend(count_table("Rows per category", category_counts))

    lines.extend(
        [
            "## Category chosen by rule - owner to confirm",
            "",
            "The I1 parser left these combinations unmapped. No categories were created.",
            "",
        ]
    )

    if rule_rows:
        lines.extend(
            [
                "| SKU | Piece type | Room | Chosen category | Rule |",
                "| --- | --- | --- | --- | --- |",
            ]
        )

        for row in sorted(
            rule_rows, key=lambda item: (item["category_slug"], item["sku"])
        ):
            lines.append(
                f"| {row['sku']} | {row['piece_type_raw']} | "
                f"{row['room_heading']} | {row['category_slug'] or 'UNMAPPED'} | "
                f"{row['rule']} |"
            )

        lines.append("")
    else:
        lines.extend(["None.", ""])

    lines.extend(
        [
            "## Unexpanded abbreviations kept in the name",
            "",
            "These names keep the piece type as written in Title Case. The owner",
            "can rename them in the admin later.",
            "",
        ]
    )

    if unexpanded_rows:
        lines.extend(
            [
                "| SKU | Name | Unexpanded tokens |",
                "| --- | --- | --- |",
            ]
        )

        for row in unexpanded_rows:
            lines.append(
                f"| {row['sku']} | {row['name']} | "
                f"{', '.join(row['tokens'])} |"
            )

        lines.append("")
    else:
        lines.extend(["None.", ""])

    lines.extend(
        [
            "## Duplicate names (expected)",
            "",
            "Many products share a display name. The SKU distinguishes them.",
            "",
        ]
    )

    if duplicate_names:
        lines.extend(
            ["| Name | Rows | SKUs |", "| --- | --- | --- |"]
        )

        for name, skus in sorted(
            duplicate_names.items(), key=lambda item: (-len(item[1]), item[0])
        ):
            lines.append(
                f"| {name} | {len(skus)} | {', '.join(sorted(skus))} |"
            )

        lines.append("")
    else:
        lines.extend(["None.", ""])

    lines.extend(
        [
            "## Rows without a parsed height",
            "",
            "The original dimension string is kept in dimensions_text. The API has",
            "no specs/attributes field, so it warns and skips that column.",
            "",
        ]
    )

    if with_dimensions_text:
        lines.extend(
            [
                "| SKU | Width | Depth | Dimensions text |",
                "| --- | --- | --- | --- |",
            ]
        )

        for row in with_dimensions_text:
            lines.append(
                f"| {row['sku']} | {row['width_in']} | {row['depth_in']} | "
                f"{row['dimensions_text']} |"
            )

        lines.append("")
    else:
        lines.extend(["None.", ""])

    output_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Build the product import CSV from the I1 parsed CSV."
    )
    parser.add_argument(
        "--date",
        help="Date stamp of the parsed CSV, for example 2026-12-03.",
    )
    args = parser.parse_args()

    catalog_dir = CATALOG_DIR.resolve()

    if catalog_dir != (REPO_ROOT / "_originals" / "catalog").resolve():
        print(
            "Refusing to write outside _originals/catalog/.",
            file=sys.stderr,
        )
        return 2

    parsed_path = find_parsed_csv(args.date).resolve()
    date_stamp = date_from_path(parsed_path)
    import_path = catalog_dir / f"import-{date_stamp}.csv"
    review_path = catalog_dir / f"import-{date_stamp}-review.md"

    with parsed_path.open("r", encoding="utf-8-sig", newline="") as handle:
        parsed_rows = list(csv.DictReader(handle))

    import_rows, rule_rows = build_import_rows(parsed_rows)

    write_import_csv(import_rows, import_path)
    write_review(
        parsed_rows,
        import_rows,
        rule_rows,
        review_path,
        parsed_path.name,
        import_path.name,
    )

    print(f"Read {len(parsed_rows)} parsed rows from {parsed_path}")
    print(f"Wrote {len(import_rows)} import rows to {import_path}")
    print(f"Wrote review to {review_path}")
    print("No images, prices, stock, descriptions or collection data imported.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
