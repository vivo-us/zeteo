import { useAllSavedPanels, useDeleteSavedPanel } from "../api/useSavedPanels";
import { usedByWarning } from "@/utils/usedBy";
import type { SavedPanel } from "../api/types";
import { AdminList } from "./AdminList";

/** All saved panels: every saved panel, for those holding `zeteo.dashboards.read`. */
export const AdminSavedPanelsPage = () => (
  <AdminList<SavedPanel>
    title="All saved panels"
    objectType="saved_panel"
    noun="saved panel"
    extraColumn={{
      title: "Used by",
      cell: (p) => {
        const n = p.usedBy?.dashboards ?? 0;
        return n === 0 ? "—" : `${n} ${n === 1 ? "dashboard" : "dashboards"}`;
      },
    }}
    deleteText={(p) =>
      `Delete "${p.name}", owned by ${p.owner.name ?? p.owner.id}? It stops being shared and cannot be recovered.${
        p.usedBy?.dashboards ? ` ${usedByWarning(p.usedBy)}` : ""
      }`
    }
    useList={useAllSavedPanels}
    useRemove={useDeleteSavedPanel}
  />
);
