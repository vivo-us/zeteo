// Field for field the saved-query views of the API. `source`, `query` and
// `sharedAt` are left out (never null) when they do not apply.

export interface SavedQuery {
  id: string;
  name: string;
  description: string;
  owner: { id: string; name: string | null };
  /** False when the viewer cannot run it now; then no `source` or `query`. */
  accessible: boolean;
  createdAt: string;
  updatedAt: string;
  /** Only when it was shared with the viewer. */
  sharedAt?: string;
  lastRunAt: string | null;
  youLastRanAt: string | null;
  /** Direct and group shares, on the admin list; absent until the server sends it. */
  shareCount?: number;
  /** Whether its owner made it available for dashboards. */
  availableForDashboards?: boolean;
  /** What uses it: on the single read, for its owner and admins. */
  usedBy?: { dashboards: number; savedPanels: number };
  source?: { id: string; slug: string };
  query?: unknown;
}

export type SavedQueryScope = "mine" | "shared";

export interface CreateSavedQuery {
  name: string;
  description?: string;
  query: unknown;
}

export interface UpdateSavedQuery {
  name?: string;
  description?: string;
  availableForDashboards?: boolean;
}

export interface ShareRef {
  type: "user" | "group";
  id: string;
}

export interface Share extends ShareRef {
  name: string | null;
  email?: string | null;
  sharedAt: string;
}

export interface ShareWarning {
  type: "user";
  id: string;
  accessible: false;
}

export interface ReplaceSharesResult {
  data: Share[];
  /** A saved query's answer only. */
  warnings?: ShareWarning[];
}

/** A saved query's answer; a dashboard's or saved panel's is the object itself, with no `warning`. */
export interface TransferResult {
  data?: SavedQuery;
  warning?: { accessible: false };
}
