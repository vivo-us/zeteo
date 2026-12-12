import { ManagedTableNewPage } from "@/features/sources/tables/components/ManagedTableDesigner";
import { SourceDetailPage } from "@/features/sources/components/SourceDetailPage";
import { SourceLayout } from "@/features/sources/components/SourceLayout";
import { Route, Routes } from "react-router";
import {
  SourceRelationsPage,
  SourceTablePage,
  SourceTablesPage,
  SourceUploadsPage,
} from "@/features/sources/components/SourceTabs";

/**
 * A source's routes as `app/routes/sources.tsx` nests them, plus the pages
 * tests navigate to. The Sharing tab is composed in the app and tested there.
 */
export const SourceTestRoutes = () => (
  <Routes>
    <Route path="/sources/:sourceId" element={<SourceLayout />}>
      <Route index element={<SourceDetailPage />} />
      <Route path="tables" element={<SourceTablesPage />} />
      <Route path="tables/:tableId" element={<SourceTablePage />} />
      <Route path="uploads" element={<SourceUploadsPage />} />
      <Route path="relations" element={<SourceRelationsPage />} />
      <Route path="sharing" element={<p>Sharing page</p>} />
    </Route>
    <Route
      path="/sources/:sourceId/managed/new"
      element={<ManagedTableNewPage />}
    />
    <Route path="/my" element={<p>My Zeteo</p>} />
    <Route path="/sources" element={<p>Sources list</p>} />
    <Route path="/sources/:sourceId/add" element={<p>Add tables page</p>} />
    <Route
      path="/sources/:sourceId/merged/new"
      element={<p>Add merged table page</p>}
    />
    <Route
      path="/sources/:sourceId/tables/:tableId/reupload"
      element={<p>Re-upload page</p>}
    />
  </Routes>
);
