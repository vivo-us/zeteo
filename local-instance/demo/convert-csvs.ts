// Converts the data files of Microsoft's AdventureWorks OLTP install script
// (AdventureWorks-oltp-install-script.zip) into files Postgres' `\copy ... CSV`
// reads, in place. A TypeScript port of update_csvs.rb from
// https://github.com/lorint/AdventureWorks-for-Postgres (commit b474991f0df1),
// whose install.sql then loads them; it gives byte-identical output.
//
// Original work by Lorin Thwaits, whose LICENSE reads:
//
//   Copyright (c) 2020 Polangeles LTD.
//
//   All rights reserved.
//
//   MIT License.
//
//   Permission is hereby granted, free of charge, to any person obtaining a
//   copy of this software and associated documentation files (the
//   "Software"), to deal in the Software without restriction, including
//   without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the
//   following conditions:
//
//   The above copyright notice and this permission notice shall be included
//   in all copies or substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
//   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
//   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
//   NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
//   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
//   USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// Usage (Node 23.6 or later runs TypeScript directly):
//   node convert-csvs.ts <folder with the extracted .csv files>
//
// What it changes, in the files whose first line asks for it:
// - a byte order mark at the start is removed;
// - files whose fields are separated by `+|` and records ended by `&|` (records
//   may span lines) become tab-separated lines; a field holding XML or a tab
//   is quoted, NULs are dropped (a lone NUL first field becomes `00`, hex for
//   an empty hierarchyid), and GIF data gets a `\x` prefix so it loads as
//   bytea;
// - files with `&|` line ends or geography data lose the `&|`, get `\x` before
//   the geography hex and Unix line ends;
// - double quotes are doubled in both cases, as CSV wants.

import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BOM = "﻿";

/** Ruby's whitespace for String#strip: NUL, \t, \n, \v, \f, \r and space. */
const STRIP_CHARS = "\0\t\n\v\f\r ";

const rubyStrip = (s: string): string => {
  let start = 0;
  let end = s.length;
  while (start < end && STRIP_CHARS.includes(s[start])) start++;
  while (end > start && STRIP_CHARS.includes(s[end - 1])) end--;
  return s.slice(start, end);
};

/** Ruby's String#split with a string: trailing empty fields are dropped. */
const rubySplit = (s: string, separator: string): string[] => {
  const parts = s.split(separator);
  while (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
};

/** The lines of a text, each with its `\n` (the last may have none), as Ruby's IO#each gives them. */
const linesOf = (text: string): string[] =>
  text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

const quoteField = (part: string, index: number): string => {
  // Some hierarchyid values hold an actual NUL; Postgres text cannot store
  // one, and install.sql expects hex text.
  const field = index === 0 && part === "\0" ? "00" : part.replaceAll("\0", "");
  const chars = Array.from(field);
  const last = chars[chars.length - 1];
  if (chars[0] === "<" && last === ">") return `"${field}"`;
  if (chars[1] === "<" && last === ">") return `"${chars.slice(1).join("")}"`;
  return field.includes("\t") ? `"${field}"` : field;
};

/**
 * The converted text of one data file, or null when the file needs no change
 * (it is then left as it is, as update_csvs.rb leaves it).
 */
export const convertCsv = (text: string): string | null => {
  const lines = linesOf(text);
  if (lines.length === 0) return null;

  let first = lines[0];
  const isPipes = first.includes("+|");
  let isNeeded = isPipes;
  let isCleaning = isPipes;
  if (first.startsWith(BOM)) {
    first = first.slice(BOM.length);
    isNeeded = true;
  }
  if (first.includes("&|") || first.includes("\tE6100000010C")) {
    isNeeded = true;
    isCleaning = true;
  }
  if (!isNeeded) return null;
  lines[0] = first;

  let output = "";
  if (isPipes) {
    let pending = "";
    for (let line of lines) {
      line = line
        .replaceAll("|474946383961", "|\\x474946383961") // GIF data
        .replaceAll('"', '""');
      let end: number;
      while ((end = line.indexOf("&|")) !== -1) {
        pending += rubyStrip(line.slice(0, end));
        output += rubySplit(pending, "+|").map(quoteField).join("\t") + "\n";
        pending = "";
        line = line.slice(end + 2);
      }
      if (rubyStrip(line) !== "") pending += line.replace(/\r?\n/g, "\\n");
    }
  } else if (isCleaning) {
    for (const line of lines) {
      output += line
        .replaceAll('"', '""')
        .replace(/&\|\n/g, "\n")
        .replace(/&\|\r\n/g, "\n")
        .replaceAll("\tE6100000010C", "\t\\xE6100000010C") // geography data
        .replace(/\r\n/g, "\n");
    }
  } else {
    output = lines.join("");
  }
  return output;
};

/** Converts every `.csv` in `folder` that needs it, in place; returns the names it changed. */
export const convertFolder = (folder: string): string[] => {
  const changed: string[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  for (const name of readdirSync(folder).sort()) {
    if (!name.endsWith(".csv")) continue;
    const path = join(folder, name);
    const bytes = readFileSync(path);
    // Only the first line decides; a file that needs no change is never
    // decoded as a whole, so one that isn't UTF-8 is left alone.
    const newline = bytes.indexOf(0x0a);
    const head = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
      newline === -1 ? bytes : bytes.subarray(0, newline + 1)
    );
    if (convertCsv(head) === null) continue;
    const converted = convertCsv(decoder.decode(bytes));
    if (converted === null) continue;
    writeFileSync(`${path}.tmp`, converted, "utf8");
    renameSync(`${path}.tmp`, path);
    changed.push(name);
  }
  return changed;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("usage: node convert-csvs.ts <folder>");
    process.exit(2);
  }
  for (const name of convertFolder(folder)) console.log(`Processing ${name}`);
}
