# Backlog

What is known to be left open, written down when it was found (2026-12-20,
after georeferencing phase 1) so it is not forgotten. Each entry says what
is wrong or missing, why it matters and where. Take an entry off when it is
done; the decisions behind the georeferencing entries are in GLOSSARY.md
(Place) and `docs/adr/`.

## The kit's own housekeeping

### The licence pins expire with each upgrade

certifi and colorama are pinned by exact version in
`tools/licence-gate/exceptions.json`. Any upgrade of either fails the gate,
by design, and needs the maintainer's yes again. Note that certifi is
updated every few months.

## Adopting 0.4.0 to 0.6.0 in the apps

### Both apps must move to World coordinates

0.4.0 breaks the viewer's layer API (CHANGELOG, ADR 0002). Each app makes
its host with its origin, gives layers `host.frame`, gives World
coordinates and stops subtracting the origin itself, has its Point Cloud
loaders take the origin, and reads picks back as World coordinates. One app
subtracts its project origin in about ten places, all of which go.

### The second app moves to `geokit_geo`

Its own CRS module can be replaced by `geokit_geo`, which differs in three
ways: a CRS is text (`"EPSG:31983"`), not a number; geodetic coordinates
are (longitude, latitude, height), not (latitude, longitude, height); and
heights are never converted between vertical datums. It keeps its own
geoid conversion until the kit ships grids (below).

Its similarity fits and its fit of several sets together can move to
`geokit_geo.fit` and `fit_frames` too. Two differences: the reference Frame
is fitted as the identity, so an app that wants a reference to keep an
earlier transform applies it to that Frame's points first; and a Frame the
fit cannot place comes back with its Problem instead of keeping its old
transform, which the app then keeps itself.

### The first app's georeferenced images

Its to-do list has "georeference an image and drape it onto a Surface":
0.6.0's `ImageLayer` draws it, flat, standing or draped, and `fit` places a
scan from Control points; the screen that pairs pixels with World
positions is the app's own (the other app's photo pane is a start). Its own
GeoTIFF grid reader stays, for grids of values.

## Georeferencing, still to come

### Basemaps: dropped

Streaming basemap tiles were considered and dropped (2026-12-21): no tile
source is both free and safe for commercial apps used offline (keys,
billing, no offline storage, access withdrawable), and a satellite picture
exported for the project is already an Image (README, Images). Reading one
very large Cloud Optimized GeoTIFF level by level as the camera moves would
be the way past the Image ceiling, if a project ever needs it.

### Heights on Brazil's vertical datum

Heights through geoid models shipped in 0.8.0, through PROJ. Brazil's own
vertical datum (Imbituba and Santana, through IBGE's hgeoHNOR2020) was
left out: it is not on PROJ's grid server, PROJ's EPSG database has no
transformation for it, and IBGE's terms for its geoid models are
unconfirmed. Supporting it would mean reading IBGE's grid and writing the
transformation in the kit. Revisit once IBGE's terms are known.
