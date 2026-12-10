import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "convert-global-csv.py"
SPEC = importlib.util.spec_from_file_location("convert_global_csv", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(MODULE)


def fake_row(**overrides: str) -> dict[str, str]:
    row = {
        "Type": "InvtPart",
        "Name": "ZZTEST-FAKE-1",
        "Display Name": "ZZTEST FAKE CHAIR",
        "Description": "",
        "Product Romance": "A fake romance sentence.",
        "Price": "10.00",
        "Category": "Bedroom",
        "Subcategory": "Beds",
        "Color": "Grey",
        "Style": "Modern",
        "Item Length": "20",
        "Item Width": "19",
        "Item Height": "30",
        "Assembly Required": "Yes",
        "Material": "Oak",
        "Fabric/Finish": "",
        "Main Product Image": "https://example.test/fake-main.jpg",
        "Product Image 1": "",
        "Product Image 2": "",
        "Product Image 3": "",
        "Product Information Link": "https://example.test/dropbox",
        "Key Feature #1": "Fake feature one",
        "Key Feature #2": "",
        "Key Feature #3": "",
        "Key Feature #4": "",
    }

    for index in range(1, 11):
        row[f"Member Item {index}"] = ""
        row[f"Member Item Quantity {index}"] = ""

    row.update(overrides)
    return row


class ReadableNameTests(unittest.TestCase):
    def test_caps_are_title_cased_and_known_tokens_stay_upper(self) -> None:
        name = MODULE.readable_name(
            "ZZTEST U9999 GREY LED TV QUEEN BED W/ USB AND UV LAMP"
        )

        self.assertEqual(
            name,
            "Zztest U9999 Grey LED TV Queen Bed With USB And UV Lamp",
        )

    def test_unknown_abbreviations_stay_upper(self) -> None:
        name = MODULE.readable_name("ZZTEST FAKE PWR CRLS CHAIR")

        self.assertEqual(name, "Zztest Fake PWR CRLS Chair")
        self.assertEqual(
            MODULE.abbreviation_tokens(name),
            ["CRLS", "PWR"],
        )

    def test_size_words_are_readable(self) -> None:
        self.assertEqual(
            MODULE.readable_name("ZZTEST KING BED AND TWIN BED AND FULL BED"),
            "Zztest King Bed And Twin Bed And Full Bed",
        )


class DescriptionTests(unittest.TestCase):
    def test_kit_description_appends_member_quantities(self) -> None:
        row = fake_row(
            Type="Kit",
            **{
                "Member Item 1": "FAKE-ONE",
                "Member Item Quantity 1": "2",
                "Member Item 2": "FAKE-TWO",
                "Member Item Quantity 2": "1",
            },
        )

        description, source = MODULE.build_description(row)

        self.assertEqual(source, "romance")
        self.assertEqual(
            description,
            "A fake romance sentence. Includes: FAKE-ONE x 2, FAKE-TWO x 1.",
        )

    def test_short_description_is_sentenced_cased_when_romance_is_blank(self) -> None:
        row = fake_row(
            **{
                "Product Romance": "",
                "Description": "POWER FAKE SOFA W/ LED AND USB",
            }
        )

        description, source = MODULE.build_description(row)

        self.assertEqual(source, "description")
        self.assertEqual(description, "Power fake sofa with LED and USB")


class ImageTests(unittest.TestCase):
    def test_images_are_deduplicated_and_https_only(self) -> None:
        row = fake_row(
            **{
                "Main Product Image": "https://example.test/fake-a.jpg",
                "Product Image 1": "https://example.test/fake-a.jpg",
                "Product Image 2": "http://example.test/fake-b.jpg",
                "Product Image 3": "https://example.test/fake-c.jpg",
            }
        )

        urls, duplicates = MODULE.image_urls(row)

        self.assertEqual(
            urls,
            [
                "https://example.test/fake-a.jpg",
                "https://example.test/fake-c.jpg",
            ],
        )
        self.assertEqual(duplicates, 1)


class PriceDimensionTests(unittest.TestCase):
    def test_bad_price_is_blank_and_valid_price_has_two_decimals(self) -> None:
        self.assertEqual(MODULE.price_text("not-a-price"), "")
        self.assertEqual(MODULE.price_text(""), "")
        self.assertEqual(MODULE.price_text("12.5"), "12.50")
        self.assertEqual(MODULE.price_text("0"), "0.00")

    def test_dimensions_use_width_depth_height_text(self) -> None:
        row = fake_row(
            **{
                "Item Width": ".87",
                "Item Length": "20",
                "Item Height": "30.0",
            }
        )

        converted = MODULE.convert_row(row)

        self.assertEqual(converted["width_in"], "0.87")
        self.assertEqual(converted["depth_in"], "20")
        self.assertEqual(converted["height_in"], "30")
        self.assertEqual(converted["dimensions_text"], "0.87W x 20D x 30H in")

    def test_dimensions_round_to_the_stored_precision(self) -> None:
        row = fake_row(
            **{
                "Item Width": "19",
                "Item Length": "20",
                "Item Height": "39.697",
            }
        )

        converted = MODULE.convert_row(row)

        self.assertEqual(converted["height_in"], "39.7")
        self.assertEqual(converted["dimensions_text"], "19W x 20D x 39.7H in")

    def test_partial_dimensions_have_no_text(self) -> None:
        row = fake_row(
            **{
                "Item Width": "19",
                "Item Length": "",
                "Item Height": "30",
            }
        )

        converted = MODULE.convert_row(row)

        self.assertEqual(converted["width_in"], "19")
        self.assertEqual(converted["depth_in"], "")
        self.assertEqual(converted["dimensions_text"], "")


class CategoryTests(unittest.TestCase):
    def test_missing_category_mapping_is_blank(self) -> None:
        row = fake_row(Category="Fake Category", Subcategory="Fake Subcategory")
        converted = MODULE.convert_row(row)

        self.assertEqual(converted["category_slug"], "")

    def test_coffee_and_end_tables_split_by_name(self) -> None:
        coffee = MODULE.convert_row(
            fake_row(
                Category="Occasional",
                Subcategory="Coffee and End Tables",
                **{"Display Name": "ZZTEST FAKE COFFEE TABLE"},
            )
        )
        end = MODULE.convert_row(
            fake_row(
                Category="Occasional",
                Subcategory="Coffee and End Tables",
                **{"Display Name": "ZZTEST FAKE END TABLE"},
            )
        )

        self.assertEqual(coffee["category_slug"], "coffee-tables")
        self.assertEqual(end["category_slug"], "end-tables")


class CleanupTests(unittest.TestCase):
    def test_html_control_and_mojibake_are_cleaned(self) -> None:
        cleaned = MODULE.normalize_text(
            '<b>Fake</b> caf\u00e9 \u2014 19\'\' `ok`\r\nline\u00e2\u20ac\u2122s '
            "d\u00c3\u00a9cor end"
        )

        self.assertEqual(
            cleaned,
            'Fake caf\u00e9 - 19 ok line\'s d\u00e9cor end',
        )

    def test_material_falls_back_to_fabric_finish(self) -> None:
        converted = MODULE.convert_row(
            fake_row(Material="", **{"Fabric/Finish": "Faux Leather"})
        )

        self.assertEqual(converted["material"], "Faux Leather")

    def test_assembly_only_accepts_yes_or_no(self) -> None:
        self.assertEqual(
            MODULE.convert_row(fake_row(**{"Assembly Required": "Yes"}))[
                "assembly_required"
            ],
            "yes",
        )
        self.assertEqual(
            MODULE.convert_row(fake_row(**{"Assembly Required": ""}))[
                "assembly_required"
            ],
            "",
        )
        self.assertEqual(
            MODULE.convert_row(fake_row(**{"Assembly Required": "Maybe"}))[
                "assembly_required"
            ],
            "",
        )


class SkipTests(unittest.TestCase):
    def test_empty_and_duplicate_names_are_skipped(self) -> None:
        rows = [
            fake_row(Name="ZZTEST-FAKE-1"),
            fake_row(Name=" "),
            fake_row(Name="ZZTEST-FAKE-1"),
            fake_row(Name="ZZTEST-FAKE-2"),
        ]

        converted, skipped, _ = MODULE.convert_rows(rows)

        self.assertEqual([row["sku"] for row in converted], ["ZZTEST-FAKE-1", "ZZTEST-FAKE-2"])
        self.assertEqual(
            [row["reason"] for row in skipped],
            ["empty Name", "duplicate Name"],
        )


if __name__ == "__main__":
    unittest.main()
