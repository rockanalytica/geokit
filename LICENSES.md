# Dependency licences

geokit is Apache-2.0. An app that uses it may be closed and commercial, and
may accept only permissive dependencies, so the kit takes only permissive
ones: no GPL, LGPL, AGPL or MPL, in production or development.

`pnpm licence-gate` enforces it for the pnpm workspace, the Cargo
workspace and the Python package (`python/geokit-geo`, from its `uv.lock`,
the development group included). The allowed SPDX identifiers are in
`tools/licence-gate/allowlist.json`. A dependency that fails the gate is a
decision for the maintainer, who either pins it in
`tools/licence-gate/exceptions.json`, by exact `name@version` and with a
reason, or adds its licence to the allowlist. Only a permissive licence is
added, and only on the maintainer's yes; from then on it admits every
dependency under it, so it is a decision about the licence, not about one
package.

A licence on the allowlist may still ask for its notice to go with every
copy (Unicode-3.0, BSD, MIT): an app that compiles such a dependency into
what it ships keeps the notice in its own third-party notices.

Third-party notices for what an app ships are written by that app, which
knows what it bundles.

## The Python package

`geokit-engine` depends only on numpy and is tested in `geokit-geo`'s locked
environment, so the gate judges it there. A dependency it gains on its own
needs the gate extended to it.

`geokit-geo` depends on numpy (BSD-3-Clause, with parts under 0BSD, MIT,
Zlib and CC0-1.0) and pyproj (MIT). Their wheels bundle more than their own
code, which an app that ships them carries too:

- pyproj: PROJ (MIT) and its database `proj.db`, which holds the EPSG
  Dataset under the EPSG Dataset Terms of Use. These allow use and
  redistribution with attribution to IOGP, its owner; they are not an OSI
  licence. The maintainer accepted them for the
  kit on 2026-12-20.
- numpy: OpenBLAS (BSD-3-Clause), and on some platforms libgfortran (GPL-3
  with the GCC Runtime Library Exception, which allows this use).

Its extras add, only where an app asks for them:

- `clouds`: SciPy (BSD-3-Clause; its wheels carry OpenBLAS and GCC's
  runtime libraries, as numpy's do), laspy (BSD-2-Clause) and lazrs (MIT).
- `meshes`: pyfqmr (MIT).

Three exceptions are pinned in `exceptions.json`, each on the maintainer's
yes: SciPy, whose metadata holds its licence's text and no SPDX identifier; certifi, the root certificates pyproj needs to download PROJ grids
(MPL-2.0, data only, never modified), and colorama, which pytest needs on
Windows for tests only (BSD-3-Clause, though its metadata names no SPDX
identifier).
