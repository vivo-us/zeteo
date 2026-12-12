import { useManagedEnabled, useUploadsEnabled } from "@/lib/useUiConfig";
import { RequirePermission } from "@/components/RequirePermission";
import { NoAccessSection } from "@/components/NoAccessSection";
import { NotFound } from "@/components/NotFound";
import { Suspense, type ReactNode } from "react";
import { Spinner } from "@kosmeo-ui/react";
import { useAuth } from "@tereo-io/react";
import {
  AddDataPage,
  AddTablesPage,
  ManagedTableNewPage,
  MeasureEditPage,
  MeasureNewPage,
  MergedTableEditPage,
  MergedTableNewPage,
  MetricEditPage,
  MetricNewPage,
  ReuploadPage,
  SourceDetailPage,
  SourceLayout,
  SourceMeasuresPage,
  SourceMetricsPage,
  SourceNewPage,
  SourceRelationsPage,
  SourceTablePage,
  SourceTablesPage,
  SourceUploadsPage,
  UPLOADS_WRITE,
} from "@/features/sources";

const READ = "zeteo.sources.read";
const WRITE = "zeteo.sources.write";

const loading = (page: ReactNode) => (
  <Suspense fallback={<Spinner size="lg" />}>{page}</Suspense>
);

const guarded = (permission: string, page: ReactNode) => (
  <RequirePermission permission={permission}>{loading(page)}</RequirePermission>
);

/**
 * Admits whoever holds one of `admin`, or, while Uploads are on, one
 * holding `zeteo.uploads.write` (an upload's owner; zeteo decides which
 * sources are theirs). Anyone else sees what `admin[0]` would give them.
 */
const SourceGuard = ({
  admin,
  children,
}: {
  admin: string[];
  children: ReactNode;
}) => {
  const { hasPermission } = useAuth();
  const enabled = useUploadsEnabled();
  const asAdmin = admin.some((p) => hasPermission(p));
  const asOwner = hasPermission(UPLOADS_WRITE);
  if (asAdmin) return loading(children);
  if (asOwner && enabled === undefined) return <Spinner size="lg" />;
  if (asOwner && enabled) return loading(children);
  return <NoAccessSection permission={admin[0]!} />;
};

/** Pages only uploads have: not found while they are off. */
const UploadGuard = ({
  permissions,
  children,
}: {
  permissions: string[];
  children: ReactNode;
}) => {
  const { hasPermission } = useAuth();
  const enabled = useUploadsEnabled();
  if (enabled === undefined) return <Spinner size="lg" />;
  if (!enabled) return <NotFound />;
  if (!permissions.some((p) => hasPermission(p))) {
    return <NoAccessSection permission={permissions[0]!} />;
  }
  return loading(children);
};

/** The managed table designer: not found while managed tables are off. */
const ManagedGuard = ({ children }: { children: ReactNode }) => {
  const enabled = useManagedEnabled();
  if (enabled === undefined) return <Spinner size="lg" />;
  if (!enabled) return <NotFound />;
  return <>{children}</>;
};

// Changing an upload's tables: its owner, or a sources admin (zeteo decides).
const CHANGE_UPLOAD = [UPLOADS_WRITE, WRITE];

/**
 * A source's pages, of every type, beside the `/sources` list route; and Add
 * data. `sharingPage` is the Sharing tab, a parameter so tests can stub it.
 */
export const createSourceRoutes = (sharingPage: ReactNode) => [
  { path: "/sources/new", element: guarded(WRITE, <SourceNewPage />) },
  {
    path: "/sources/:sourceId",
    element: (
      <SourceGuard admin={[READ]}>
        <SourceLayout />
      </SourceGuard>
    ),
    children: [
      { index: true, element: loading(<SourceDetailPage />) },
      { path: "tables", element: loading(<SourceTablesPage />) },
      { path: "tables/:tableId", element: loading(<SourceTablePage />) },
      { path: "uploads", element: loading(<SourceUploadsPage />) },
      { path: "relations", element: loading(<SourceRelationsPage />) },
      { path: "measures", element: loading(<SourceMeasuresPage />) },
      { path: "metrics", element: loading(<SourceMetricsPage />) },
      { path: "sharing", element: loading(sharingPage) },
    ],
  },
  // Creating and changing a measure or metric: pages of their own, without the source's tabs.
  ...(
    [
      ["measures/new", <MeasureNewPage />],
      ["measures/:measureId/edit", <MeasureEditPage />],
      ["metrics/new", <MetricNewPage />],
      ["metrics/:metricId/edit", <MetricEditPage />],
    ] as const
  ).map(([path, page]) => ({
    path: `/sources/:sourceId/${path}`,
    element: <SourceGuard admin={[READ]}>{page}</SourceGuard>,
  })),
  {
    path: "/sources/:sourceId/add",
    element: (
      <UploadGuard permissions={CHANGE_UPLOAD}>
        <AddTablesPage />
      </UploadGuard>
    ),
  },
  {
    path: "/sources/:sourceId/managed/new",
    element: (
      <UploadGuard permissions={CHANGE_UPLOAD}>
        <ManagedGuard>
          <ManagedTableNewPage />
        </ManagedGuard>
      </UploadGuard>
    ),
  },
  {
    path: "/sources/:sourceId/merged/new",
    element: (
      <UploadGuard permissions={CHANGE_UPLOAD}>
        <MergedTableNewPage />
      </UploadGuard>
    ),
  },
  {
    path: "/sources/:sourceId/tables/:tableId/merged/edit",
    element: (
      <UploadGuard permissions={CHANGE_UPLOAD}>
        <MergedTableEditPage />
      </UploadGuard>
    ),
  },
  {
    path: "/sources/:sourceId/tables/:tableId/reupload",
    element: (
      <UploadGuard permissions={CHANGE_UPLOAD}>
        <ReuploadPage />
      </UploadGuard>
    ),
  },
  {
    // Add data is the person's own: under My Zeteo, beside My sources.
    path: "/my/data/new",
    element: (
      <UploadGuard permissions={[UPLOADS_WRITE]}>
        <AddDataPage />
      </UploadGuard>
    ),
  },
];
