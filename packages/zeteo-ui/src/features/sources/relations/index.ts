export {
  RelationsPage,
  RelationsList,
} from "@/features/sources/relations/components/RelationsPage";
export { RelationForm } from "@/features/sources/relations/components/RelationForm";
export type { Relation, DeclareRelation } from "@/types/relations";
export { useAllRelations } from "@/features/sources/relations/api/useAllRelations";
export { useDeleteRelation } from "@/features/sources/relations/api/useDeleteRelation";
export { useRenameRelation } from "@/features/sources/relations/api/useRenameRelation";
