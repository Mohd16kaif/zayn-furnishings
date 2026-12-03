#!/usr/bin/env python3
"""Extract product rows from the supplier catalog PDF into reviewable CSV.

The PDF is read-only input. No images are extracted. Output is written only to
_originals/catalog/, which is git-ignored. Run:

    python scripts/catalog/parse-supplier-pdf.py <path-to.pdf>

The script contains no supplier rows, SKUs, descriptions, prices or images.
"""

from __future__ import annotations

import csv
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import pdfplumber

REPO_ROOT = Path(__file__).resolve().parents[2]
OUTPUT_DIR = REPO_ROOT / "_originals" / "catalog"

DATE_RE = re.compile(r"^\d{2}/\d{2}/\d{2}$")
HEADING_RE = re.compile(r"^(20\d{2}(?:-\d)?)\s*\|\s*(.+)$")
HEADER_TOKENS = {
    "IMAGE",
    "SKU",
    "PRODUCT",
    "SHORT",
    "DESCRIPTION",
    "EST.",
    "DATE",
    "QTY",
}
COL_SKU_MAX = 155.0
COL_PRODUCT_MAX = 374.0
COL_DESCRIPTION_MAX = 478.0

TYPE_PHRASES = {
    "NS": "NIGHTSTAND",
    "DR": "DRESSER",
    "CH": "CHEST",
    "SIDE CHR": "SIDE CHAIR",
    "ACC CHR": "ACCENT CHAIR",
    "ACCENT CHR": "ACCENT CHAIR",
    "SWVL ACC CHR": "SWIVEL ACCENT CHAIR",
    "SWVL ACCENT CHR": "SWIVEL ACCENT CHAIR",
    "SWVL ACCENT CHAIR": "SWIVEL ACCENT CHAIR",
    "ACCENT SWIVEL CHAIR": "SWIVEL ACCENT CHAIR",
    "S.CHR": "SIDE CHAIR",
    "COFF TBL": "COFFEE TABLE",
    "COF.TBL": "COFFEE TABLE",
    "3 PC COFF TBL SET": "3 PC COFFEE TABLE SET",
    "LIFT TOP COF TBL": "LIFT TOP COFFEE TABLE",
    "END TBL": "END TABLE",
    "D.TBL": "DINING TABLE",
    "D.TABLE": "DINING TABLE",
    "DINING TBL": "DINING TABLE",
    "NESTING TBL": "NESTING TABLE",
    "SWVL BAR CHR": "SWIVEL BAR CHAIR",
    "SWVL CNTR CHR": "SWIVEL CNTR CHAIR",
    "C.HT CHR": "C.HT CHAIR",
    "BKSHLF BRDG": "BOOKSHELF BRDG",
}

TYPE_TOKENS = {
    "CHR": "CHAIR",
    "TBL": "TABLE",
    "COF": "COFFEE",
    "SWVL": "SWIVEL",
    "ACC": "ACCENT",
    "PWR": "POWER",
    "RCLNR": "RECLINER",
    "LS": "LOVESEAT",
    "SF": "SOFA",
    "BKSHLF": "BOOKSHELF",
}

COLOUR_PHRASES = {
    "BLK": "BLACK",
    "WHT": "WHITE",
    "GRY": "GREY",
    "BRN": "BROWN",
    "BRW": "BROWN",
    "BRWN": "BROWN",
    "GLD": "GOLD",
    "MNG": "MANGO",
    "GRGE": "GREIGE",
    "CRM": "CREAM",
    "IVR": "IVORY",
    "CHAR": "CHARCOAL",
    "COF": "COFFEE",
    "MBL": "MARBLE",
    "WLN": "WALNUT",
    "WLUT": "WALNUT",
    "WTHR": "WEATHERED",
    "H.GLOSS": "HIGH GLOSS",
    "CHOC": "CHOCOLATE",
    "NATURL": "NATURAL",
    "NATURA.": "NATURAL",
    "NTRL.": "NATURAL",
    "BURN.": "BURNISHED",
    "BURN.BLK": "BURNISHED BLACK",
    "BURNBK": "BURNISHED BLACK",
    "BURNISHED BLK": "BURNISHED BLACK",
}

