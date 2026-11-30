// node --experimental-strip-types --test local-instance/demo/
// Each expected output is what update_csvs.rb (lorint/AdventureWorks-for-Postgres
// at b474991f0df1) wrote for the same input, run in ruby:3.3-alpine.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { convertCsv } from "./convert-csvs.ts";

const cases: Array<[string, string, string | null]> = [
  ["a file that needs nothing is left alone", "x\ty\n1\t2\n", null],
  ["a byte order mark is removed", "﻿a\tb\n1\t2\n", "a\tb\n1\t2\n"],
  [
    "`+|` fields and `&|` records become tab-separated lines; XML is quoted, quotes doubled",
    '1+|Ann+|<root a="1"/>+|2014-01-01&|\n2+|B "q"+|x<y>+|\u0000&|\n',
    '1\tAnn\t"<root a=""1""/>"\t2014-01-01\n2\tB ""q""\t"<y>"\n',
  ],
  [
    "a record spanning lines is joined with a literal \\n",
    "1+|line one\nline two+|z&|\n",
    "1\tline one\\nline two\tz\n",
  ],
  [
    "NULs are stripped, a field with a tab is quoted, empty trailing fields drop",
    "\u0000+|a\tb+|c+|&|\n",
    '\t"a\tb"\tc\n',
  ],
  [
    "GIF data gets a \\x prefix",
    "1+|474946383961ab&|\n",
    "1\t\\x474946383961ab\n",
  ],
  [
    "`&|` line ends go, quotes double, geography gets \\x, CRLF becomes LF",
    '1\tSome "quoted"&|\r\n2\tE6100000010Cdead&|\n',
    '1\tSome ""quoted""\n2\t\\xE6100000010Cdead\n',
  ],
  [
    "geography alone switches cleaning on",
    "1\tE6100000010Cbeef\r\n2\tok\r\n",
    "1\t\\xE6100000010Cbeef\n2\tok\n",
  ],
];

describe("convertCsv (a port of update_csvs.rb)", () => {
  for (const [name, input, expected] of cases) {
    it(name, () => assert.equal(convertCsv(input), expected));
  }
  it("an empty file needs nothing", () => assert.equal(convertCsv(""), null));
});
