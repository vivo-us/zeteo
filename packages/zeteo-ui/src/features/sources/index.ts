import { lazy } from "react";

export { createSourceRoutes } from "./routes";
export { useSourceContext } from "./components/context";
export { UPLOADS_WRITE } from "./components/access";

/** Lazy, so importing this barrel for the routes does not load the pages. */
export const SourcesPage = lazy(() =>
  import("./components/SourcesPage").then((m) => ({ default: m.SourcesPage }))
);
export const MyDataPanel = lazy(() =>
  import("./upload/components/MyDataPanel").then((m) => ({
    default: m.MyDataPanel,
  }))
);