COLOUR_TOKEN_MAP = {
    "BLK": "BLACK",
    "WHT": "WHITE",
    "GRY": "GREY",
    "BRN": "BROWN",
    "BRW": "BROWN",
    "BRWN": "BROWN",
    "GLD": "GOLD",
    "MNG": "MANGO",
    "GRGE": "GREIGE",
    "CRM": "CREAM",
    "IVR": "IVORY",
    "CHAR": "CHARCOAL",
    "COF": "COFFEE",
    "MBL": "MARBLE",
    "WLN": "WALNUT",
    "WLUT": "WALNUT",
    "WTHR": "WEATHERED",
    "CHOC": "CHOCOLATE",
    "NATURL": "NATURAL",
    "NATURA.": "NATURAL",
    "NTRL.": "NATURAL",
    "BURN.": "BURNISHED",
}

EXPANDED_TYPE_ABBREVIATIONS = {
    "NS": "NIGHTSTAND",
    "DR": "DRESSER",
    "CH": "CHEST",
    "CHR": "CHAIR",
    "TBL": "TABLE",
    "COF": "COFFEE",
    "SWVL": "SWIVEL",
    "ACC": "ACCENT",
    "PWR": "POWER",
    "RCLNR": "RECLINER",
    "LS": "LOVESEAT",
    "SF": "SOFA",
    "BKSHLF": "BOOKSHELF",
    "S.": "SIDE",
    "D.": "DINING",
}

EXPANDED_COLOUR_ABBREVIATIONS = {
    "BLK": "BLACK",
    "WHT": "WHITE",
    "GRY": "GREY",
    "BRN/BRW/BRWN": "BROWN",
    "GLD": "GOLD",
    "MNG": "MANGO",
    "GRGE": "GREIGE",
    "CRM": "CREAM",
    "IVR": "IVORY",
    "CHAR": "CHARCOAL",
    "COF": "COFFEE",
    "MBL": "MARBLE",
    "WLN/WLUT": "WALNUT",
    "WTHR": "WEATHERED",
    "H.GLOSS": "HIGH GLOSS",
    "CHOC": "CHOCOLATE",
    "NATURL/NATURA./NTRL.": "NATURAL",
    "BURN./BURNBK": "BURNISHED",
}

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

UNEXPANDED_COLOUR_TOKENS = {
    "BTTRSCTH",
    "DSTBRN",
    "DIST",
    "SLT",
    "SHSHM",
    "D.",
    "SMOKEY",
}


