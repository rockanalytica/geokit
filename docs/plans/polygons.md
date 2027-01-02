# Plan: Polygons and Polylines

Agreed with the maintainer on 2027-01-02. Import, draw and edit Polygons, and
flag other data (points, Blocks) by them. It only adds: no app changes its
code to upgrade.

## Decisions

1. **A Polygon** is a closed outline with its corners where the data puts
   them, in World coordinates, and any openings in it. A record of several
   pieces is several Polygons with one name. **A Polyline** is open: no fill,
   no openings, no Flags. Closing one makes a Polygon; there is no reverse.
2. **The direction belongs to flagging**, not to the Polygon. Flagging pushes
   the outline through space along a direction the app gives: straight down,
   square to a Section, typed, or the camera's (a parallel cut, also under a
   perspective camera, so zooming changes nothing). Limits before and after
   the Polygon's centre are optional. A Polygon seen from its edge is a
   Problem, not an empty answer.
3. **A Flag is inside or outside**, for each place and Polygon. A Block's
   place is its centre. What an overlap means is the app's.
4. Even-odd rule; two Polygons that share a border, seen the same way, never
   both claim a place on it and never both miss it.
5. **Import**: DXF, Shapefile (attributes, and its CRS as text) and CSV. What
   cannot be used is left out and listed; one that crosses itself is kept,
   with a warning. A DXF's arcs become short straight pieces; lone curves are
   listed. Entities in a DXF block are read where the block has them, with a
   warning. For a CSV the person confirms the columns and the kind.
6. **Drawing**: outlines at their own corners, an optional see-through fill
   that does not follow the terrain, colours, a highlight, picks, clipped by
   the Section.
7. **Editing**: by hand, on one shape at a time, with undo. The app keeps its
   mouse, keys and list of shapes.
8. Flagging runs on the page, in `@geokit/data`, with no three.js: a Worker
   can run it. 1,000,000 places took about 0.1 s against ordinary outlines of
   1,000 and 10,000 corners; against spikes of 1,000 and 10,000 long edges,
   0.5 s and 5 s.
9. **Elevation**: a real drawing had its outline at 10,000, some 9 km above
   its Blocks, out of sight and out of reach of limits. The kit cannot know
   that is a placeholder, so it proposes and the person confirms: the median
   of the data in the box round it, else of all the data, else the project's centre.
10. The code and glossary say **opening**, as for a Mesh: the domain gate
    keeps "hole" for an app.

## Left out

Joining, subtracting, growing and shrinking; the share of a Block inside;
writing files; GeoPackage and GeoJSON; limits drawn as walls; drawing a new
opening; flagging in Python; converting a CRS on the page.
