import { lazy } from "react";

// Lazy, so the app's route table can import the barrel without loading the pages.

export const SourcesPage = lazy(() =>
  import("./SourcesPage").then((m) => ({
    default: m.SourcesPage,
  }))
);
export const SourceLayout = lazy(() =>
  import("./SourceLayout").then((m) => ({
    default: m.SourceLayout,
  }))
);
export const SourceDetailPage = lazy(() =>
  import("./SourceDetailPage").then((m) => ({
    default: m.SourceDetailPage,
  }))
);
export const SourceNewPage = lazy(() =>
  import("./SourceFormPages").then((m) => ({
    default: m.SourceNewPage,
  }))
);

const tab = (
  name:
    | "SourceTablesPage"
    | "SourceTablePage"
    | "SourceRelationsPage"
    | "SourceMeasuresPage"
    | "SourceMetricsPage"
    | "SourceUploadsPage"
) =>
  lazy(() =>
    import("./SourceTabs").then((m) => ({
      default: m[name],
    }))
  );
export const SourceTablesPage = tab("SourceTablesPage");
export const SourceTablePage = tab("SourceTablePage");
export const SourceRelationsPage = tab("SourceRelationsPage");
export const SourceMeasuresPage = tab("SourceMeasuresPage");
export const SourceMetricsPage = tab("SourceMetricsPage");
export const SourceUploadsPage = tab("SourceUploadsPage");

const measurePage = (
  name:
    "MeasureNewPage" | "MeasureEditPage" | "MetricNewPage" | "MetricEditPage"
) =>
  lazy(() =>
    import("@/features/sources/measures").then((m) => ({ default: m[name] }))
  );
export const MeasureNewPage = measurePage("MeasureNewPage");
export const MeasureEditPage = measurePage("MeasureEditPage");
export const MetricNewPage = measurePage("MetricNewPage");
export const MetricEditPage = measurePage("MetricEditPage");

const addDataPage = (name: "AddDataPage" | "AddTablesPage" | "ReuploadPage") =>
  lazy(() =>
    import("@/features/sources/upload/components/AddDataPage").then((m) => ({
      default: m[name],
    }))
  );
export const AddDataPage = addDataPage("AddDataPage");
export const AddTablesPage = addDataPage("AddTablesPage");
export const ReuploadPage = addDataPage("ReuploadPage");

export const MergedTableNewPage = lazy(() =>
  import("@/features/sources/upload/components/MergedTablePage").then((m) => ({
    default: m.MergedTableNewPage,
  }))
);
export const MergedTableEditPage = lazy(() =>
  import("@/features/sources/upload/components/MergedTablePage").then((m) => ({
    default: m.MergedTableEditPage,
  }))
);

export const ManagedTableNewPage = lazy(() =>
  import("@/features/sources/tables/components/ManagedTableDesigner").then(
    (m) => ({ default: m.ManagedTableNewPage })
  )
);

export const MyDataPanel = lazy(() =>
  import("@/features/sources/upload/components/MyDataPanel").then((m) => ({
    default: m.MyDataPanel,
  }))
);
