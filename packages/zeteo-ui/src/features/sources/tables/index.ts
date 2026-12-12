export { TablesPage, TablesList } from "./components/TablesPage";
export {
  TablePage,
  TableView,
  type ColumnEditing,
  type ColumnTypeChoice,
} from "./components/TablePage";
export { useTable } from "@/hooks/tables/useTable";
export { useAllTables, tableLabel } from "@/hooks/tables/useAllTables";
export { useCanEditCatalogue } from "./hooks/useCanEditCatalogue";
export type {
  Table,
  TableDetail,
  TableOrigin,
  Column,
  MergedDetail,
} from "@/types/tables";
export {
  ManagedColumnActions,
  ManagedHeaderActions,
  ManagedKeyNote,
  managedColumnNote,
} from "./components/ManagedTableControls";
