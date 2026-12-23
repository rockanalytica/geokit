# The Facet JSON shape

Facets are fitted in Python and drawn by the viewer's `FacetLayer` (ADR
0001). They cross as one JSON object, read with `parseFacets` from
`@geokit/viewer/facets`. Both languages read the fixtures in
`fixtures/facets/`: every file in `valid/` must be read, and every file in
`invalid/` refused with the Problem `facet.invalid`.

```json
{
  "version": 1,
  "facets": [
    {
      "dipDirection": 90,
      "dip": 45,
      "centre": [500300, 7000400, 820],
      "outline": [
        [500299, 7000399, 821],
        [500301, 7000399, 819],
        [500301, 7000401, 819],
        [500299, 7000401, 821]
      ],
      "count": 1250,
      "rms": 0.012
    }
  ]
}
```

| Key            | What it holds                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `dipDirection` | Degrees clockwise from north, from 0 to under 360.                                                                                    |
| `dip`          | Degrees below the horizontal, from 0 to 90.                                                                                           |
| `centre`       | The mean of the points it was fitted to, laid on its plane; World coordinates.                                                        |
| `outline`      | Its corners in order, three or more, each on its plane; World coordinates. The last is joined to the first, which is not given twice. |
| `count`        | How many points it was fitted to.                                                                                                     |
| `rms`          | The root-mean-square distance of those points from its plane, in the CRS's units.                                                     |
