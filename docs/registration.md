# The Registration JSON shape

A Registration crosses between the kit's languages as one JSON object
(ADR 0001). Python fits it (`geokit_geo.fit`, `geokit_geo.fit_frames`) and
writes it with `Registration.to_json`; TypeScript reads it with
`parseRegistration` from `@geokit/viewer/registration`, applies it and
draws its points. Both read the fixtures in `fixtures/registration/`: every
file in `valid/` must be read and applied as its `apply` says, and every
file in `invalid/` refused with the Problem `registration.invalid`.

```json
{
  "version": 1,
  "model": "similarity3d",
  "crs": "EPSG:31983+5773",
  "linear": [[1.755, -0.959, 0], [0.959, 1.755, 0], [0, 0, 2]],
  "translation": [500300, 7000400, 820],
  "points": [
    {
      "id": "c0",
      "use": "control",
      "frame": [0, 0, 0],
      "world": [500300, 7000400, 820],
      "residual": [0.002, -0.001, 0.004]
    },
    {
      "id": "c4",
      "use": "control",
      "rejected": true,
      "frame": [10, 10, 5],
      "world": [500308, 7000428, 833],
      "residual": [0, 0, -3]
    }
  ],
  "rms": { "fit": 0.003, "check": null }
}
```

| Key           | What it holds                                                                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`     | `1`. A reader refuses any other.                                                                                                                                                             |
| `model`       | `similarity3d`, `similarity2d` or `affine2d`. A 3D model has n = 3 dimensions, a 2D one n = 2.                                                                                               |
| `crs`         | The World CRS as text (an authority code, compound when heights have their own datum, or WKT2), or `null` when World coordinates are a reference Frame's own. Never empty.                   |
| `linear`      | n rows of n numbers, row-major: World = `linear` · Frame + `translation`. For a similarity it is the scale times the rotation.                                                               |
| `translation` | n numbers.                                                                                                                                                                                   |
| `points`      | The points the Registration was fitted to or measured by, ids unique.                                                                                                                        |
| `rms`         | Root-mean-square residual length: `fit` over the points that took part in the fit (control points not rejected, and link points), `check` over the check points; `null` when there are none. |

Each point:

| Key        | What it holds                                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `id`       | Text, not empty.                                                                                                                         |
| `use`      | `control` (takes part in the fit), `check` (kept out, to measure it) or `link` (a Link point: `world` is where the other Frames put it). |
| `frame`    | n numbers: the point in the Frame's own coordinates.                                                                                     |
| `world`    | n numbers: where it should be, World coordinates.                                                                                        |
| `residual` | n numbers, or `null` before a fit: where the Registration puts the point less `world`.                                                   |
| `rejected` | `true` for a control point a robust fit left out because it disagreed with the rest. Absent means `false`.                               |

A 2D model moves x and y. Applied to xyz, it passes z through unchanged.

Numbers are finite, in the CRS's x-y order (easting then northing, or
longitude then latitude), as `geokit_geo.crs` gives them.
