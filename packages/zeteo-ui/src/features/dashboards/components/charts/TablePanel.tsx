import type { RunResult, TableSettings } from "@/features/dashboards/api/types";
import { cellColor, rowColors } from "@/features/dashboards/utils/formatRules";
import { formatNumber } from "./toOption";
import { Table } from "@kosmeo-ui/react";
import { useMemo } from "react";
import "./styles.css";

const pad = (n: number) => String(n).padStart(2, "0");

/** A timestamp as "YYYY-MM-DD HH:MM" in the viewer's zone; as given when it does not parse. */
function localTimestamp(value: unknown): string {
  const d =
    typeof value === "string" || typeof value === "number"
      ? new Date(value)
      : null;
  if (!d || Number.isNaN(d.getTime())) return String(value);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

/** A cell's text by its column type; null is empty. */
export function cell(value: unknown, type: string, decimals?: number): string {
  if (value === null || value === undefined) return "";
  if (type === "number") return formatNumber(value, decimals);
  if (type === "timestamp") return localTimestamp(value);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * The result as a table: all columns, or the chosen ones in the chosen order,
 * with rows and cells coloured by the chart's formatting rules.
 */
export function TablePanel({
  chart,
  result,
}: {
  chart: TableSettings;
  result: RunResult;
}) {
  const colors = useMemo(
    () => rowColors(chart.formatRules, result.columns, result.rows),
    [chart.formatRules, result.columns, result.rows]
  );
  const names = chart.columns ?? result.columns.map((c) => c.name);
  const missing = names.find((n) => !result.columns.some((c) => c.name === n));
  if (missing !== undefined)
    return (
      <p className="z-chart-note">
        The result has no column &quot;{missing}&quot;.
      </p>
    );
  const columns = names.map((name) => {
    const index = result.columns.findIndex((c) => c.name === name);
    const type = result.columns[index].type;
    return {
      title: name,
      // Numbers line up by their digits.
      ...(type === "number" && { align: "right" as const }),
      cellElement: (row: unknown[], i: number) => {
        const text = cell(row[index], type, chart.decimals);
        const color = cellColor(colors[i], name);
        // The cell's background is painted from this mark (styles.css).
        return color ? (
          <span className="z-format" data-format-color={color}>
            {text}
          </span>
        ) : (
          text
        );
      },
    };
  });
  return (
    <div className="z-table-panel">
      <Table<unknown[]>
        columns={columns}
        rows={result.rows}
        rowKey={(_, i) => i}
        maxHeight="100%"
        striped
      />
    </div>
  );
}
