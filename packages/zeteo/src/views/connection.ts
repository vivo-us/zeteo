/** A connection as a caller sees it: who it signs in as, never the key. */
export const connectionView = (row: {
  serviceAccountEmail: string;
  updatedAt: Date;
  updatedBy: string;
}) => ({
  provider: "google" as const,
  serviceAccountEmail: row.serviceAccountEmail,
  updatedAt: row.updatedAt.toISOString(),
  updatedBy: row.updatedBy,
});

export type ConnectionView = ReturnType<typeof connectionView>;
