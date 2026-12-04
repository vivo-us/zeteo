import { useAvailableSavedQueries } from "@/features/dashboards/api/useAvailableSavedQueries";
import { useCatalogColumns } from "@/features/dashboards/api/useCatalogColumns";
import { useMySavedQueries } from "@/hooks/savedQueries/useMySavedQueries";
import { useSavedPanels } from "@/features/dashboards/api/useSavedPanels";
import { useSavedQuery } from "@/hooks/savedQueries/useSavedQuery";
import { ruleFits } from "@/features/dashboards/utils/formatRules";
import { usePreview } from "@/features/dashboards/api/usePreview";
import { RowsLimitedPill } from "@/components/RowsLimitedPill";
import { ErrorNotice } from "@/components/ErrorNotice";
import { type SavedQuery } from "@/types/savedQueries";
import { toApiError, type ApiError } from "@/lib/api";
import { useEffect, useMemo, useState } from "react";
import { SectionHeader } from "./SectionHeader";
import { Chart } from "./charts/Chart";
import "./styles.css";
import {
  bucketColumn,
  defaultChart,
  suggestChart,
  timeColumnOptions,
} from "@/features/dashboards/utils/editing";
import type {
  ChartSettings,
  ChartType,
  SavedPanel,
} from "@/features/dashboards/api/types";
import {
  Button,
  Input,
  Modal,
  SearchSelect,
  Spinner,
  TextArea,
} from "@kosmeo-ui/react";
import {
  ChartFields,
  CHART_TYPES,
  Setting,
  problemsByField,
} from "./ChartFields";

/** What the editor hands back: an own panel's settings, a saved panel to link, or a section header's text. */
export type EditorValue =
  | {
      kind: "own";
      savedQueryId: string;
      chart: ChartSettings;
      timeColumn?: string;
      title?: string;
      name?: string;
      description?: string;
    }
  | { kind: "linked"; savedPanelId: string; title?: string }
  | { kind: "section"; title: string; subtitle?: string };

type Kind = EditorValue["kind"];

const KIND_LABELS: Record<Kind, string> = {
  own: "Saved query",
  linked: "Saved panel",
  section: "Section header",
};

export interface EditorInitial {
  kind?: Kind;
  savedQueryId?: string;
  savedPanelId?: string;
  chart?: ChartSettings;
  timeColumn?: string;
  title?: string;
  subtitle?: string;
  name?: string;
  description?: string;
}

interface PanelEditorProps {
  heading: string;
  submitLabel: string;
  /** A dashboard's panel (an optional title) or a saved panel (a name and description). */
  purpose: "dashboard" | "saved_panel";
  /** A new panel may link a saved panel instead. */
  allowLinked?: boolean;
  /** A new panel may be a section header instead. */
  allowSection?: boolean;
  initial?: EditorInitial;
  /** Saves; a rejection (an `ApiError`) stays in the editor, its problems beside their fields. */
  onSubmit: (value: EditorValue) => Promise<unknown>;
  onClose: () => void;
}

interface TimeOption {
  value: string | null;
  label: string;
}

const NO_TIME: TimeOption = { value: null, label: "No time column" };

/** Leaves out the settings left empty, so the server sees only what was set. */
const cleanChart = (chart: ChartSettings): ChartSettings =>
  Object.fromEntries(
    Object.entries(chart).filter(([, v]) => v !== undefined && v !== "")
  ) as unknown as ChartSettings;

const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name.localeCompare(b.name);

/**
 * The panel editor: pick a saved query (yours, or one available for
 * dashboards) or a saved panel, choose a chart (suggested from the result's
 * column types) and a time column (the saved query's reachable date and
 * timestamp columns), and see it live.
 */
