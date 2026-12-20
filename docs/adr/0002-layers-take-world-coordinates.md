# Layers take World coordinates; only the layer host knows the Scene origin

Every layer takes World coordinates in double precision, and every pick,
Lasso, Measurement and Section reports them. The layer host alone subtracts
the Scene origin, and it is the only place the GPU's single precision is
dealt with. An app used to subtract the origin itself before giving a layer
its data, in about ten places. Each of them was a chance to forget it, or
to subtract it twice. With a Registration moving data by kilometres, one
place had to own the origin.

The one exception is a Point Cloud's points: millions of them cannot cross
to the GPU as double precision. The host hands the Scene origin to the
cloud's loader, which subtracts it in double precision while decoding and
gives single-precision Scene coordinates. The octree's cube is still in
World coordinates.

## Consequences

The Scene origin is chosen once and never moved: moving it would mean
uploading every layer again. An app adopting this must stop subtracting
the origin itself.
