# An Image's Frame counts rows upward: (column, −row)

An Image's own Frame is in pixels, x along the columns and y = −row, from
the top-left corner of the top-left pixel; a pixel's centre is half a pixel
in from its corner. Image files and GDAL count rows downward, so a north-up
map in (column, row) is a mirror image of the ground, and a Registration
from it to World coordinates has to reflect. `similarity2d` never reflects:
it turns a reflection into the nearest rotation, and would fit a mirrored
Image without an error. With y up, every fit works unchanged, and a
transform read from a GeoTIFF or a world file has one sign flipped as it is
read.

## Considered options

- **(column, row), with `similarity2d` allowed to reflect**: a similarity
  could then mirror for every user of it, not only for Images.
- **(column, row), with the Image code flipping rows before each fit**: the
  convention would hide inside the fitting code, and a Registration saved
  by one caller would not match another's.

## Consequences

Every saved Image Registration depends on this convention, so changing it
later would mean rewriting them. Readers of GeoTIFFs and world files flip
the row sign; a pick on an Image layer reports (column, −row).
