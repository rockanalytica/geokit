import { describe, expect, it } from "vitest";
import { type AttitudeColumns, proposeAttitudeColumns, readAttitudes } from "./attitudeTable";
import { cellNumber, parseCsv } from "./csv";
import { Problem } from "./problem";

describe("parseCsv", () => {
  it("finds the delimiter and the decimal mark, and keeps each cell as typed", () => {
    const t = parseCsv('\ufeffDip;Nota\r\n45,5;"a;b ""c"""\r\n\r\n 60 ;\r\n');
    expect(t).toEqual({
      header: ["Dip", "Nota"],
      rows: [
        ["45,5", 'a;b "c"'],
        ["60", ""],
      ],
      lines: [2, 4],
      delimiter: ";",
      decimal: ",",
    });
  });

  it("counts a line break within quotes as a line", () => {
    expect(parseCsv('a,b\n"x\ny",1\n2,3').lines).toEqual([2, 4]);
  });

  it("is not misled by thousands", () => {
    expect(parseCsv("x;d\n7.000;45,5").decimal).toBe(",");
    expect(parseCsv("x;d\n7.000.400,25;45").decimal).toBe(",");
    expect(parseCsv('x,d\n"1,234",45').decimal).toBe(".");
    expect(parseCsv("x;d\n7000.5;45").decimal).toBe(".");
    expect(parseCsv("x;d\n1;2", ",").decimal).toBe(",");
  });

  it("keeps a quote within a cell as it is", () => {
    const t = parseCsv('dip,note,dd\n10,2" wide,20\n30, "a, b" ,40\n50,30°15\'20",60');
    expect(t.rows).toEqual([
      ["10", '2" wide', "20"],
      ["30", "a, b", "40"],
      ["50", "30°15'20\"", "60"],
    ]);
  });

  it("refuses a quote never closed, which would take in every row after it", () => {
    const open = () => parseCsv('a,b\n1,2\n3,"x\n5,6\n');
    expect(open).toThrow(Problem);
    expect(open).toThrow("line 3");
  });

  it("finds the delimiter below blank lines", () => {
    expect(parseCsv("\n  \r\ndip;dd\n1;2")).toMatchObject({
      header: ["dip", "dd"],
      rows: [["1", "2"]],
      lines: [4],
    });
    expect(parseCsv("\tdip\n1\t2").delimiter).toBe("\t");
  });

  it("reads an empty file as an empty table", () => {
    expect(parseCsv("")).toMatchObject({ header: [], rows: [] });
  });
});

describe("cellNumber", () => {
  it.each([
    ["45", ".", 45],
    ["-4.5e1", ".", -45],
    ["7,000,400.25", ".", 7000400.25],
    ["7.000.400,25", ",", 7000400.25],
    ["-1.234", ",", -1234],
    ["45,5", ".", null],
    ["45.5", ",", null],
    ["1.2.3", ".", null],
    ["45°", ".", null],
    ["", ".", null],
    ["-", ".", null],
  ] as const)("%s with %s is %s", (cell, decimal, value) => {
    expect(cellNumber(cell, decimal)).toBe(value);
  });
});

describe("proposeAttitudeColumns", () => {
  it.each<[string, Partial<AttitudeColumns>]>([
    ["Dip,Dip Direction", { dip: 0, direction: 1, directionKind: "dip direction" }],
    [
      "ID;Mergulho (°);Direção_do_Mergulho",
      { dip: 1, direction: 2, directionKind: "dip direction" },
    ],
    ["strike,dip", { dip: 1, direction: 0, directionKind: "strike" }],
    ["strike,dip,dipdir", { dip: 1, direction: 2, directionKind: "dip direction" }],
    [
      "Este;Norte;Cota;dip;dd;quantity",
      { dip: 3, direction: 4, directionKind: "dip direction", position: [0, 1, 2], count: 5 },
    ],
    // no guess between dip direction and strike, nor at a place without a height
    ["azimute,mergulho,x,y", { dip: 1 }],
    ["direção,mergulho", { dip: 1 }],
    ["foo,bar", {}],
  ])("%s", (header, columns) => {
    expect(proposeAttitudeColumns(parseCsv(header).header)).toEqual(columns);
  });
});

describe("readAttitudes", () => {
  const plain: AttitudeColumns = { dip: 0, direction: 1, directionKind: "dip direction" };

  it("turns a strike with the dip to its right into a dip direction", () => {
    const t = parseCsv("dip,strike\n45,0\n30,300\n10,360");
    const { attitudes } = readAttitudes(t, { ...plain, directionKind: "strike" });
    expect(attitudes.map((a) => a.dipDirection)).toEqual([90, 30, 90]);
  });

  it("reads places and counts, with a decimal comma", () => {
    const t = parseCsv("dip;dd;x;y;z;n\n45,5;360;500.300,5;7.000.400,25;820;3");
    expect(readAttitudes(t, { ...plain, position: [2, 3, 4], count: 5 })).toEqual({
      attitudes: [
        { dip: 45.5, dipDirection: 0, position: [500300.5, 7000400.25, 820], count: 3, row: 0 },
      ],
      rejected: [],
    });
  });

  it("gives back every row it leaves out, with the cell and why", () => {
    const t = parseCsv("dip,dd\n45,90\n,10\n95,10\n\n45,north\n45\n0,361");
    const { attitudes, rejected } = readAttitudes(t, plain);
    expect(attitudes).toEqual([{ dip: 45, dipDirection: 90, count: 1, row: 0 }]);
    expect(rejected).toEqual([
      { row: 1, line: 3, column: 0, value: "", reason: "missing" },
      { row: 2, line: 4, column: 0, value: "95", reason: "out of range" },
      { row: 3, line: 6, column: 1, value: "north", reason: "not a number" },
      { row: 4, line: 7, column: 1, value: "", reason: "missing" },
      { row: 5, line: 8, column: 1, value: "361", reason: "out of range" },
    ]);
  });

  it("refuses a column the table has not", () => {
    expect(() => readAttitudes(parseCsv("dip,dd\n1,2"), { ...plain, dip: 7 })).toThrow(Problem);
  });
});
