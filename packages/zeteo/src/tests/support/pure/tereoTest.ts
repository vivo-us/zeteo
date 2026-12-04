// What the test Tereo (docker/test/tereo) is set up with; tests/setup and
// tests/support read these. Test values only.

/** The first admin the setup creates, and the password every test user gets. */
export const TEST_ADMIN_EMAIL = "admin@zeteo-test.example.com";
export const TEST_PASSWORD = "Zeteo-test-Passw0rd!";

/** Tereo's own admin UI client, which signs the admin in to reach Tereo's admin API. */
export const TEREO_UI_CLIENT = "tereo-ui";

/**
 * The login clients of `fixtures/tereo-test-provisioning.json`: `web` signs
 * a user in for zeteo's API, `connector` for MCP (listed in
 * `MCP_ALLOWED_CLIENTS`).
 */
export const LOGIN_CLIENTS = {
  web: {
    clientId: "zeteo-test-web",
    redirectUri: "http://127.0.0.1/test/callback",
  },
  connector: {
    clientId: "zeteo-test-connector",
    redirectUri: "http://127.0.0.1/test/connector/callback",
  },
} as const;

export type LoginClientName = keyof typeof LOGIN_CLIENTS;

/** The Tereo organization the setup creates (its default one). */
export const TEST_ORGANIZATION = {
  name: "Zeteo test",
  slug: "zeteo-test",
  code: "ZETEO",
};
