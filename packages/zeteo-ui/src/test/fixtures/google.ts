import { TEST_ME } from "@/test/authMock";

export const ROBOT_EMAIL = "zeteo@proj.iam.gserviceaccount.com";

/** The Google connection `GET /v1/connections/google` answers. */
export const GOOGLE_CONNECTION = {
  provider: "google" as const,
  service_account_email: ROBOT_EMAIL,
  updated_at: "2026-11-10T10:00:00.000Z",
  updated_by: TEST_ME.id,
};
