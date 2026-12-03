// Field for field the OpenAPI `Relation` and `DeclareRelationRequest` schemas.

export interface Relation {
  id: string;
  name: string;
  fromTableId: string;
  fromColumns: string[];
  toTableId: string;
  toColumns: string[];
  toMany: boolean;
  origin: "discovered" | "declared";
  missingSince: string | null;
}

export interface DeclareRelation {
  name: string;
  fromTableId: string;
  fromColumns: string[];
  toTableId: string;
  toColumns: string[];
  toMany: boolean;
}
