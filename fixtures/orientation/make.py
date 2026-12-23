"""Writes the orientation fixtures, which both languages read
(docs/orientation.md). From the repo's root:

    uv run --project python/geokit-geo python fixtures/orientation/make.py
"""

import json
from copy import deepcopy
from pathlib import Path

import numpy as np

from geokit_geo import find_sets, pole_density

HERE = Path(__file__).parent

rng = np.random.default_rng(0)
attitudes = np.vstack(
    [
        np.column_stack([rng.normal(90, 4, 8), rng.normal(84, 3, 8).clip(0, 90)]),
        np.column_stack([rng.normal(200, 4, 6), rng.normal(40, 3, 6)]),
        [[320.0, 60.0]],
    ]
)
sets = find_sets(attitudes, max_angle=25).to_json()
density = pole_density(attitudes, bandwidth=20, step=15).to_json()
none = find_sets(np.empty((0, 2))).to_json()


def write(folder: str, name: str, shape: str, data: object) -> None:
    path = HERE / folder / f"{name}.json"
    path.parent.mkdir(exist_ok=True)
    text = json.dumps({"shape": shape, "data": data}, indent=2) + "\n"
    path.write_text(text, encoding="utf8", newline="\n")


def broken(name: str, shape: str, **changes: object) -> None:
    data = deepcopy(sets if shape == "sets" else density)
    data.update(changes)
    write("invalid", name, shape, data)


write("valid", "two-sets", "sets", sets)
write("valid", "no-sets", "sets", none)
write("valid", "density", "density", density)

one = sets["sets"][0]
broken("sets-wrong-version", "sets", version=2)
broken("sets-assigned-to-none-there", "sets", assigned=[0, 2])
broken("sets-assigned-below-none", "sets", assigned=[-2])
broken("sets-assigned-part-of-one", "sets", assigned=[0.5])
broken("sets-sampled-as-text", "sets", sampled="no")
broken("sets-dip-over-90", "sets", sets=[{**one, "dip": 91}, one])
broken("sets-direction-360", "sets", sets=[{**one, "dipDirection": 360}, one])
broken("sets-negative-count", "sets", sets=[{**one, "count": -1}, one])
broken("sets-negative-concentration", "sets", sets=[{**one, "concentration": -1}, one])
broken("density-wrong-version", "density", version=0)
broken("density-step-not-of-90", "density", step=14)
broken("density-too-few-rows", "density", values=density["values"][:-1])
broken("density-uneven-rows", "density", values=[*density["values"][:-1], [1]])
broken("density-negative", "density", values=[[-1] * 24] * 7)
broken("density-text", "density", values=[["1"] * 24] * 7)
