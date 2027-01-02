// Polygons or Polylines from a table, one corner to a row: the columns and the
// kind are proposed, for a person to confirm, as an Attitude table's are.

import { findColumn, findNameColumn } from "./attitudeTable";
import { type CsvTable, cellNumber } from "./csv";
import { endsMeet, Gathering, type LeftOut, type Place, type ReadLines } from "./lines";
import { Problem } from "./problem";

export interface LineColumns {
  x: number;
  y: number;
  /** Absent: every corner at elevation 0. */
  z?: number;
  /** Rows of one name are one line, in the order they come; absent: the whole table is one. */
  name?: number;
}

/** The columns a header seems to name, in English, Portuguese or Spanish; one it cannot tell is left out. */
export function proposeLineColumns(header: readonly string[]): Partial<LineColumns> {
  const out: Partial<LineColumns> = {};
  for (const what of ["x", "y", "z", "name"] as const) {
    const at = what === "name" ? findNameColumn(header) : findColumn(header, what);
    if (at !== undefined) out[what] = at;
  }
  return out;
}

interface Line {
  name: string;
  /** The line of the file it begins on, or of what is wrong with it. */
  at: number;
  corners: Place[];
  wrong: LeftOut["reason"] | null;
}

function linesOf(table: CsvTable, { x, y, z, name }: LineColumns): Line[] {
  for (const column of [x, y, z, name])
    if (column !== undefined && !(column in table.header))
      throw new Problem("table.no_column", `the table has no column ${column}`, { column });
  const lines = new Map<string, Line>();
  for (const [row, cells] of table.rows.entries()) {
    const own = name === undefined ? "" : (cells[name] ?? "");
    const at = table.lines[row] as number;
    const line = lines.get(own) ?? { name: own, at, corners: [], wrong: null };
    lines.set(own, line);
    if (line.wrong) continue;
    const corner = [x, y, z].map((c) =>
      c === undefined ? 0 : cellNumber(cells[c] ?? "", table.decimal),
    );
    if (name !== undefined && own === "") line.wrong = "no name";
    else if (corner.includes(null)) Object.assign(line, { wrong: "not a number", at });
    else line.corners.push(corner as Place);
  }
  return [...lines.values()];
}

/** Polygons where every line of the table ends where it began, else Polylines: for the person to confirm. */
export function proposeLineKind(table: CsvTable, columns: LineColumns): "polygon" | "polyline" {
  const lines = linesOf(table, columns).filter((l) => !l.wrong);
  return lines.length > 0 && lines.every((l) => endsMeet(l.corners)) ? "polygon" : "polyline";
}

/**
 * The table's lines, by the columns and the kind confirmed. One with a corner
 * that is not three numbers is left out whole, since without it the line would
 * have another shape. Throws the Problem `table.no_column`.
 */
export function readLines(
  table: CsvTable,
  columns: LineColumns,
  kind: "polygon" | "polyline",
): ReadLines {
  const found = new Gathering();
  for (const { name, at, corners, wrong } of linesOf(table, columns))
    if (wrong) found.leave(name, at, wrong);
    else found[kind]({ name, attributes: {} }, at, corners);
  return found.result;
}
