import { managedErrorText } from "@/features/sources/tables/utils/managedErrors";
import { ErrorNotice } from "@/components/ErrorNotice";
import type { ApiError } from "@/lib/api";
import { Alert } from "@kosmeo-ui/react";

/** A managed table's failure, worded by its code; any other failure as everywhere. */
export const ManagedErrorNotice = ({
  error,
  fieldPaths,
}: {
  error: ApiError | null | undefined;
  fieldPaths?: string[];
}) => {
  if (!error) return null;
  const text = managedErrorText(error);
  return text ? (
    <Alert variant="danger">{text}</Alert>
  ) : (
    <ErrorNotice error={error} fieldPaths={fieldPaths} />
  );
};
