"""The orientation fixtures that TypeScript reads too (docs/orientation.md)."""

import json
from pathlib import Path

import pytest

from geokit_geo import OrientationSets, PoleDensity, Problem

ROOT = Path(__file__).resolve().parents[3] / "fixtures" / "orientation"
SHAPES = {"sets": OrientationSets, "density": PoleDensity}
VALID = sorted((ROOT / "valid").glob("*.json"))
INVALID = sorted((ROOT / "invalid").glob("*.json"))


def test_the_fixtures_are_there():
    assert len(VALID) == 3
    assert len(INVALID) == 15


@pytest.mark.parametrize("path", VALID, ids=lambda p: p.stem)
def test_reads_a_valid_one(path: Path):
    case = json.loads(path.read_text(encoding="utf8"))
    assert SHAPES[case["shape"]].from_json(case["data"]).to_json() == case["data"]


@pytest.mark.parametrize("path", INVALID, ids=lambda p: p.stem)
def test_refuses_an_invalid_one(path: Path):
    case = json.loads(path.read_text(encoding="utf8"))
    with pytest.raises(Problem) as e:
        SHAPES[case["shape"]].from_json(case["data"])
    assert e.value.code == "orientation.invalid"
