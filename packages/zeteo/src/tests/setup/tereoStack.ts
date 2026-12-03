import {
  TEST_ADMIN_EMAIL,
  TEST_PASSWORD,
  TEST_ORGANIZATION,
} from "../support/pure/tereoTest.js";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TEREO_TEST_ENV } from "./testEnv.js";
import { promisify } from "node:util";
import path from "node:path";

const run = promisify(execFile);

const COMPOSE_DIR = fileURLToPath(
  new URL("../../../../../docker/test/tereo", import.meta.url)
);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const healthy = async (url: string): Promise<boolean> => {
  try {
    return (await fetch(`${url}/health`)).ok;
  } catch {
    return false;
  }
};

const waitUntilHealthy = async (url: string, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await healthy(url))) {
    if (Date.now() > deadline) {
      throw new Error(
        `Tereo did not answer at ${url} within ${timeoutMs / 1000} s: the integration tests need one (npm run test:tereo:up in packages/zeteo)`
      );
    }
    await sleep(1000);
  }
};

/** The compose project the local test Tereo runs as; one per machine unless `TEST_TEREO_PROJECT` says otherwise. */
export const tereoProject = (): string =>
  process.env.TEST_TEREO_PROJECT ?? "zeteo-test-tereo";

/** Compose arguments for the local test Tereo: its project and files. */
export const tereoComposeArgs = (): string[] => [
  "compose",
  "-p",
  tereoProject(),
  "-f",
  path.join(COMPOSE_DIR, "docker-compose.yml"),
  "-f",
  path.join(COMPOSE_DIR, "docker-compose.local.yml"),
];

/** Starts the local test Tereo (tmpfs, published on `url`'s port) and returns when it is ready. */
export const startLocalTereo = async (url: string): Promise<void> => {
  const { port } = new URL(url);
  await run(
    "docker",
    [
      ...tereoComposeArgs(),
      "up",
      "--detach",
      "--wait",
      "--wait-timeout",
      "180",
      "tereo",
    ],
    {
      env: { ...process.env, TEREO_PORT: port, TEREO_PUBLIC_URL: url },
    }
  );
};

/** Stops and removes the local test Tereo and its throwaway data. */
export const stopLocalTereo = async (): Promise<void> => {
  await run("docker", [...tereoComposeArgs(), "down", "--volumes"], {
    env: { ...process.env, TEREO_PORT: "0" },
  });
};

/**
 * A Tereo for the suite at `url`: the one already answering there (in Docker,
 * the shard's own; locally, the last run's), else the local stack. Then the
 * first-run setup, which creates the admin the tests sign in as.
 */
export const ensureTereo = async (url: string): Promise<void> => {
  if (!(await healthy(url))) {
    if (process.env.DOCKER_TEST === "true") {
      await waitUntilHealthy(url, 180_000);
    } else {
      await startLocalTereo(url);
      await waitUntilHealthy(url, 60_000);
    }
  }
  const status = (await (await fetch(`${url}/v1/setup/status`)).json()) as {
    setupComplete: boolean;
  };
  if (status.setupComplete) return;
  const res = await fetch(`${url}/v1/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: TEREO_TEST_ENV.SETUP_TOKEN,
      admin: {
        email: TEST_ADMIN_EMAIL,
        name: "Test admin",
        password: TEST_PASSWORD,
      },
      organization: TEST_ORGANIZATION,
    }),
  });
  // Another run setting it up at the same moment is as good.
  if (res.status !== 201 && res.status !== 409) {
    throw new Error(`Tereo setup: ${res.status} ${await res.text()}`);
  }
};