export const PanelEditor = ({
  heading,
  submitLabel,
  purpose,
  allowLinked = false,
  allowSection = false,
  initial = {},
  onSubmit,
  onClose,
}: PanelEditorProps) => {
  const [kind, setKind] = useState<Kind>(initial.kind ?? "own");
  const [queryId, setQueryId] = useState(initial.savedQueryId ?? null);
  const [panelId, setPanelId] = useState(initial.savedPanelId ?? null);
  const [chart, setChart] = useState<ChartSettings | null>(
    initial.chart ?? null
  );
  const [timeColumn, setTimeColumn] = useState<string | null | undefined>(
    initial.kind === "own" || initial.chart
      ? (initial.timeColumn ?? null)
      : undefined
  );
  const [title, setTitle] = useState(initial.title ?? "");
  const [subtitle, setSubtitle] = useState(initial.subtitle ?? "");
  const [name, setName] = useState(initial.name ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);

  const linking = kind === "linked";
  const sectioning = kind === "section";
  const mine = useMySavedQueries();
  const available = useAvailableSavedQueries();
  const myPanels = useSavedPanels("mine");
  const sharedPanels = useSavedPanels("shared");
  const picked = useSavedQuery(queryId ?? "");
  const savedQuery = queryId ? picked.data : undefined;
  const catalog = useCatalogColumns(!linking && !!savedQuery?.source);

  const queryOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: SavedQuery[] = [];
    for (const sq of [...mine.items, ...available.items]) {
      if (!seen.has(sq.id)) {
        seen.add(sq.id);
        list.push(sq);
      }
    }
    if (savedQuery && !seen.has(savedQuery.id)) list.push(savedQuery);
    return list.sort(byName);
  }, [mine.items, available.items, savedQuery]);

  const mineIds = new Set(mine.items.map((q) => q.id));
  const myPanelIds = new Set(myPanels.items.map((p) => p.id));

  const panelOptions = useMemo(
    () =>
      [...myPanels.items, ...sharedPanels.items]
        .filter((p) => p.state === "ok")
        .sort(byName),
    [myPanels.items, sharedPanels.items]
  );
  const linkedPanel = panelOptions.find((p) => p.id === panelId) ?? null;

  const preview = usePreview(
    sectioning
      ? null
      : linking
        ? panelId
          ? { kind: "saved_panel", id: panelId }
          : null
        : queryId
          ? { kind: "savedQuery", id: queryId }
          : null
  );
  const columns = useMemo(() => preview.data?.columns ?? [], [preview.data]);

  const timeOptions = useMemo(
    () =>
      timeColumnOptions(
        savedQuery?.query,
        catalog.data?.find((s) => s.slug === savedQuery?.source?.slug)
      ),
    [savedQuery, catalog.data]
  );

  // A new saved query's first chart: the one its result suggests.
  useEffect(() => {
    if (linking || chart !== null || !preview.data) return;
    const type = suggestChart(preview.data.columns, preview.data.rows.length);
    setChart(defaultChart(type, preview.data.columns));
  }, [linking, chart, preview.data]);

  // Its first time column: the one behind a date bucket, when it can be used.
  useEffect(() => {
    if (linking || timeColumn !== undefined || !savedQuery || !catalog.data) {
      return;
    }
    const behind = bucketColumn(savedQuery.query);
    setTimeColumn(behind && timeOptions.includes(behind) ? behind : null);
  }, [linking, timeColumn, savedQuery, catalog.data, timeOptions]);

  const pickQuery = (sq: SavedQuery) => {
    if (sq.id === queryId) return;
    setQueryId(sq.id);
    setChart(null);
    setTimeColumn(undefined);
    setFailure(null);
  };

  const problems = problemsByField(failure?.problems);
  const linkedChart = linking ? linkedPanel?.chart : undefined;
  const shown = linking ? linkedChart : chart;

  const ready = sectioning
    ? title.trim() !== ""
    : linking
      ? panelId !== null
      : queryId !== null && chart !== null;
  const named = purpose === "dashboard" || name.trim() !== "";
  // Formatting rules are checked against the result once it is read.
  const unfinishedRules =
    !linking &&
    !sectioning &&
    chart?.type === "table" &&
    preview.data !== undefined &&
    (chart.formatRules ?? []).some(
      (rule) => !ruleFits(rule, new Map(columns.map((c) => [c.name, c.type])))
    );

  const submit = async () => {
    const trimmedTitle = title.trim();
    const trimmedSubtitle = subtitle.trim();
    const value: EditorValue = sectioning
      ? {
          kind: "section",
          title: trimmedTitle,
          ...(trimmedSubtitle && { subtitle: trimmedSubtitle }),
        }
      : linking
        ? {
            kind: "linked",
            savedPanelId: panelId!,
            ...(trimmedTitle && { title: trimmedTitle }),
          }
        : {
            kind: "own",
            savedQueryId: queryId!,
            chart: cleanChart(chart!),
            ...(timeColumn && { timeColumn: timeColumn }),
            ...(purpose === "dashboard" &&
              trimmedTitle && { title: trimmedTitle }),
            ...(purpose === "saved_panel" && {
              name: name.trim(),
              description,
            }),
          };
    setBusy(true);
    setFailure(null);
    try {
      await onSubmit(value);
      onClose();
    } catch (err) {
      setFailure(toApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const timeChoices: TimeOption[] = [
    NO_TIME,
    ...timeOptions.map((c) => ({ value: c, label: c })),
  ];
  const timeChosen =
    timeChoices.find((o) => o.value === (timeColumn ?? null)) ??
    (timeColumn ? { value: timeColumn, label: timeColumn } : NO_TIME);

  return (
    <Modal
      show
      title={heading}
      size="lg"
      onClose={onClose}
      dismissible={!busy}
      footerButtons={[
        <Button
          key="cancel"
          variant="secondary"
          fullWidth={false}
          disabled={busy}
          onClick={onClose}
        >
          Cancel
        </Button>,
        <Button
          key="submit"
          fullWidth={false}
          isLoading={busy}
          disabled={busy || !ready || !named || unfinishedRules}
          onClick={() => void submit()}
        >
          {submitLabel}
        </Button>,
      ]}
    >
      <div className="z-pe">
        <div className="z-pe-form">
          {purpose === "saved_panel" && (
            <>
              <Setting name="name" problems={problems}>
                <Input
                  label="Name"
                  value={name}
                  max={100}
                  onChange={(e) => setName(e.target.value)}
                />
              </Setting>
              <TextArea
                label="Description"
                value={description}
                max={2000}
                onChange={(e) => setDescription(e.target.value)}
              />
            </>
          )}
          {allowLinked && (
            <div
              className="z-pe-kind"
              role="group"
              aria-label="What the panel shows"
            >
              {(
                [
                  "own",
                  "linked",
                  ...(allowSection ? ["section"] : []),
                ] as Kind[]
              ).map((k) => (
                <Button
                  key={k}
                  size="sm"
                  variant={kind === k ? "primary" : "secondary"}
                  fullWidth={false}
                  aria-pressed={kind === k}
                  onClick={() => {
                    setKind(k);
                    setFailure(null);
                  }}
                >
                  {KIND_LABELS[k]}
                </Button>
              ))}
            </div>
          )}
          {sectioning ? (
            <>
              <Setting name="title" problems={problems}>
                <Input
                  label="Title"
                  value={title}
                  max={100}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Setting>
              <Setting name="subtitle" problems={problems}>
                <Input
                  label="Subtitle (optional)"
                  value={subtitle}
                  max={200}
                  onChange={(e) => setSubtitle(e.target.value)}
                />
              </Setting>
            </>
          ) : linking ? (
            <Setting name="saved_panel" problems={problems}>
              <SearchSelect<SavedPanel>
                label="Saved panel"
                longDropDown
                value={linkedPanel}
                options={panelOptions}
                getOptionLabel={(p) => p.name}
                getOptionKey={(p) => p.id}
                renderOption={(p) =>
                  myPanelIds.has(p.id) ? (
                    p.name
                  ) : (
                    <span>
                      {p.name}{" "}
                      <span className="z-muted">{p.owner.name ?? ""}</span>
                    </span>
                  )
                }
                disabled={!allowLinked && initial.kind === "linked"}
                onSelect={(p) => {
                  setPanelId(p.id);
                  setFailure(null);
                }}
              />
            </Setting>
          ) : (
            <Setting name="savedQuery" problems={problems}>
              <SearchSelect<SavedQuery>
                label="Saved query"
                longDropDown
                value={queryOptions.find((q) => q.id === queryId) ?? null}
                options={queryOptions}
                getOptionLabel={(q) => q.name}
                getOptionKey={(q) => q.id}
                renderOption={(q) =>
                  mineIds.has(q.id) ? (
                    q.name
                  ) : (
                    <span>
                      {q.name}{" "}
                      <span className="z-muted">{q.owner.name ?? ""}</span>
                    </span>
                  )
                }
                onSelect={pickQuery}
              />
            </Setting>
          )}
          {purpose === "dashboard" && !sectioning && (
            <Setting name="title" problems={problems}>
              <Input
                label="Title (optional)"
                value={title}
                max={100}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Setting>
          )}
          {!linking && !sectioning && chart && (
            <>
              <Setting name="type" problems={problems}>
                <SearchSelect<{ value: ChartType; label: string }>
                  label="Chart type"
                  longDropDown
                  value={CHART_TYPES.find((t) => t.value === chart.type)!}
                  options={CHART_TYPES}
                  getOptionLabel={(t) => t.label}
                  getOptionKey={(t) => t.value}
                  onSelect={(t) => setChart(defaultChart(t.value, columns))}
                />
              </Setting>
              <Setting name="timeColumn" problems={problems}>
                <SearchSelect<TimeOption>
                  label="Time column"
                  longDropDown
                  value={timeChosen}
                  options={timeChoices}
                  getOptionLabel={(o) => o.label}
                  getOptionKey={(o) => o.value ?? ""}
                  onSelect={(o) => setTimeColumn(o.value)}
                />
              </Setting>
              <ChartFields
                chart={chart}
                columns={columns}
                problems={problems}
                onChange={setChart}
              />
            </>
          )}
          {unfinishedRules && (
            <p className="z-pe-problem">
              Finish or remove the formatting rules marked above to save.
            </p>
          )}
          {failure && !failure.problems?.length && (
            <ErrorNotice error={failure} />
          )}
          {failure?.problems?.length ? (
            <p className="z-pe-problem">{failure.message}</p>
          ) : null}
        </div>
        <div className="z-pe-preview" aria-label="Preview">
          {sectioning && (
            <div className="z-pe-section">
              <SectionHeader
                panel={{
                  id: "preview",
                  tabId: "preview",
                  kind: "section",
                  x: 0,
                  y: 0,
                  w: 12,
                  h: 1,
                  title: title.trim() || "Section title",
                  ...(subtitle.trim() && { subtitle: subtitle.trim() }),
                  state: "ok",
                }}
              />
            </div>
          )}
          {preview.isFetching && <Spinner size="sm" />}
          <ErrorNotice error={preview.error} />
          {preview.data?.rowsLimited && <RowsLimitedPill />}
          {preview.data && shown && (
            <div className="z-pe-chart">
              <Chart chart={shown} result={preview.data} />
            </div>
          )}
          {!sectioning &&
            !preview.data &&
            !preview.isFetching &&
            !preview.error && (
              <p className="z-note">
                {linking
                  ? "Pick a saved panel to see it here."
                  : "Pick a saved query to see it here."}
              </p>
            )}
        </div>
      </div>
    </Modal>
  );
};
