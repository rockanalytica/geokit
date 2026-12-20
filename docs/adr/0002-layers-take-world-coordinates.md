# Layers take World coordinates; only the layer host owns the Scene origin

Every layer takes World coordinates in double precision, and every pick,
Section and Measurement is given or reported in them. The layer host owns
the Scene origin: it is fixed when the host is made, and each layer gets it,
with its pick ids, from the host's `frame` when the layer is made, and
subtracts it itself before giving the GPU single precision. The app never
subtracts it. It used to, before giving a layer its data, in about ten
places, and each of them was a chance to forget it or to subtract it twice.
With a Registration moving data by kilometres, one place had to own the
origin.

The one exception is a Point Cloud's points: millions of them cannot cross
to the GPU as double precision. The layer hands the Scene origin to the
cloud's loader, which subtracts it in double precision while decoding and
gives single-precision Scene coordinates. The octree's cube is still in
World coordinates.

## Considered options

- **The host subtracts when a layer is added**: no argument for the
  origin, but a layer would draw nothing before it is added, and would keep
  its data twice, in double and in single precision.
- **The origin as a separate argument to each layer**: the app would pass
  it around by hand, and could pass the wrong one.

## Consequences

The Scene origin is chosen once and never moved: moving it would mean
uploading every layer again, so another origin is another host. The app's
camera stays in Scene coordinates; the host's `toScene` and `toWorld` take a
point between the two, and a Frustum's pose comes in Scene coordinates, for
that camera. An app adopting this must stop subtracting the origin itself.
