// CSV as spreadsheets and field programs write it: RFC 4180 quoting, any of
// the usual delimiters, a header row, numbers with either decimal mark. Cells
// stay as they were typed, so what cannot be used can be shown as it is.

import { Problem } from "./problem";

export interface CsvTable {
  header: string[];
  /** Each row's cells as typed, trimmed. Blank rows are left out. */
  rows: string[][];
  /** The line of the file each row starts on, from 1. */
  lines: number[];
  delimiter: string;
  /** The mark its numbers are written with, as found in the file. */
  decimal: "." | ",";
}

/**
 * The table in `text`; `decimal` where the person says which mark it is. A
 * quote counts only where it begins a cell: within one (2" wide) it is text.
 * Throws the Problem `csv.open_quote`, with its `line`, for a quoted cell
 * that never ends.
 */
export function parseCsv(text: string, decimal?: "." | ","): CsvTable {
  const body = text.replace(/^\ufeff/, "");
  const delimiter = detectDelimiter(/^.*\S.*$/m.exec(body)?.[0] ?? "");
  const records: { cells: string[]; line: number }[] = [];
  let cells: string[] = [];
  let field = "";
  let quoted = false;
  let opened = 1;
  let line = 1;
  let start = 1;
  const end = () => {
    cells.push(field.trim());
    if (cells.some((c) => c !== "")) records.push({ cells, line: start });
    cells = [];
    field = "";
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] as string;
    const newline = ch === "\n" || (ch === "\r" && body[i + 1] !== "\n");
    if (newline) line++;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (body[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && field.trim() === "") {
      quoted = true;
      opened = line;
    } else if (ch === delimiter) {
      cells.push(field.trim());
      field = "";
    } else if (newline) {
      end();
      start = line;
    } else if (ch !== "\r") field += ch;
  }
  if (quoted)
    throw new Problem("csv.open_quote", `the quote opened on line ${opened} is never closed`, {
      line: opened,
    });
  end();
  const header = records.shift()?.cells ?? [];
  const rows = records.map((r) => r.cells);
  return {
    header,
    rows,
    lines: records.map((r) => r.line),
    delimiter,
    decimal: decimal ?? detectDecimal(rows.slice(0, 500).flat(), delimiter),
  };
}

function detectDelimiter(firstLine: string): string {
  let best = ",";
  for (const d of [";", "\t", "|"])
    if (firstLine.split(d).length > firstLine.split(best).length) best = d;
  return best;
}

/** "," where some values read as decimals only with a comma, and none only with a point. */
function detectDecimal(samples: readonly string[], delimiter: string): "." | "," {
  let comma = 0;
  let point = 0;
  for (const s of samples) {
    // "7.000" may be seven thousand: it says nothing by itself
    if (/^[-+]?\d+\.\d+(e[-+]?\d+)?$/i.test(s) && !/^[-+]?[1-9]\d{0,2}\.\d{3}$/.test(s)) point++;
    // in a file delimited by ",", so may a quoted "1,234"
    else if (
      /^[-+]?(\d*|\d{1,3}(\.\d{3})+),\d+(e[-+]?\d+)?$/i.test(s) &&
      (delimiter !== "," || !/^[-+]?\d{1,3},\d{3}$/.test(s))
    )
      comma++;
  }
  return comma > 0 && point === 0 ? "," : ".";
}

/** A cell as a number, its thousands grouped or not; null where it is not one. */
export function cellNumber(cell: string, decimal: "." | ","): number | null {
  const group = decimal === "," ? "." : ",";
  let s = cell;
  const whole = s.split(decimal)[0] ?? "";
  if (whole.includes(group)) {
    const [head, ...rest] = whole.replace(/^[-+]/, "").split(group);
    if (!/^\d{1,3}$/.test(head ?? "") || !rest.every((g) => /^\d{3}$/.test(g))) return null;
    s = whole.replaceAll(group, "") + s.slice(whole.length);
  }
  s = s.replace(decimal, ".");
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : null;
}
