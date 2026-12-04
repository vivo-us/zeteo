import { useMeasureAccess } from "@/features/sources/measures/api/useMeasureAccess";
import { useMeasures } from "@/features/sources/measures/api/useMeasures";
import { useMetrics } from "@/features/sources/measures/api/useMetrics";
import { ErrorNotice } from "@/components/ErrorNotice";
import { useUuidParam } from "@/lib/useUuidParam";
import { NotFound } from "@/components/NotFound";
import { MeasureForm } from "./MeasureForm";
import { useNavigate } from "react-router";
import { Spinner } from "@kosmeo-ui/react";
import { MetricForm } from "./MetricForm";
import {
  isRedacted,
  isRedactedMetric,
} from "@/features/sources/measures/api/types";

const tabHref = (sourceId: string, tab: "measures" | "metrics") =>
  `/sources/${sourceId}/${tab}`;

/** `/sources/:sourceId/measures/new` */
export const MeasureNewPage = () => {
  const navigate = useNavigate();
  const sourceId = useUuidParam("sourceId");
  if (!sourceId) return <NotFound />;
  return (
    <MeasureForm
      sourceId={sourceId}
      onDone={() => navigate(tabHref(sourceId, "measures"))}
    />
  );
};

/** `/sources/:sourceId/measures/:measureId/edit`: only an editor's, and only a measure they can see whole. */
export const MeasureEditPage = () => {
  const navigate = useNavigate();
  const sourceId = useUuidParam("sourceId");
  const measureId = useUuidParam("measureId");
  const { data, isLoading, error } = useMeasures(sourceId ?? "");
  const access = useMeasureAccess(sourceId ?? "");
  if (!sourceId || !measureId) return <NotFound />;
  if (isLoading || access.isLoading) return <Spinner size="lg" />;
  if (!data || !access.data)
    return <ErrorNotice error={error ?? access.error} />;
  const measure = data.find((m) => !isRedacted(m) && m.id === measureId);
  if (!access.data.canEdit || !measure || isRedacted(measure))
    return <NotFound />;
  return (
    <MeasureForm
      key={measure.id}
      sourceId={sourceId}
      measure={measure}
      onDone={() => navigate(tabHref(sourceId, "measures"))}
    />
  );
};

/** `/sources/:sourceId/metrics/new` */
export const MetricNewPage = () => {
  const navigate = useNavigate();
  const sourceId = useUuidParam("sourceId");
  if (!sourceId) return <NotFound />;
  return (
    <MetricForm
      sourceId={sourceId}
      onDone={() => navigate(tabHref(sourceId, "metrics"))}
    />
  );
};

/** `/sources/:sourceId/metrics/:metricId/edit` */
export const MetricEditPage = () => {
  const navigate = useNavigate();
  const sourceId = useUuidParam("sourceId");
  const metricId = useUuidParam("metricId");
  const { data, isLoading, error } = useMetrics(sourceId ?? "");
  const access = useMeasureAccess(sourceId ?? "");
  if (!sourceId || !metricId) return <NotFound />;
  if (isLoading || access.isLoading) return <Spinner size="lg" />;
  if (!data || !access.data)
    return <ErrorNotice error={error ?? access.error} />;
  const metric = data.find((m) => !isRedactedMetric(m) && m.id === metricId);
  if (!access.data.canEdit || !metric || isRedactedMetric(metric)) {
    return <NotFound />;
  }
  return (
    <MetricForm
      key={metric.id}
      sourceId={sourceId}
      metric={metric}
      onDone={() => navigate(tabHref(sourceId, "metrics"))}
    />
  );
};
