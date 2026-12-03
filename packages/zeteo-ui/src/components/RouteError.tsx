import { Button, EmptyState } from "@kosmeo-ui/react";
import { PageHeader } from "./PageHeader";
import "./RouteError.css";

/** Shown when a page throws or its code fails to load; says nothing of the error itself. */
export const RouteError = () => (
  <main className="z-route-error">
    <PageHeader title="Something went wrong" />
    <EmptyState
      layout="block"
      action={
        <Button fullWidth={false} onClick={() => window.location.reload()}>
          Reload
        </Button>
      }
    >
      The page could not be loaded. Reloading usually fixes it.
    </EmptyState>
  </main>
);
