"""The eval scorer's matching: generous on form, strict on the figure."""

from shelf_pipeline.evals import matches, refuses


def test_money_in_a_number_or_inside_text() -> None:
    key = {"kind": "money", "value": 13.5}
    assert matches(key, [13.495])
    assert matches(key, ["Typical price: RM13.5, cheapest RM12.6"])
    assert not matches(key, [13.6])
    assert not matches(key, ["RM 1,350.00"])


def test_percent_as_a_share_or_a_fraction() -> None:
    key = {"kind": "percent", "value": 21.6}
    assert matches(key, [21.4])
    assert matches(key, [0.216])
    assert not matches(key, [12.0])


def test_names_in_text() -> None:
    assert matches({"kind": "place", "value": "Perlis"}, ["Perlis", 13.45])
    assert matches({"kind": "text", "value": "Pasar Basah"}, ["cheapest at pasar basah"])
    item = {"kind": "item", "value": 113, "name": "TIMUN"}
    assert matches(item, [113, 49.8])
    assert matches(item, ["TIMUN rose 49.8%"])
    assert not matches(item, ["TOMATO", 12.0])


def test_a_refusal_written_as_sql_has_no_numbers() -> None:
    assert refuses(["No items matching petrol"])
    assert refuses([None])
    assert not refuses(["eggs", 13.5])
