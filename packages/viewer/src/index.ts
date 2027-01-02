// three.js layers the apps share: a point cloud, a mesh, blocks, camera
// frusta, control points, Facets, Polygons and Polylines, a Coordinate box, Images, the value shader they colour through, GPU picking,
// section planes, a layer host that ties them together, a legend, a
// measurement, the editing of a Polygon, a lasso, the Registrations Python fits, reading Images, and the
// shapes of a Stereonet and a rose diagram. Framework-free, and named for no
// app's domain. The Viewer that draws them is each app's own.
//
// This file is the whole public surface (`index.test.ts` pins it). The
// package's subpaths — `./value`, `./picking`, `./section`, `./direction`,
// `./host`, `./legend`, `./measure`, `./colormap`, `./frusta`, `./lasso`, `./control`,
// `./registration`, `./image`, `./image-layer`, `./stereonet`,
// `./rose`, `./box`, `./facets`, `./snap`, `./polygons`, `./edit` — are views of the same
// names, never more. `./image.worker` is a Worker's entry, with no names.

export const PACKAGE = "@geokit/viewer" as const;

export {
  BLUE_ORANGE,
  buildLut,
  type Colormap,
  CYCLE,
  EMBER,
  luminance,
  OKABE_ITO,
  sampleColormap,
  symmetricRange,
  unpackHex,
  VIRIDIS,
} from "./colormap";
export { directionAngles, planeAttitude, planeNormal, sectionDirection } from "./direction";
export { type CornerRef, Editing, EditLines } from "./edit";
export {
  boundsToScene,
  chooseOrigin,
  NO_FRAME,
  planeToScene,
  pointToScene,
  pointToWorld,
  type SceneFrame,
  toScene,
} from "./frame";
export {
  type HostRenderer,
  type Layer,
  LayerHost,
  type LayerHostOptions,
  type PickHit,
  type PickRead,
} from "./host";
export {
  type Affine,
  BAND_PIXELS,
  type DecodedImage,
  decodedSize,
  IMAGE_CEILING,
  type ImageWorkerReply,
  parseWorldFile,
  type ReadImage,
  type ReadImageOptions,
  readImage,
  readImageInWorker,
  registrationOfAffine,
} from "./image";
export { startImageWorker } from "./image.start";
export {
  insideLasso,
  insidePolygon,
  LassoPath,
  simplifyPath,
  type Vec2,
} from "./lasso";
export { BlockLayer, type BlockSource } from "./layers/blocks";
export {
  type BoxValue,
  type CoordinateBoxDrawing,
  CoordinateBoxLayer,
  type CoordinateBoxView,
  coordinateBox,
} from "./layers/box";
export {
  blendColour,
  type ChoosableNode,
  type CloudColour,
  type CloudNodePoints,
  type CloudNodeState,
  type CloudSource,
  type CloudView,
  chooseNodes,
  DIMMED,
  markFlags,
  PointCloudLayer,
} from "./layers/cloud";
export {
  ARROW_VERTICES,
  arrowLines,
  ControlPointLayer,
  type ControlPointView,
  type PlacedPoint,
  placedPoints,
  SHAPE,
  shapeOf,
} from "./layers/control";
export {
  type Facet,
  FacetLayer,
  type FacetView,
  facetTriangles,
  parseFacets,
} from "./layers/facets";
export {
  FRUSTUM_LINE_VERTICES,
  type Frustum,
  FrustumLayer,
  type FrustumPose,
  type FrustumView,
  frustumLines,
  poseOf,
} from "./layers/frusta";
export {
  type Affine2d,
  affine2dOf,
  drapedPixels,
  hitSheet,
  type ImageHit,
  ImageLayer,
  type ImagePlacement,
  type ImageView,
  type PixelRect,
  sheetTriangles,
  TILE,
  type Trace,
  tilesOf,
  traceDistances,
} from "./layers/image";
export {
  type Drawn,
  hitMesh,
  MeshLayer,
  type MeshMode,
  type MeshPlace,
  type MeshSource,
  type MeshView,
} from "./layers/mesh";
export {
  type Polygon,
  PolygonLayer,
  type PolygonView,
  type Polyline,
  polygonTriangles,
} from "./layers/polygons";
export {
  applyValue,
  CONTINUOUS_LUT_SIZE,
  gpuValue,
  gpuValues,
  isMissing,
  KEEP_TEST,
  Luts,
  lutTexture,
  MAX_BREAKS,
  MISSING_BELOW,
  MISSING_GLSL,
  MISSING_ON_GPU,
  MISSING_RGB,
  NO_CLASS_ABOVE,
  setUniform,
  type Uniforms,
  VALUE_HEAD,
  VALUE_HIDDEN_VERT,
  VALUE_PICK_HEAD,
  type ValueUniforms,
  type ValueView,
  valueColour,
  valueHidden,
  valueUniforms,
} from "./layers/value";
export {
  buildLegend,
  formatTick,
  gradientCss,
  type LegendDocument,
  type LegendInput,
  type LegendModel,
  type LegendOptions,
  legendModel,
  linearTicks,
  logTicks,
  type Swatch,
  type Tick,
} from "./legend";
export { type CrsDefinition, type LonLat, lonLat } from "./lonlat";
export {
  type Leg,
  MeasureLine,
  type Measurement,
  Measuring,
  measure,
  nearestVertex,
} from "./measure";
export {
  applyClip,
  CLIP_FRAG,
  CLIP_FRAG_PARS,
  CLIP_VERT,
  CLIP_VERT_PARS,
  decodePick,
  encodePick,
  hideWhatHasNoIds,
  NO_PICK_IDS,
  PICK_ENCODE,
  type Pickable,
  PickIdPool,
  type PickIds,
  type PickMaterialOptions,
  type PickPass,
  type PickRay,
  type PickTarget,
  pickMaterial,
  toClipPlane,
} from "./picking";
export { Problem, type ProblemParam } from "./problem";
export {
  applyRegistration,
  applyToPoint,
  dimensionsOf,
  parseRegistration,
  type Registration,
  type RegistrationModel,
  type RegistrationPoint,
  type RegistrationUse,
} from "./registration";
export { type RoseSector, rosePetals, roseSectors } from "./rose";
export {
  atPosition,
  boxPlanes,
  clipBox,
  dot,
  keeps,
  niceStep,
  planeCrossing,
  positionRange,
  readingSign,
  type SectionGeometry,
  type SectionKeep,
  type SectionSpec,
  sectionPlane,
  sectionPlanes,
  sectionPosition,
  sectionRight,
  sectionSpec,
  sectionUp,
} from "./section";
export {
  lineSnaps,
  middleOfLine,
  nearestOnLine,
  nearestOnSegment,
  rayPlane,
  SNAP_RADIUS,
  type SnapKind,
  type SnapPlace,
  snap,
} from "./snap";
export {
  attitudeOfPole,
  densityContours,
  greatCircle,
  type OrientationSet,
  type OrientationSets,
  type PoleDensity,
  parseOrientationSets,
  parsePoleDensity,
  polePoint,
  type StereonetProjection,
  stereonetDirection,
  stereonetNet,
  stereonetPoint,
} from "./stereonet";
export { type Thumbnail, type ThumbnailOptions, thumbnail } from "./thumbnail";
export type { Bounds, SectionPlane, Vec3 } from "./types";
