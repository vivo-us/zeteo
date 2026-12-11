import { checkLimitedRole, limitedRoleProblem } from "../uploads/readerRole.js";
import { ManagedTablesNotConfiguredError } from "../utils/errors.js";
import type { LimitedRoleFacts } from "../uploads/readerRole.js";
import { settingsFromUrl } from "../sources/connect.js";
import { logger } from "../utils/logger.js";
import env from "../env.js";

const LABEL = "The managed writer role";

/**
 * Throws `ManagedTablesNotConfiguredError` (404) unless managed tables are on:
 * `MANAGED_WRITER_URL` is set and so is `UPLOADS_READER_URL`, as managed tables
 * live in upload sources and are read through the reader.
 */
export const assertManagedOn = (): void => {
  if (!env.MANAGED_WRITER_URL || !env.UPLOADS_READER_URL) {
    throw new ManagedTablesNotConfiguredError();
  }
};

/**
 * Logs a warning, and returns true, when a writer URL is set without uploads:
 * managed tables then stay off, as they live in upload sources.
 */
export const warnManagedWithoutUploads = (): boolean => {
  if (!env.MANAGED_WRITER_URL || env.UPLOADS_READER_URL) return false;
  logger.warn(
    "MANAGED_WRITER_URL is set but UPLOADS_READER_URL is not: managed tables are off, as they need uploads"
  );
  return true;
};

/** The role `MANAGED_WRITER_URL` signs in as. Throws when managed tables are off. */
export const writerRoleName = (): string => {
  assertManagedOn();
  const name = decodeURIComponent(new URL(env.MANAGED_WRITER_URL!).username);
  if (!name) throw new Error("MANAGED_WRITER_URL names no user");
  return name;
};

/** What is wrong with a writer login's facts, or null: the checks it shares with the reader. */
export const writerProblem = (
  facts: LimitedRoleFacts,
  own: string,
  expected: string
): string | null =>
  limitedRoleProblem(facts, {
    own,
    expected,
    label: LABEL,
    envName: "MANAGED_WRITER_URL",
  });

/**
 * A problem when the writer and the reader are one role: the writer would
 * then hold the reader's rights, and the reader the writer's.
 */
export const roleOverlapProblem = (
  writer: string,
  reader: string | undefined
): string | null =>
  reader !== undefined && writer === reader
    ? `MANAGED_WRITER_URL and UPLOADS_READER_URL must not be the same role ("${writer}")`
    : null;

/**
 * The start-up check of the writer, run when `MANAGED_WRITER_URL` is set: its
 * `sslmode` is supported, it is a role of its own (not the reader), and it
 * holds no more than it should (`checkLimitedRole`).
 */
export const checkWriterRole = async (
  url: string | undefined = env.MANAGED_WRITER_URL
): Promise<void> => {
  if (!url) throw new Error("MANAGED_WRITER_URL is not set");
  const parsed = settingsFromUrl(url, "MANAGED_WRITER_URL");
  if ("problem" in parsed) throw new Error(parsed.problem);
  const reader = env.UPLOADS_READER_URL
    ? decodeURIComponent(new URL(env.UPLOADS_READER_URL).username)
    : undefined;
  const overlap = roleOverlapProblem(parsed.settings.user, reader);
  if (overlap) throw new Error(overlap);
  await checkLimitedRole(
    url,
    parsed.settings.user,
    LABEL,
    "MANAGED_WRITER_URL"
  );
};
