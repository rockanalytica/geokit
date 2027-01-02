// Attitudes from a table: which columns hold them is proposed from the
// header, for a person to confirm, and never settled here; and every row
// that cannot be used is given back with why.

import { type CsvTable, cellNumber } from "./csv";
import { Problem } from "./problem";

/** How a direction column is written: down the dip, or along the strike with the dip to its right. */
export type DirectionKind = "dip direction" | "strike";

export interface AttitudeColumns {
  /** Columns by number, from 0. */
  dip: number;
  direction: number;
  directionKind: DirectionKind;
  /** Where each was measured: all three or none. */
  position?: [number, number, number];
  /** How many Attitudes each row stands for. */
  count?: number;
}

export interface TableAttitude {
  dipDirection: number;
  dip: number;
  position?: [number, number, number];
  /** 1 where there is no column for it. */
  count: number;
  /** Its row in the table, from 0, for the app's own columns. */
  row: number;
}

export interface RejectedRow {
  row: number;
  /** Its line in the file, from 1. */
  line: number;
  column: number;
  /** What the cell held, as typed. */
  value: string;
  reason: "missing" | "not a number" | "out of range";
}

const NAMES: Record<string, readonly string[]> = {
  dip: ["dip", "dip angle", "mergulho", "angulo de mergulho", "buzamiento"],
  dipDirection: [
    ...["dip direction", "dip dir", "dipdirection", "dipdir", "dip azimuth", "dd"],
    ...["direcao do mergulho", "direcao de mergulho", "direcao mergulho", "rumo do mergulho"],
    ...["sentido do mergulho", "azimute do mergulho", "direccion de buzamiento"],
  ],
  strike: ["strike", "strike rhr", "rhr strike", "rumbo"],
  x: ["x", "east", "easting", "este", "leste", "utm e", "coord x"],
  y: ["y", "north", "northing", "norte", "utm n", "coord y"],
  z: ["z", "elev", "elevation", "cota", "elevacao", "altitude", "rl", "coord z"],
  name: ["name", "polygon name", "line name", "nome", "nombre"],
  id: [
    ...["id", "polygon", "polygon id", "polyline", "line", "line id"],
    ...["poligono", "linha", "linea"],
  ],
  count: ["count", "quantity", "qty", "quantidade", "contagem"],
};

/** A header as compared: no accents, capitals, units in brackets or joining marks. */
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\(.*?\)|\[.*?\]/g, "")
    .toLowerCase()
    .replace(/[\s_.-]+/g, " ")
    .trim();

/** The first column with a name known for `what`, one of `NAMES`. */
export function findColumn(header: readonly string[], what: string): number | undefined {
  const at = header.findIndex((h) => NAMES[what]?.includes(plain(h)));
  return at < 0 ? undefined : at;
}

/** The column that names what a row is of: a name before a number. */
export const findNameColumn = (header: readonly string[]) =>
  findColumn(header, "name") ?? findColumn(header, "id");

/**
 * The columns a header seems to name, in English, Portuguese or Spanish, for
 * the app to show and the person to confirm; one it cannot tell is left out.
 * A bare "azimuth" or "direção" is: some tables mean the dip direction by it
 * and some the strike, and the Attitudes would come out 90° wrong.
 */
export function proposeAttitudeColumns(header: readonly string[]): Partial<AttitudeColumns> {
  const find = (what: string) => findColumn(header, what);
  const [dip, dipDirection, strike, count] = ["dip", "dipDirection", "strike", "count"].map(find);
  const [x, y, z] = ["x", "y", "z"].map(find);
  const out: Partial<AttitudeColumns> = {};
  if (dip !== undefined) out.dip = dip;
  const direction = dipDirection ?? strike;
  if (direction !== undefined) {
    out.direction = direction;
    out.directionKind = dipDirection === undefined ? "strike" : "dip direction";
  }
  if (x !== undefined && y !== undefined && z !== undefined) out.position = [x, y, z];
  if (count !== undefined) out.count = count;
  return out;
}

/**
 * The Attitudes of a table by the columns confirmed, and the rows left out,
 * each with the first cell that was wrong. A row is left out for any column
 * asked of it: with no place, say, when `position` is given. Throws the
 * Problem `table.no_column` for a column the table has not.
 */
export function readAttitudes(
  table: CsvTable,
  columns: AttitudeColumns,
): { attitudes: TableAttitude[]; rejected: RejectedRow[] } {
  const { dip, direction, directionKind, position, count } = columns;
  const asked: { column: number; fits: (v: number) => boolean }[] = [
    { column: dip, fits: (v) => v >= 0 && v <= 90 },
    { column: direction, fits: (v) => v >= 0 && v <= 360 },
    ...(position ?? []).map((column) => ({ column, fits: () => true })),
    ...(count === undefined ? [] : [{ column: count, fits: (v: number) => v > 0 }]),
  ];
  for (const { column } of asked)
    if (!(column in table.header))
      throw new Problem("table.no_column", `the table has no column ${column}`, { column });

  const attitudes: TableAttitude[] = [];
  const rejected: RejectedRow[] = [];
  for (const [row, cells] of table.rows.entries()) {
    const values: number[] = [];
    for (const { column, fits } of asked) {
      const value = cells[column] ?? "";
      const v = cellNumber(value, table.decimal);
      if (v !== null && fits(v)) {
        values.push(v);
        continue;
      }
      const reason = value === "" ? "missing" : v === null ? "not a number" : "out of range";
      rejected.push({ row, line: table.lines[row] as number, column, value, reason });
      break;
    }
    if (values.length < asked.length) continue;
    const [d, a, ...rest] = values as [number, number, ...number[]];
    attitudes.push({
      dip: d,
      dipDirection: (directionKind === "strike" ? a + 90 : a) % 360,
      ...(position ? { position: rest.slice(0, 3) as [number, number, number] } : {}),
      count: count === undefined ? 1 : (rest.at(-1) as number),
      row,
    });
  }
  return { attitudes, rejected };
}
