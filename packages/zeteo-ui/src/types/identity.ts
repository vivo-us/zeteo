// The OpenAPI `IdentityKey`. A caller with only `zeteo.uploads.write` gets the
// three descriptive fields, so the rest are optional.

export interface IdentityKey {
  id?: string;
  /** What a rule names: `{ identity: "<name>" }`. */
  name: string;
  /** How a rule builder words it: "is one of my <label>". */
  label: string;
  description: string | null;
  valueCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

/** The OpenAPI `IdentityValue`: what a person's key stands for in rules. */
export interface IdentityValue {
  id: string;
  keyId: string;
  userId: string;
  value: string;
  createdBy: string;
  createdAt: string;
}

/** `GET /v1/identity-keys/:id/missing`: a granted person holding no value. */
export interface MissingUser {
  userId: string;
  viaGrantIds: string[];
}
