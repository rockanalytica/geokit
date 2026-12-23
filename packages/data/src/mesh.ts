import { Problem } from "./problem";

export interface MeshData {
  /** xyz interleaved, World coordinates; float64, or a northing in the millions is only good to half a metre. */
  vertices: Float64Array;
  /** Three vertex indices to a triangle. */
  faces: Uint32Array;
}

export interface NamedMesh extends MeshData {
  name: string;
}

/** Throws the Problem `mesh.invalid` for a Mesh that would be written or walked wrong. */
export function checkMesh({ vertices, faces }: MeshData) {
  const bad = (reason: string) =>
    new Problem("mesh.invalid", `not a valid Mesh: ${reason}`, { reason });
  if (vertices.length % 3 !== 0 || faces.length % 3 !== 0)
    throw bad("vertices and faces come in threes");
  if (!vertices.every(Number.isFinite)) throw bad("a vertex is not finite");
  const n = vertices.length / 3;
  if (!faces.every((v) => v < n)) throw bad("a face names a vertex that is not there");
}
