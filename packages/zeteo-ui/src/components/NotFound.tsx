import { EmptyState } from "@kosmeo-ui/react";
import { PageHeader } from "./PageHeader";

export const NotFound = () => (
  <>
    <PageHeader title="Page not found" />
    <EmptyState layout="block">There is nothing at this address.</EmptyState>
  </>
);
