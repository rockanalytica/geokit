"""Writes the Facet fixtures, which both languages read (docs/facets.md).
From the repo's root: python fixtures/facets/make.py"""

import json
from pathlib import Path

HERE = Path(__file__).parent
X, Y, Z = 500300, 7000400, 820

FACET = {
    "dipDirection": 90,
    "dip": 45,
    "centre": [X, Y, Z],
    "outline": [[X - 1, Y - 1, Z + 1], [X + 1, Y - 1, Z - 1], [X + 1, Y + 1, Z - 1], [X - 1, Y + 1, Z + 1]],
    "count": 1250,
    "rms": 0.012,
}
LEVEL = {**FACET, "dipDirection": 0, "dip": 0, "rms": 0, "count": 3}
LEVEL["outline"] = [[X, Y, Z], [X + 2.5, Y, Z], [X, Y + 2.5, Z]]


def write(folder: str, name: str, facets: object, version: int = 1) -> None:
    path = HERE / folder / f"{name}.json"
    path.parent.mkdir(exist_ok=True)
    text = json.dumps({"version": version, "facets": facets}, indent=2) + "\n"
    path.write_text(text, encoding="utf8", newline="\n")


write("valid", "two", [FACET, LEVEL])
write("valid", "none", [])

write("invalid", "wrong-version", [FACET], version=2)
write("invalid", "not-a-list", FACET)
for name, change in {
    "dip-over-90": {"dip": 91},
    "direction-360": {"dipDirection": 360},
    "centre-of-two": {"centre": [X, Y]},
    "two-corners": {"outline": FACET["outline"][:2]},
    "corner-of-two": {"outline": [[X, Y], *FACET["outline"]]},
    "count-of-half": {"count": 2.5},
    "negative-rms": {"rms": -1},
    "rms-as-text": {"rms": "0"},
}.items():
    write("invalid", name, [{**FACET, **change}])
