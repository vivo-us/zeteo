import { UploadOverview } from "@/features/sources/upload/components/UploadPages";
import { useSourceContext } from "@/features/sources/hooks/context";
import { Facts, When, type Row } from "@/components/Facts";
import { Alert, BorderedSection } from "@kosmeo-ui/react";
import { formatBytes } from "@/utils/formatBytes";
import { LimitSections } from "./LimitSections";
import "./styles.css";
import {
  intentName,
  isUploadType,
  sourceTypeName,
  tlsName,
} from "@/utils/sourceLabels";

/** A source's overview: an upload's data, or a database source's catalogue and connection. */
export const SourceDetailPage = () => {
  const { source } = useSourceContext();
  return isUploadType(source.type) ? <UploadOverview /> : <DatabaseOverview />;
};

const DatabaseOverview = () => {
  const { source } = useSourceContext();
  const settings = source.settings;

  const catalogueRows: Row[] = [
    [
      "Schemas",
      <span className="z-source-chips">
        {source.schemas.map((s) => (
          <span key={s} className="z-source-chip">
            {s}
          </span>
        ))}
      </span>,
    ],
    ["Last refreshed", <When iso={source.lastRefreshedAt} />],
    [
      "Size",
      typeof source.sizeBytes !== "number" ? (
        <span className="z-muted">Unknown</span>
      ) : (
        formatBytes(source.sizeBytes)
      ),
    ],
    ["Added", <When iso={source.createdAt} />],
  ];
  if (source.archivedAt) {
    catalogueRows.push(["Archived", <When iso={source.archivedAt} />]);
  }

  return (
    <div className="z-source-overview">
      <div className="z-source-column">
        <LimitSections source={source} />
        <BorderedSection title="Catalogue" as="h2">
          <Facts rows={catalogueRows} />
        </BorderedSection>
      </div>
      <div className="z-source-column">
        <BorderedSection title="Connection" as="h2">
          {settings === null ? (
            <Alert variant="warning">
              The stored connection settings are unreadable. Change the
              connection to replace them.
            </Alert>
          ) : (
            <Facts
              rows={[
                ["Database type", sourceTypeName(source.type)],
                ["Host", String(settings.host ?? "—")],
                ["Port", String(settings.port ?? "Default")],
                ["Database", String(settings.database ?? "—")],
                ["User", String(settings.user ?? "—")],
                ["TLS", tlsName(settings.tls)],
                ...(source.type === "azure-sql"
                  ? ([
                      [
                        "Read from",
                        intentName(settings.applicationIntent ?? "read-write"),
                      ],
                    ] as Row[])
                  : []),
                [
                  "Writable login",
                  source.writableLoginAllowed ? "Allowed" : "Not allowed",
                ],
              ]}
            />
          )}
        </BorderedSection>
      </div>
    </div>
  );
};
