import type {
  IdFilter,
  ListOptions,
  RangeFilter,
  TextFilter,
} from "./common.js";
import type {
  ChartProblem,
  ChartSettings,
  PanelState,
  TimeRangeKey,
} from "./dashboards.js";

/**
 * A chart on a saved query that dashboards can link. `chart`, `timeColumn`
 * and `savedQueryId` are present only when `state` is `ok` (never null);
 * nothing of why a viewer cannot run it is carried.
 */
export interface SavedPanel {
  id: string;
  name: string;
  description: string;
  owner: { id: string; name: string | null };
  state: PanelState;
  message?: string;
  chart?: ChartSettings;
  timeColumn?: string;
  savedQueryId?: string;
  problems?: ChartProblem[];
  /** For its owner and `zeteo.dashboards.read`. */
  usedBy?: { dashboards: number };
  createdAt: string;
  updatedAt: string;
  /** When it was first shared with the viewer; present only when it was. */
  sharedAt?: string;
  /** Present only when the viewer may see the share list. */
  shareCount?: number;
}

export interface ListSavedPanelsOptions extends ListOptions<
  "createdAt" | "updatedAt" | "name",
  {
    name?: TextFilter;
    /** `scope: "all"` only. */
    ownerId?: IdFilter;
    savedQueryId?: IdFilter;
    createdAt?: RangeFilter;
    updatedAt?: RangeFilter;
  }
> {
  /** `mine` (the default), `shared` with the caller, or `all` (`zeteo.dashboards.read`). */
  scope?: "mine" | "shared" | "all";
}

export interface CreateSavedPanelRequest {
  /** 1 to 100 characters, trimmed; unique per owner, whatever the case. */
  name: string;
  /** At most 2000 characters; the API's default is `""`. */
  description?: string;
  savedQueryId: string;
  chart: ChartSettings;
  /** A date or timestamp column of the saved query's result. */
  timeColumn?: string;
}

/** At least one field. */
export interface UpdateSavedPanelRequest {
  name?: string;
  description?: string;
  savedQueryId?: string;
  chart?: ChartSettings;
  /** Null removes the time column. */
  timeColumn?: string | null;
}

export interface CopySavedPanelRequest {
  name: string;
}

/** What `dashboards.savePanel` takes: the new saved panel's name and description. */
export interface SaveAsSavedPanelRequest {
  name: string;
  description?: string;
}

export interface PreviewSavedPanelRequest {
  /** Applied to the saved panel's time column when it has one; none runs it unfiltered. */
  timeRange?: TimeRangeKey;
}
