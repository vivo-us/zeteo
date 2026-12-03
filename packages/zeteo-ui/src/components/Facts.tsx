import { formatRelative } from "@/utils/formatRelative";
import { formatDate } from "@/utils/formatDate";
import type { ReactNode } from "react";
import "./Facts.css";

export type Row = [string, ReactNode];

/** A source's facts, term and value, as its overview shows them. */
export const Facts = ({ rows }: { rows: Row[] }) => (
  <dl className="z-source-facts">
    {rows.map(([term, value]) => (
      <div key={term}>
        <dt>{term}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

export const When = ({ iso }: { iso: string | null }) =>
  iso ? (
    <time dateTime={iso} title={formatDate(iso)}>
      {formatRelative(iso)}
    </time>
  ) : (
    <>—</>
  );
