import { TEST_ME } from "@/testing/authMock";

export const ROBOT_EMAIL = "zeteo@proj.iam.gserviceaccount.com";

/** The Google connection `GET /v1/connections/google` answers. */
export const GOOGLE_CONNECTION = {
  provider: "google" as const,
  serviceAccountEmail: ROBOT_EMAIL,
  updatedAt: "2026-11-10T10:00:00.000Z",
  updatedBy: TEST_ME.id,
};
