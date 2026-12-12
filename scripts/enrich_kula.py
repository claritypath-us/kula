#!/usr/bin/env python3
"""Turn a hand-written or externally generated `.kula` file into a tree folder.

The folder gets everything that is calculated rather than typed: inherited
paternal lineage and birth charts. `scripts/vault.mjs` then builds the calendar
from it. Usage: ``enrich_kula.py <file.kula> <folder>``.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import import_gedcom  # noqa: E402

REPO = Path(__file__).resolve().parents[1]


def enrich(bundle: dict[str, Any], folder: Path, config: dict[str, Any]) -> int:
    """Write ``tree.json`` and the calendar inputs for a bundle.

    Args:
        bundle (dict[str, Any]): Parsed `.kula` file.
        folder (Path): Empty folder to fill.
        config (dict[str, Any]): Parsed docs/config.yml.

    Returns:
        int: Number of birth charts computed.
    """
    tree = bundle["tree"]
    people = {person["id"]: person for person in tree["people"]}
    for person in people.values():
        vedic = person.get("vedic") or {}
        person["vedic"] = {k: v if k == "chart" else str(v) for k, v in vedic.items() if v not in (None, "")}
        person.setdefault("living", not person.get("death"))
    for family in tree["families"]:
        family.setdefault("children", [])

    # Kept aside so written readings survive recalculation.
    tree_path = folder / "tree.json"
    tree_path.write_text(json.dumps(tree, ensure_ascii=False), encoding="utf-8")

    import_gedcom.inherit_vedic(people, tree["families"])
    places = {**(config.get("places") or {}), **(tree.get("places") or {})}
    charts = import_gedcom.compute_charts(people, {**config, "places": places})
    import_gedcom.keep_readings(tree, tree_path)
    tree_path.write_text(json.dumps(tree, ensure_ascii=False), encoding="utf-8")

    if bundle.get("vedic"):
        (folder / "vedic.json").write_text(json.dumps(bundle["vedic"], ensure_ascii=False), encoding="utf-8")

    base = REPO / "docs" / "data" / "panchang-overrides.json"
    overrides = json.loads(base.read_text(encoding="utf-8"))
    overrides["people"] = {pid: person["ritual"] for pid, person in people.items() if person.get("ritual")}
    (folder / "panchang-overrides.json").write_text(json.dumps(overrides, ensure_ascii=False), encoding="utf-8")
    return charts


def main(argv: list[str]) -> None:
    """Run from the command line.

    Args:
        argv (list[str]): Input file and output folder.

    Returns:
        None
    """
    source, folder = Path(argv[0]), Path(argv[1])
    config = import_gedcom.load_config(REPO / "docs" / "config.yml")
    charts = enrich(json.loads(source.read_text(encoding="utf-8")), folder, config)
    print(f"Computed {charts} birth chart(s).")


if __name__ == "__main__":
    main(sys.argv[1:])
