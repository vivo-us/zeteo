import type { CatalogSource, CatalogTable } from "@/app/my/api/types";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { RowsLimitedPill } from "@/components/RowsLimitedPill";
import { ErrorNotice } from "@/components/ErrorNotice";
import { sourceTypeName } from "@/utils/sourceLabels";
import { useCatalog } from "@/app/my/api/useCatalog";
import { Spinner } from "@kosmeo-ui/react";
import type { CSSProperties } from "react";
import { useState } from "react";
import {
  faChevronDown,
  faChevronRight,
} from "@fortawesome/free-solid-svg-icons";

/** Past this many characters a table's name is cut, in full in its tooltip. */
const MAX_NAME_CH = 40;

/**
 * The tables by schema, in the catalogue's order. An upload source's schema
 * is Zeteo's own storage, not a name its owner gave, so its tables are one
 * group without a heading.
 */
const bySchema = (
  source: CatalogSource
): { schema: string | undefined; tables: CatalogTable[] }[] => {
  if (source.type === "upload")
    return [{ schema: undefined, tables: source.tables }];
  const groups = new Map<string | undefined, CatalogTable[]>();
  for (const t of source.tables) {
    const group = groups.get(t.schemaName) ?? [];
    group.push(t);
    groups.set(t.schemaName, group);
  }
  return [...groups].map(([schema, tables]) => ({ schema, tables }));
};

const TableGrid = ({
  tables,
  label,
}: {
  tables: CatalogTable[];
  label: string;
}) => {
  if (tables.length === 0) return null;
  // Columns as wide as the longest name (a monospace character is about
  // 0.62em), so no name breaks inside a word.
  const longest = Math.max(...tables.map((t) => t.name.length));
  const style = {
    "--z-catalog-col": `${(Math.min(longest, MAX_NAME_CH) * 0.62 + 1).toFixed(1)}em`,
  } as CSSProperties;
  return (
    <ul className="z-catalog-tables" aria-label={label} style={style}>
      {tables.map((t) => (
        <li key={t.name}>
          <code className="z-catalog-table-name" title={t.name}>
            {t.name}
          </code>
          {t.rowsLimited && (
            <>
              {" "}
              <RowsLimitedPill reason={t.rowsLimitedReason} />
            </>
          )}
          {t.measures && t.measures.length > 0 && (
            <ul
              className="z-catalog-measures"
              aria-label={`Measures on ${t.name}`}
            >
              {t.measures.map((m) => (
                <li key={m.name}>
                  <code>{m.name}</code>{" "}
                  <span className="z-muted">{m.description}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
};

const SourceRow = ({ source }: { source: CatalogSource }) => {
  const [open, setOpen] = useState(false);
  const count = source.tables.length;
  return (
    <li className="z-catalog-source">
      <button
        type="button"
        className="z-catalog-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <FontAwesomeIcon
          className="z-catalog-chevron"
          icon={open ? faChevronDown : faChevronRight}
          aria-hidden
        />
        <span className="z-catalog-name">{source.name}</span>
        <span className="z-catalog-count">
          {sourceTypeName(source.type)} · {count}{" "}
          {count === 1 ? "table" : "tables"}
        </span>
      </button>
      {open && source.metrics && source.metrics.length > 0 && (
        <ul
          className="z-catalog-measures"
          aria-label={`Metrics in ${source.name}`}
        >
          {source.metrics.map((m) => (
            <li key={m.name}>
              <code>{m.name}</code>{" "}
              <span className="z-muted">{m.description}</span>
            </li>
          ))}
        </ul>
      )}
      {open &&
        bySchema(source).map(({ schema, tables }) =>
          schema === undefined ? (
            <TableGrid
              key=""
              tables={tables}
              label={`Tables in ${source.name}`}
            />
          ) : (
            <section key={schema} className="z-catalog-schema">
              <h4 className="z-catalog-schema-name">{schema}</h4>
              <TableGrid tables={tables} label={`Tables in ${schema}`} />
            </section>
          )
        )}
    </li>
  );
};

export const CatalogList = () => {
  const catalog = useCatalog();
  return (
    <>
      {catalog.isLoading && <Spinner size="sm" />}
      <ErrorNotice error={catalog.error} />
      {catalog.data?.length === 0 && (
        <p className="z-note">
          You have no access to any data yet. Ask an admin to grant it.
        </p>
      )}
      {catalog.data && catalog.data.length > 0 && (
        <ul className="z-catalog-list">
          {catalog.data.map((s) => (
            <SourceRow key={s.slug} source={s} />
          ))}
        </ul>
      )}
    </>
  );
};
