import type { SavedQueryRow } from "../utils/db/savedQueries.js";

export interface SavedQueryViewOptions {
  /** Whether the viewer may run it: it plans against what they are granted. */
  accessible: boolean;
  /** From the directory; null when it could not be looked up. */
  ownerName: string | null;
  /** The saved query's source slug; read only when the view may show it. */
  sourceSlug: string | null;
  /** The viewer may read sources (`zeteo.sources.read`), so the source is shown even when they cannot run the saved query. */
  showSource: boolean;
  /** How many shares it has; given only when the viewer may see the share list (the owner, or `zeteo.saved_queries.read`). */
  shareCount?: number;
  /** What uses it; given only on the single read, for the owner and `zeteo.saved_queries.read`. */
  usedBy?: { dashboards: number; savedPanels: number };
}

/**
 * A saved query as a viewer sees it. `source` and `query` are left out, not
 * null, unless the viewer has access; an admin who reads sources sees `source`
 * regardless, but never `query`. `shareCount` is left out unless given.
 */
export const savedQueryView = (
  row: SavedQueryRow,
  {
    accessible,
    ownerName,
    sourceSlug,
    showSource,
    shareCount,
    usedBy,
  }: SavedQueryViewOptions
) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  owner: { id: row.ownerId, name: ownerName },
  accessible,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  ...(row.sharedAt && { sharedAt: row.sharedAt.toISOString() }),
  availableForDashboards: row.availableForDashboards,
  lastRunAt: row.lastRunAt?.toISOString() ?? null,
  youLastRanAt: row.userLastRunAt?.toISOString() ?? null,
  ...((accessible || showSource) &&
    sourceSlug !== null && { source: { id: row.sourceId, slug: sourceSlug } }),
  ...(accessible && { query: row.query }),
  ...(shareCount !== undefined && { shareCount: shareCount }),
  ...(usedBy && {
    usedBy: {
      dashboards: usedBy.dashboards,
      savedPanels: usedBy.savedPanels,
    },
  }),
});

export type SavedQueryView = ReturnType<typeof savedQueryView>;