def collapse(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def upper_collapse(value: str) -> str:
    return collapse(value).upper()


def line_groups(words: list[dict], tolerance: float = 2.0) -> list[dict]:
    lines: list[dict] = []

    for word in sorted(words, key=lambda item: (item["top"], item["x0"])):
        for line in lines:
            if abs(line["top"] - word["top"]) <= tolerance:
                line["words"].append(word)
                break
        else:
            lines.append({"top": word["top"], "words": [word]})

    for line in lines:
        line["words"].sort(key=lambda item: item["x0"])
        line["text"] = collapse(
            " ".join(item["text"] for item in line["words"])
        )

    return lines


def page_meta(page) -> tuple[list[float], float | None, list[dict]]:
    lines = line_groups(page.extract_words())
    excluded_tops: list[float] = []
    footer_top: float | None = None
    headings: list[dict] = []

    for line in lines:
        text = line["text"].strip()

        if (
            "file:///" in text
            or text.startswith("Source:")
            or "Coaster Product Master export" in text
            or "Component/carton records" in text
        ):
            footer_top = (
                line["top"]
                if footer_top is None
                else min(footer_top, line["top"])
            )

        heading = HEADING_RE.match(text)

        if heading:
            headings.append(
                {
                    "top": line["top"],
                    "collection": heading.group(1),
                    "room": heading.group(2).strip(),
                }
            )
            excluded_tops.append(line["top"])

        if len(set(text.split()) & HEADER_TOKENS) >= 2:
            excluded_tops.append(line["top"])

    if footer_top is not None:
        excluded_tops.append(footer_top)

    return excluded_tops, footer_top, headings


def extract_rows(pdf_path: Path) -> tuple[list[dict], int, list[dict]]:
    rows: list[dict] = []
    headings: list[dict] = []
    layout_notes: list[dict] = []
    footer_pages: list[int] = []
    pages = 0

    with pdfplumber.open(str(pdf_path)) as pdf:
        pages = len(pdf.pages)
        header_positions: dict[int, dict[str, float]] = {}

        for page_index, page in enumerate(pdf.pages):
            page_number = page_index + 1
            excluded_tops, footer_top, page_headings = page_meta(page)

            for heading in page_headings:
                headings.append(
                    {
                        "page": page_number,
                        "top": heading["top"],
                        "collection": heading["collection"],
                        "room": heading["room"],
                    }
                )

            if len(page_headings) > 1:
                layout_notes.append(
                    {
                        "page": page_number,
                        "note": f"{len(page_headings)} collection/room headings on this page; heading is tracked by vertical position.",
                    }
                )

            words = page.extract_words()
            header_positions[page_number] = {
                word["text"]: round(word["x0"], 1)
                for word in words
                if word["text"] in {"IMAGE", "SKU", "PRODUCT", "SHORT", "EST."}
            }

            column_words = [
                word
                for word in words
                if 25 < word["top"] < page.height - 30
                and word["x0"] >= 105
                and not any(
                    abs(word["top"] - top) <= 2
                    for top in excluded_tops
                )
            ]
            dates = sorted(
                [
                    word
                    for word in column_words
                    if word["x0"] >= COL_DESCRIPTION_MAX
                    and DATE_RE.match(word["text"])
                ],
                key=lambda item: item["top"],
            )

            if footer_top is not None:
                footer_pages.append(page_number)

            for date_index, date_word in enumerate(dates):
                row_top = date_word["top"] - 5
                row_bottom = (
                    dates[date_index + 1]["top"] - 5
                    if date_index + 1 < len(dates)
                    else (
                        footer_top - 2
                        if footer_top is not None
                        else page.height - 30
                    )
                )
                row_words = [
                    word
                    for word in column_words
                    if row_top <= word["top"] < row_bottom
                ]

                def column_text(
                    minimum: float, maximum: float
                ) -> str:
                    selected = sorted(
                        [
                            word
                            for word in row_words
                            if minimum <= word["x0"] < maximum
                        ],
                        key=lambda item: (item["top"], item["x0"]),
                    )

                    return collapse(
                        " ".join(word["text"] for word in selected)
                    )

                sku = column_text(0, COL_SKU_MAX)
                product = column_text(COL_SKU_MAX, COL_PRODUCT_MAX)
                description = column_text(
                    COL_PRODUCT_MAX, COL_DESCRIPTION_MAX
                )
                right = column_text(COL_DESCRIPTION_MAX, float("inf"))
                quantity_match = re.search(
                    r"(\d[\d,]*)\s+incoming", right
                )
                quantity = (
                    int(quantity_match.group(1).replace(",", ""))
                    if quantity_match
                    else None
                )

                rows.append(
                    {
                        "page": page_number,
                        "page_row": date_index + 1,
                        "top": date_word["top"],
                        "sku": sku,
                        "raw_product_text": product,
                        "short_description": description,
                        "estimated_date_raw": date_word["text"],
                        "right_column_text": right,
                        "incoming_quantity": quantity,
                    }
                )

        baseline = header_positions.get(1, {})

        for page_number, positions in header_positions.items():
            if page_number == 1 or not positions:
                continue

            if positions != baseline:
                layout_notes.append(
                    {
                        "page": page_number,
                        "note": "Column header x-position differs slightly from page 1; fixed column bands were used.",
                    }
                )

    if footer_pages:
        layout_notes.append(
            {
                "page": f"{min(footer_pages)}-{max(footer_pages)}",
                "note": "Footer/source line excluded from the last row.",
            }
        )

    headings.sort(key=lambda item: (item["page"], item["top"]))
    heading_index = 0
    current_heading: dict | None = None

    for row in rows:
        while heading_index < len(headings) and (
            headings[heading_index]["page"] < row["page"]
            or (
                headings[heading_index]["page"] == row["page"]
                and headings[heading_index]["top"] <= row["top"]
            )
        ):
            current_heading = headings[heading_index]
            heading_index += 1

        row["collection_code"] = (
            current_heading["collection"] if current_heading else ""
        )
        row["room_heading"] = (
            current_heading["room"] if current_heading else ""
        )

    return rows, pages, layout_notes


def normalize_piece_type(raw: str) -> str:
    value = upper_collapse(raw)

    if value in TYPE_PHRASES:
        return TYPE_PHRASES[value]

    for token, replacement in TYPE_TOKENS.items():
        value = re.sub(rf"\b{re.escape(token)}\b", replacement, value)

    return collapse(value)


def normalize_colour(raw: str) -> str:
    value = upper_collapse(raw)

    if not value:
        return ""

    if value in COLOUR_PHRASES:
        return COLOUR_PHRASES[value]

    for token, replacement in COLOUR_TOKEN_MAP.items():
        value = re.sub(
            rf"\b{re.escape(token)}\b", replacement, value
        )

    return collapse(value)


def title_case(value: str) -> str:
    if not value:
        return ""

    return collapse(value.title())


def display_name(piece_type: str, colour: str) -> str:
    colour_title = title_case(colour)
    type_title = title_case(piece_type)

    if colour_title:
        return f"{colour_title} {type_title}"

    return type_title


def parse_dimensions(raw: str) -> tuple[
    float | None, float | None, float | None, str, list[str]
]:
    text = upper_collapse(raw).replace('"', "")
    text = re.sub(r"H\s*$", "", text).strip()

    if not text:
        return None, None, None, text, ["no dimensions"]

    parts = [
        part.strip()
        for part in re.split(r"\s*X\s*", text)
        if part.strip()
    ]
    values: list[float | None] = []
    notes: list[str] = []

    for part in parts:
        match = re.search(
            r"(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?",
            part,
        )

        if not match:
            values.append(None)
            continue

        values.append(float(match.group(1)))

        if match.group(2):
            notes.append(
                f"range {match.group(1)}-{match.group(2)}"
            )

        if "DIA" in part or re.search(r"D$", part):
            notes.append("diameter")

    if len(parts) == 3:
        width = values[0] if len(values) > 0 else None
        depth = values[1] if len(values) > 1 else None
        height = values[2] if len(values) > 2 else None

        if height is None:
            notes.append("missing height")

        return width, depth, height, text, notes

    if len(parts) == 2 and (
        "DIA" in parts[0] or re.search(r"D$", parts[0])
    ):
        notes.append("diameter / two-part dimension; depth not provided")
        return values[0] if values else None, None, (
            values[1] if len(values) > 1 else None
        ), text, notes

    if len(parts) == 2:
        notes.append(
            "only two dimensions; parsed as width and depth, height missing"
        )
        return values[0] if values else None, (
            values[1] if len(values) > 1 else None
        ), None, text, notes

    notes.append(
        "not a three-part dimension string; parsed first value as width"
    )
    return values[0] if values else None, None, None, text, notes


def category_slug(room: str, piece_type: str) -> str | None:
    room_key = upper_collapse(room)
    type_key = normalize_piece_type(piece_type)
    raw_key = upper_collapse(piece_type)

    if room_key == "BEDROOM":
        if type_key in {"NIGHTSTAND"}:
            return "nightstands"
        if type_key in {"DRESSER", "CHEST"}:
            return "dressers"
        if type_key == "MIRROR":
            return "mirrors"
        if type_key == "VANITY SET":
            return "bedroom-vanities"
        if type_key == "WARDROBE CABINET":
            return "bedroom-storage"
        return None

    if room_key == "DINING ROOM":
        if "CHAIR" in type_key or "CHR" in raw_key:
            if "BAR" in type_key or "CNTR" in type_key:
                return "bar-stools"
            return "dining-chairs"
        if "DINING TABLE" in type_key or "D.TBL" in raw_key or "D.TABLE" in raw_key or "DINING TBL" in raw_key:
            return "dining-tables"
        if "SIDEBOARD" in type_key:
            return "buffets-and-sideboards"
        if "WINE CABINET" in type_key:
            return "bar-furniture"
        if "SWVL BAR" in type_key or "SWVL CNTR" in type_key:
            return "bar-stools"
        return None

    if room_key == "ENTRYWAY & DECOR":
        if "MIRROR" in type_key:
            return "mirrors"
        return None

    if room_key == "HOME OFFICE":
        if "DESK" in type_key:
            return "desks"
        if "BOOKSHELF" in type_key or "BOOKCASE" in type_key:
            return "bookcases"
        return None

    if room_key == "LIVING ROOM":
        if "TV STAND" in type_key or "TVS" in raw_key or "HOME THEATER CON" in type_key:
            return "tv-stands"
        if "ACCENT CHAIR" in type_key or "ACC CHAIR" in type_key or type_key == "CHAIR":
            return "accent-chairs"
        if "ARMLESS CHAIR" in type_key:
            return "modular-seating"
        if "COFFEE TABLE" in type_key or "LIFT TOP" in type_key:
            return "coffee-tables"
        if "END TABLE" in type_key or "SIDE TABLE" in type_key or "NESTING TABLE" in type_key:
            return "end-tables"
        if "SOFA" in type_key and "RECL" not in type_key:
            return "sofas"
        if "LOVESEAT" in type_key and "RECL" not in type_key and "POWER" not in type_key:
            return "loveseats"
        if any(
            token in type_key
            for token in (
                "RECLINER",
                "RECL",
                "DUAL PWR",
                "PWR LIFT",
                "POWER LIFT",
                "PWR ARMLESS",
                "POWER RECLINER",
                "POWER LOVESEAT",
            )
        ):
            return "reclining-furniture"
        if "CORNER" in type_key or "WEDGE" in type_key:
            return "sectionals"
        if raw_key.startswith("LAF ") or raw_key.startswith("RAF "):
            if "CHAIR" in type_key or "CHAISE" in type_key:
                return "sectionals"
            return "reclining-furniture"
        return None

    return None


def unexpanded_notes(raw_type: str, raw_colour: str) -> list[str]:
    notes: list[str] = []

    for token in sorted(UNEXPANDED_TYPE_TOKENS):
        if re.search(rf"\b{re.escape(token)}\b", upper_collapse(raw_type)):
            notes.append(f"unexpanded type abbreviation: {token}")

    for token in sorted(UNEXPANDED_COLOUR_TOKENS):
        if re.search(
            rf"\b{re.escape(token)}\b", upper_collapse(raw_colour)
        ):
            notes.append(f"unexpanded colour abbreviation: {token}")

    return notes


def parse_row(row: dict) -> dict:
    raw = row["raw_product_text"]
    parts = [part.strip() for part in raw.split(",")]
    type_raw = parts[0] if parts else ""
    colour_raw = parts[1] if len(parts) > 1 else ""
    dimension_raw = ", ".join(parts[2:]).strip() if len(parts) > 2 else ""
    type_norm = normalize_piece_type(type_raw)
    colour_norm = normalize_colour(colour_raw)
    width, depth, height, dimension_text, dimension_notes = (
        parse_dimensions(dimension_raw)
    )
    notes: list[str] = []

    if not type_raw:
        notes.append("missing piece type")

    if not colour_raw:
        notes.append("missing colour")

    if not dimension_raw:
        notes.append("missing dimensions")

    notes.extend(dimension_notes)
    notes.extend(unexpanded_notes(type_raw, colour_raw))

    if row["incoming_quantity"] is None:
        notes.append("missing incoming quantity")

    if not row["estimated_date_raw"]:
        notes.append("missing estimated date")

    sku = row["sku"].strip()

    if not sku:
        notes.append("missing SKU")

    if sku and not re.match(r"^[A-Za-z0-9-]+$", sku):
        notes.append("SKU has unexpected characters")

    try:
        estimated_date_iso = datetime.strptime(
            row["estimated_date_raw"], "%m/%d/%y"
        ).date().isoformat()
    except (TypeError, ValueError):
        estimated_date_iso = ""

    set_indicator = bool(
        re.search(
            r"\b(SET|BUNDLE|PC|PCS)\b", upper_collapse(type_raw)
        )
    )

    return {
        **row,
        "sku": sku,
        "piece_type_raw": type_raw,
        "piece_type": type_norm,
        "colour_raw": colour_raw,
        "colour": colour_norm,
        "display_name": display_name(type_norm, colour_norm),
        "width_in": "" if width is None else f"{width:.2f}",
        "depth_in": "" if depth is None else f"{depth:.2f}",
        "height_in": "" if height is None else f"{height:.2f}",
        "dimension_raw": dimension_raw,
        "dimension_notes": "; ".join(dimension_notes),
        "set_indicator": "yes" if set_indicator else "no",
        "category_slug": category_slug(
            row["room_heading"], type_raw
        )
        or "",
        "parse_notes": "; ".join(dict.fromkeys(notes)),
        "estimated_date_iso": estimated_date_iso,
    }


CSV_COLUMNS = [
    "page",
    "page_row",
    "collection_code",
    "room_heading",
    "sku",
    "raw_product_text",
    "short_description",
    "estimated_date_raw",
    "estimated_date_iso",
    "incoming_quantity",
    "piece_type_raw",
    "piece_type",
    "colour_raw",
    "colour",
    "display_name",
    "width_in",
    "depth_in",
    "height_in",
    "dimension_raw",
    "dimension_notes",
    "set_indicator",
    "category_slug",
    "parse_notes",
]


def write_csv(rows: list[dict], output_path: Path) -> None:
    with output_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle, fieldnames=CSV_COLUMNS, extrasaction="ignore"
        )
        writer.writeheader()
        writer.writerows(rows)


