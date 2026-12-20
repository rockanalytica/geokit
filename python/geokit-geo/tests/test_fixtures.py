"""The Registration fixtures that TypeScript reads too (docs/registration.md)."""

import json
from pathlib import Path

import numpy as np
import pytest

from geokit_geo.problem import Problem
from geokit_geo.registration import Registration

ROOT = Path(__file__).resolve().parents[3] / "fixtures" / "registration"
VALID = sorted((ROOT / "valid").glob("*.json"))
INVALID = sorted((ROOT / "invalid").glob("*.json"))


def test_the_fixtures_are_there():
    assert len(VALID) == 3
    assert len(INVALID) >= 10


@pytest.mark.parametrize("path", VALID, ids=lambda p: p.stem)
def test_reads_and_applies_a_valid_registration(path: Path):
    case = json.loads(path.read_text(encoding="utf8"))
    r = Registration.from_json(case["registration"])
    assert r.to_json() == case["registration"]
    out = r.apply(np.array(case["apply"]["frame"]))
    assert np.allclose(out, case["apply"]["world"], rtol=0, atol=1e-9)


@pytest.mark.parametrize("path", INVALID, ids=lambda p: p.stem)
def test_refuses_an_invalid_registration(path: Path):
    case = json.loads(path.read_text(encoding="utf8"))
    with pytest.raises(Problem) as e:
        Registration.from_json(case["registration"])
    assert e.value.code == "registration.invalid"
