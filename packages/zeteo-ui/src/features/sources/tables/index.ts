export {
  TablesPage,
  TablesList,
} from "@/features/sources/tables/components/TablesPage";
export {
  TablePage,
  TableView,
  type ColumnEditing,
  type ColumnTypeChoice,
} from "@/features/sources/tables/components/TablePage";
export { useTable } from "@/hooks/tables/useTable";
export { useAllTables, tableLabel } from "@/hooks/tables/useAllTables";
export { useCanEditCatalogue } from "@/features/sources/tables/api/useCanEditCatalogue";
export type {
  Table,
  TableDetail,
  TableOrigin,
  Column,
  MergedDetail,
} from "@/types/tables";
