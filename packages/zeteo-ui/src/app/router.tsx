import { createBrowserRouter, RouterProvider } from "react-router";
import { routes } from "./routes";
import { useState } from "react";

/** Made at first render, so tests that set the address first start there. */
export const AppRouter = () => {
  const [router] = useState(() =>
    createBrowserRouter(routes, { basename: "/" })
  );
  return <RouterProvider router={router} />;
};
