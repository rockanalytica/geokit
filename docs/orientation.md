# The orientation JSON shapes

Python works out Orientation sets and the density of Poles
(`geokit_geo.find_sets`, `geokit_geo.pole_density`), and TypeScript draws
them (ADR 0001). Each crosses as one JSON object, written with `to_json` and
read with `parseOrientationSets` or `parsePoleDensity` from
`@geokit/viewer/stereonet`. Both languages read the fixtures in
`fixtures/orientation/`, made by `make.py` there: every file in `valid/` must
be read, and every file in `invalid/` refused with the Problem
`orientation.invalid`. A fixture says which `shape` it is, `sets` or
`density`, and holds it under `data`.

Angles are in degrees. Directions are clockwise from north, from 0 to under
360; dips and plunges are below the horizontal, from 0 to 90.

## Orientation sets

```json
{
  "version": 1,
  "sets": [
    { "dipDirection": 90.2, "dip": 88.7, "count": 3, "concentration": 142.6 },
    { "dipDirection": 200.4, "dip": 40.1, "count": 2, "concentration": null }
  ],
  "assigned": [0, 0, 1, -1, 0, 1],
  "sampled": false
}
```

| Key        | What it holds                                                                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sets`     | Each set's mean Attitude, how many Attitudes are in it, and its Fisher concentration: null with fewer than three, or when all are the same.                                 |
| `assigned` | For each Attitude given, in order, the index of its set, or -1 for none.                                                                                                    |
| `sampled`  | True when the search for sets climbed from a sample of the Attitudes, because there were more than 1,000. Every one is still assigned, but a very small set may be missing. |

## Density

```json
{ "version": 1, "step": 45, "values": [[0.4, 0.9, "…8 in all"], ["…"], ["…"]] }
```

`values` has a row for each plunge, 0 to 90, and in it a value for each
azimuth, 0 to under 360, each `step` degrees from the last; `step` divides
90. A value is the density of Poles in that direction, in multiples of an
even spread: 1 is what Poles spread evenly would give everywhere.
