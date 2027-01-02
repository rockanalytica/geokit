// The package's public surface: an app imports from here. No React, no
// three.js, no page: all of it runs in a Worker or in Node too.

export {
  type AttitudeColumns,
  type DirectionKind,
  proposeAttitudeColumns,
  type RejectedRow,
  readAttitudes,
  type TableAttitude,
} from "./attitudeTable";
export {
  Autosave,
  type AutosaveOptions,
  type SaveStatus,
  SaveStopped,
  type SaveTiming,
} from "./autosave";
export { type BoundaryLoop, boundaryLoops } from "./boundary";
export { type CsvTable, cellNumber, parseCsv } from "./csv";
export { parseDxf } from "./dxf";
export { parseDxfLines } from "./dxfLines";
export { atElevation, type SuggestedElevation, suggestElevation } from "./elevation";
export { type FlagLimits, flagInside, polygonCentre } from "./flag";
export {
  type LeftOut,
  type LineWarning,
  type Named,
  type Place,
  type Polygon,
  type Polyline,
  type ReadLines,
  selfCrossings,
} from "./lines";
export {
  type LineColumns,
  proposeLineColumns,
  proposeLineKind,
  readLines,
} from "./lineTable";
export { checkMesh, type MeshData, type NamedMesh } from "./mesh";
export { writeDxf, writeObj, writeStl } from "./meshFiles";
export { Problem } from "./problem";
export { readShapefile, type ShapefileParts } from "./shapefile";