def format_count_table(
    title: str, counter: Counter, limit: int | None = None
) -> list[str]:
    lines = [f"### {title}", ""]

    if not counter:
        lines.extend(["None.", ""])
        return lines

    items = sorted(counter.items(), key=lambda item: (-item[1], item[0]))

    if limit is not None:
        items = items[:limit]

    lines.extend(["| Key | Rows |", "| --- | --- |"])

    for key, value in items:
        lines.append(f"| {key} | {value} |")

    lines.append("")

    return lines


def write_summary(
    rows: list[dict],
    pages: int,
    layout_notes: list[dict],
    output_path: Path,
    source_name: str,
    csv_path: Path,
) -> None:
    total = len(rows)
    collection_room = Counter(
        (row["collection_code"], row["room_heading"]) for row in rows
    )
    room_counts = Counter(row["room_heading"] for row in rows)
    type_counts = Counter(row["piece_type_raw"] for row in rows)
    normalized_type_counts = Counter(row["piece_type"] for row in rows)
    sku_counts = Counter(row["sku"] for row in rows if row["sku"])
    duplicate_skus = [
        (sku, count) for sku, count in sku_counts.items() if count > 1
    ]
    missing_sku = [row for row in rows if not row["sku"]]
    missing_type = [row for row in rows if not row["raw_product_text"]]
    missing_dimensions = [
        row for row in rows if not row["dimension_raw"]
    ]
    missing_height = [
        row for row in rows if not row["height_in"]
    ]
    parse_failures = [
        row
        for row in rows
        if not row["raw_product_text"] or not row["piece_type_raw"]
    ]
    rows_with_notes = [row for row in rows if row["parse_notes"]]
    unmapped_counts = Counter(
        (row["room_heading"], row["piece_type_raw"])
        for row in rows
        if not row["category_slug"]
    )
    dates = sorted(
        row["estimated_date_iso"]
        for row in rows
        if row["estimated_date_iso"]
    )
    quantities = [
        row["incoming_quantity"]
        for row in rows
        if row["incoming_quantity"] is not None
    ]
    demand_total = sum(quantities)
    category_counts = Counter(
        row["category_slug"] for row in rows if row["category_slug"]
    )

    lines: list[str] = [
        f"# Supplier catalog parse summary - {datetime.now().date().isoformat()}",
        "",
        f"Source PDF: `{source_name}` (not copied into the repository).",
        "",
        "> Incoming quantity below is supplier incoming, NOT stock.",
        "> No images were extracted from the PDF.",
        "",
        "## Counts",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Pages parsed | {pages} |",
        f"| Total product rows | {total} |",
        f"| Rows with a short description | {sum(1 for row in rows if row['short_description'])} |",
        f"| Rows with a set/bundle indicator | {sum(1 for row in rows if row['set_indicator'] == 'yes')} |",
        f"| Rows with a category mapping | {sum(1 for row in rows if row['category_slug'])} |",
        f"| Unmapped rows | {sum(1 for row in rows if not row['category_slug'])} |",
        f"| Estimated date range | {dates[0] if dates else 'n/a'} to {dates[-1] if dates else 'n/a'} |",
        f"| Supplier incoming total | {demand_total} |",
        "",
    ]

    lines.extend(
        format_count_table(
            "Rows per collection and room", collection_room
        )
    )
    lines.extend(format_count_table("Rows per room", room_counts))
    lines.extend(
        format_count_table(
            "Rows per piece type (raw first segment)", type_counts
        )
    )
    lines.extend(
        format_count_table(
            "Rows per normalized piece type", normalized_type_counts
        )
    )
    lines.extend(
        format_count_table(
            "Rows per mapped category slug", category_counts
        )
    )

    lines.extend(["## Duplicate SKUs", ""])

    if duplicate_skus:
        lines.append("| SKU | Occurrences |")
        lines.append("| --- | --- |")

        for sku, count in sorted(duplicate_skus):
            lines.append(f"| {sku} | {count} |")

        lines.append("")
        lines.append("How duplicates differ:")

        for sku, _count in sorted(duplicate_skus):
            variants = [
                row
                for row in rows
                if row["sku"] == sku
            ]
            lines.append(f"- {sku}:")
            for row in variants:
                lines.append(
                    f"  - page {row['page']}: {row['raw_product_text']} ({row['colour_raw']})"
                )
        lines.append("")
    else:
        lines.extend(
            [
                "No exact duplicate SKUs were found.",
                "",
                "SKU suffixes (for example colour/variant suffixes) are preserved as part of the SKU; they are not treated as duplicates.",
                "",
            ]
        )

    lines.extend(["## Missing fields", ""])
    lines.extend(
        [
            f"- Missing SKU: {len(missing_sku)}",
            f"- Missing piece type: {len(missing_type)}",
            f"- Missing dimension string: {len(missing_dimensions)}",
            f"- Missing height after parsing: {len(missing_height)}",
            f"- Rows with parse notes: {len(rows_with_notes)}",
            "",
        ]
    )

    if missing_sku:
        lines.extend(["Missing SKU rows:"])
        for row in missing_sku:
            lines.append(
                f"- page {row['page']}, row {row['page_row']}: {row['raw_product_text']}"
            )
        lines.append("")

    if missing_dimensions:
        lines.extend(["Missing dimension rows:"])
        for row in missing_dimensions:
            lines.append(
                f"- page {row['page']}, SKU {row['sku']}: {row['raw_product_text']}"
            )
        lines.append("")

    if missing_height:
        lines.extend(["Rows without a parsed height (expected for some two-part or diameter dimensions):"])
        for row in missing_height:
            lines.append(
                f"- page {row['page']}, SKU {row['sku']}: {row['dimension_raw']} ({row['dimension_notes']})"
            )
        lines.append("")

    lines.extend(["## Parse failures and notes", ""])

    if parse_failures:
        lines.append("Parse failures (missing product text or piece type):")
        for row in parse_failures:
            lines.append(
                f"- page {row['page']}, row {row['page_row']}: {row['raw_product_text']!r}"
            )
        lines.append("")
    else:
        lines.extend(
            [
                "No row failed to yield a piece type and raw product text.",
                "",
            ]
        )

    if rows_with_notes:
        lines.append("Rows with non-fatal notes:")
        for row in rows_with_notes:
            lines.append(
                f"- page {row['page']}, SKU {row['sku']}: {row['parse_notes']}"
            )
        lines.append("")

    lines.extend(["## Abbreviations expanded", ""])
    lines.append("Piece types:")
    lines.append("")
    lines.append("| Abbreviation | Expansion |")
    lines.append("| --- | --- |")

    for source, target in sorted(EXPANDED_TYPE_ABBREVIATIONS.items()):
        lines.append(f"| {source} | {target} |")

    lines.extend(["", "Colours/finishes:", "", "| Abbreviation | Expansion |", "| --- | --- |"])

    for source, target in sorted(
        EXPANDED_COLOUR_ABBREVIATIONS.items()
    ):
        lines.append(f"| {source} | {target} |")

    lines.extend(
        [
            "",
            "Not expanded because no clear full form appears in the same catalog:",
            "",
            "- Piece type tokens: "
            + ", ".join(sorted(UNEXPANDED_TYPE_TOKENS)),
            "- Colour tokens: "
            + ", ".join(sorted(UNEXPANDED_COLOUR_TOKENS)),
            "",
        ]
    )

    lines.extend(["## Category mapping proposal", ""])
    lines.extend(
        [
            "No categories were created. Each row is mapped only to an existing category slug.",
            "",
            "| Room | Piece type (raw) | Rows | Category slug |",
            "| --- | --- | --- | --- |",
        ]
    )

    pair_counts = Counter(
        (row["room_heading"], row["piece_type_raw"]) for row in rows
    )
    pair_categories: dict[tuple[str, str], str] = {}

    for row in rows:
        key = (row["room_heading"], row["piece_type_raw"])
        pair_categories.setdefault(key, row["category_slug"])

    for (room, type_raw), count in sorted(pair_counts.items()):
        slug = pair_categories.get((room, type_raw), "")
        lines.append(
            f"| {room or '(none)'} | {type_raw or '(none)'} | {count} | {slug or 'UNMAPPED'} |"
        )

    lines.extend(["", "## Unmapped combinations", ""])

    if unmapped_counts:
        lines.append("| Room | Piece type (raw) | Rows |")
        lines.append("| --- | --- | --- |")

        for (room, type_raw), count in sorted(
            unmapped_counts.items()
        ):
            lines.append(f"| {room} | {type_raw} | {count} |")

        lines.append("")
        lines.extend(
            [
                "These need a category decision before import. No new categories were created.",
                "",
            ]
        )
    else:
        lines.extend(["None.", ""])

    lines.extend(
        [
            "## 25 display-name samples",
            "",
            "Rule: `\"<Colour> <Type>\"` using the expanded colour and type; if colour is missing, use the type only. The raw product text stays in the CSV.",
            "",
            "| Page | SKU | Raw product text | Proposed display name |",
            "| --- | --- | --- | --- |",
        ]
    )

    for row in rows[:25]:
        lines.append(
            f"| {row['page']} | {row['sku']} | {row['raw_product_text']} | {row['display_name']} |"
        )

    lines.extend(["", "## Page layout differences", ""])

    if layout_notes:
        for note in layout_notes:
            lines.append(f"- Page {note['page']}: {note['note']}")
    else:
        lines.append("No layout differences were detected.")

    lines.extend(
        [
            "",
            "All pages were parsed with fixed column bands (SKU < 155pt, product 155-374pt, short description 374-478pt, date/quantity >= 478pt). Heading, table-header and footer lines are excluded by their vertical position. Pages without a repeated table header continue the previous table, and heading changes are tracked by vertical position.",
            "",
            "## Import readiness (analysis only)",
            "",
            "The current products table requires `name`, `slug` (unique), `price_cents` and `status`; `sku` is nullable in the schema but the admin create route requires a non-empty SKU. `status` is `draft`, `active` or `archived`; the default is `draft`. `stock_qty` defaults to 0 and has a non-negative check. Dimensions use `numeric(6,2)`.",
            "",
            "### Required fields for one imported row",
            "",
            "- `name`: proposed display name from this parser, reviewed by the owner.",
            "- `slug`: generated from the display name with the existing slug rules and collision suffixing.",
            "- `price_cents`: required by the database. If the supplier price is missing, use `0` and keep the product as a draft. The current publish path does NOT enforce a positive price: the API accepts 0 and the storefront would show $0.00 if the draft is activated. This should be guarded before import is used (do not change the publish path in I1).",
            "- `sku`: required by the admin create route; use the supplier SKU. The database has a unique constraint.",
            "- `status`: `draft` for every imported row.",
            "",
            "### Recommendation",
            "",
            "- Price missing: import as `draft` with `price_cents = 0`; do not publish until the owner sets a real price. Add a publish guard in I2 because the current publish path does not enforce this.",
            "- Stock: leave `stock_qty = 0`; do not use the supplier incoming quantity as stock.",
            "- Images: import none. The PDF images are not extracted and no image files are created.",
            "- SKU: match on SKU for re-imports; skip or update existing rows instead of inserting duplicates. The admin create route already rejects duplicate SKUs.",
            "- Slug: reuse `slugify` and `uniqueProductSlug`; expect `-2`, `-3` suffixes on collisions.",
            "- Admin import needs: a bulk draft-create path that validates through the existing product rules, reports created/updated/skipped rows by SKU, resolves category slugs, and never sets stock from incoming quantity.",
            "",
            "## Files",
            "",
            f"- CSV: `{csv_path.name}`",
            f"- Summary: `{output_path.name}`",
            "",
        ]
    )

    output_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    if len(sys.argv) != 2:
        print(
            "Usage: python scripts/catalog/parse-supplier-pdf.py <path-to.pdf>",
            file=sys.stderr,
        )
        return 2

    pdf_path = Path(sys.argv[1]).resolve()

    if not pdf_path.is_file():
        print(f"PDF not found: {pdf_path}", file=sys.stderr)
        return 2

    output_dir = OUTPUT_DIR.resolve()
    allowed_output_dir = (REPO_ROOT / "_originals" / "catalog").resolve()

    if output_dir != allowed_output_dir:
        print(
            "Refusing to write outside _originals/catalog/.",
            file=sys.stderr,
        )
        return 2

    output_dir.mkdir(parents=True, exist_ok=True)
    date_stamp = datetime.now().date().isoformat()
    csv_path = output_dir / f"parsed-{date_stamp}.csv"
    summary_path = output_dir / f"parsed-{date_stamp}-summary.md"

    rows, pages, layout_notes = extract_rows(pdf_path)
    parsed_rows = [parse_row(row) for row in rows]

    write_csv(parsed_rows, csv_path)
    write_summary(
        parsed_rows,
        pages,
        layout_notes,
        summary_path,
        pdf_path.name,
        csv_path,
    )

    print(f"Wrote {len(parsed_rows)} rows to {csv_path}")
    print(f"Wrote summary to {summary_path}")
    print("Incoming quantity is supplier incoming, NOT stock.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
