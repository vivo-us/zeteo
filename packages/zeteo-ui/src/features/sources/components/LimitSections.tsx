import { formatDuration } from "@/utils/formatDuration";
import { Facts, type Row } from "@/components/Facts";
import { BorderedSection } from "@kosmeo-ui/react";
import { formatCount } from "@/utils/sourceLabels";
import type { Source } from "@/types/sources";

const timeLimit = (ms: number) =>
  ms % 60_000 === 0 ? `${ms / 60_000} min` : formatDuration(ms);

const rowCount = (n: number) => `${formatCount(n)} ${n === 1 ? "row" : "rows"}`;

/** A source's Querying and Exports limits, the same for every type of source; Edit in the header changes them. */
export const LimitSections = ({ source }: { source: Source }) => {
  const exportRows: Row[] = source.export_enabled
    ? [
        ["Exports", "On"],
        ["Row cap", rowCount(source.export_row_cap)],
        ["Exports at once", formatCount(source.export_concurrency)],
      ]
    : [["Exports", "Off"]];

  return (
    <>
      <BorderedSection title="Querying" as="h2">
        <Facts
          rows={[
            ["Time limit", timeLimit(source.timeout_ms)],
            ["Row cap", rowCount(source.row_cap)],
            ["Queries at once", formatCount(source.query_concurrency)],
          ]}
        />
      </BorderedSection>
      <BorderedSection title="Exports" as="h2">
        <Facts rows={exportRows} />
      </BorderedSection>
    </>
  );
};
