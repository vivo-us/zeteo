import { uploadsReaderSettings } from "../sources/connect.js";
import { db } from "../utils/db/index.js";
import env from "../env.js";
import pg from "pg";
import {
  UploadsMisconfiguredError,
  UploadsNotConfiguredError,
} from "../utils/errors.js";

/**
 * The schemas the reader role must never use: Zeteo's own (one per data area,
 * `prisma/schema.prisma`) and staging's.
 */
const FORBIDDEN_SCHEMAS = [
  "sources",
  "grants",
  "principal_limits",
  "runs",
  "saved_queries",
  "dashboards",
  "uploads",
  "connections",
  "calendar",
  "core",
  "zeteo_upload_staging",
] as const;

/** How long the start-up check waits to connect as the reader. */
const CONNECT_TIMEOUT_MS = 10_000;

/**
 * The role `UPLOADS_READER_URL` signs in as, which storage grants
 * `USAGE` on each `zu_` schema and `SELECT` on its tables. Throws when File
 * Sources are off.
 */
export const readerRoleName = (): string => {
  if (!env.UPLOADS_READER_URL) {
    throw new UploadsNotConfiguredError();
  }
  const name = decodeURIComponent(new URL(env.UPLOADS_READER_URL).username);
  if (!name) throw new Error("UPLOADS_READER_URL names no user");
  return name;
};

/** What `checkLimitedRole` reads about a login. */
export interface LimitedRoleFacts {
  db: string;
  role: string;
  superuser: boolean;
  bypassrls: boolean;
  createrole: boolean;
  createdb: boolean;
  replication: boolean;
  member_of: string[];
  usable: string[];
  temp: boolean;
  create: boolean;
  /** The schemas of the database it may create objects in. */
  create_on: string[];
  /** How many objects, in any database of the server, it owns. */
  owns: number;
}

/**
 * What is wrong with a Zeteo-owned limited login (the uploads reader, the
 * managed tables' writer), or null. `label` names it in the message (`The
 * uploads reader role`), `envName` its URL variable. It must:
 * - be on Zeteo's own database `own`;
 * - sign in as `expected`, the role Zeteo grants to;
 * - not be a superuser, bypass row security, create roles or databases,
 *   replicate, or be a member of any role (it would hold that role's
 *   privileges);
 * - not use one of Zeteo's schemas or the staging schema;
 * - not have `TEMP` or `CREATE` on the database (PUBLIC holds `TEMP` by
 *   default, so the operator revokes it), nor `CREATE` on any schema;
 * - own nothing (an owner holds every privilege on what it owns).
 */
export const limitedRoleProblem = (
  facts: LimitedRoleFacts,
  {
    own,
    expected,
    label,
    envName,
  }: {
    own: string;
    expected: string;
    label: string;
    envName: string;
  }
): string | null => {
  const refuse = (problem: string) => `${label} "${facts.role}" ${problem}`;
  if (facts.db !== own) {
    return `${envName} must name Zeteo's own database "${own}", not "${facts.db}"`;
  }
  if (facts.role !== expected) {
    return refuse(`must sign in as "${expected}", the role it is granted to`);
  }
  if (facts.superuser || facts.bypassrls) {
    return refuse("must not be a superuser or bypass row security");
  }
  if (facts.createrole || facts.createdb || facts.replication) {
    return refuse("must not create roles or databases, or replicate");
  }
  if (facts.member_of.length > 0) {
    return refuse(
      `must not be a member of any role (${facts.member_of.join(", ")})`
    );
  }
  if (facts.usable.length > 0) {
    return refuse(`must not use the schemas ${facts.usable.join(", ")}`);
  }
  if (facts.temp || facts.create) {
    return refuse(
      `must not have TEMP or CREATE on the database "${own}" (revoke TEMP from PUBLIC)`
    );
  }
  if (facts.create_on.length > 0) {
    return refuse(
      `must not have CREATE on the schemas ${facts.create_on.join(", ")}`
    );
  }
  if (facts.owns > 0) {
    return refuse(
      `must own nothing; it owns ${facts.owns} object${facts.owns === 1 ? "" : "s"} (REASSIGN OWNED)`
    );
  }
  return null;
};

/**
 * The start-up check of a limited login: connects as it and refuses what
 * `limitedRoleProblem` finds. Postgres's own privileges are what keep it out
 * of Zeteo's schemas; this refuses a deployment whose role was given more.
 */
export const checkLimitedRole = async (
  url: string,
  expected: string,
  label: string,
  envName: string
): Promise<void> => {
  const own = await db.uploadStorage.currentDatabase();
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
  await client.connect();
  try {
    const { rows } = await client.query<LimitedRoleFacts>(
      `SELECT current_database() AS db, current_user AS role,
              r.rolsuper AS superuser, r.rolbypassrls AS bypassrls,
              r.rolcreaterole AS createrole, r.rolcreatedb AS createdb,
              r.rolreplication AS replication,
              ARRAY(
                SELECT g.rolname::text FROM pg_auth_members m
                JOIN pg_roles g ON g.oid = m.roleid
                WHERE m.member = r.oid ORDER BY 1
              ) AS member_of,
              ARRAY(
                SELECT s FROM unnest($1::text[]) AS s
                WHERE CASE WHEN to_regnamespace(quote_ident(s)) IS NULL
                           THEN false
                           ELSE has_schema_privilege(s, 'USAGE') END
              ) AS usable,
              has_database_privilege(current_database(), 'TEMP') AS temp,
              has_database_privilege(current_database(), 'CREATE') AS create,
              ARRAY(
                SELECT n.nspname::text FROM pg_namespace n
                WHERE has_schema_privilege(r.oid, n.oid, 'CREATE') ORDER BY 1
              ) AS create_on,
              (SELECT count(*)::int FROM pg_shdepend d
                WHERE d.refclassid = 'pg_authid'::regclass
                  AND d.refobjid = r.oid AND d.deptype = 'o') AS owns
       FROM pg_roles r WHERE r.rolname = current_user`,
      [FORBIDDEN_SCHEMAS]
    );
    const problem = limitedRoleProblem(rows[0], {
      own,
      expected,
      label,
      envName,
    });
    if (problem) throw new Error(problem);
  } finally {
    await client.end();
  }
};

/** The start-up check of the reader (`checkLimitedRole`; docker/postgres/uploads-reader.sql). */
export const checkReaderRole = async (
  url: string | undefined = env.UPLOADS_READER_URL
): Promise<void> => {
  if (!url) throw new Error("UPLOADS_READER_URL is not set");
  await checkLimitedRole(
    url,
    readerRoleName(),
    "The uploads reader role",
    "UPLOADS_READER_URL"
  );
};

/** `server_version_num` of PostgreSQL 16: loads use `pg_input_is_valid`. */
export const MIN_SERVER_VERSION_NUM = 160_000;

/**
 * What is wrong with Zeteo's own database for Uploads, or null: it must
 * be PostgreSQL 16 or later (`pg_input_is_valid`), and Zeteo's own role must
 * hold `CREATE` on it (each upload source gets its own `zu_` schema).
 */
export const ownDatabaseProblem = ({
  database,
  versionNum,
  canCreate,
}: {
  database: string;
  versionNum: number;
  canCreate: boolean;
}): string | null => {
  if (versionNum < MIN_SERVER_VERSION_NUM) {
    return `Uploads need PostgreSQL 16 or later; the database "${database}" runs server_version_num ${versionNum}`;
  }
  if (!canCreate) {
    return `Uploads need CREATE on the database "${database}" for Zeteo's own role, which creates a schema per upload source (GRANT CREATE ON DATABASE)`;
  }
  return null;
};

/**
 * The start-up check of Uploads, run when `UPLOADS_READER_URL` is
 * set: the URL's `sslmode` is one Zeteo supports, Zeteo's own database fits
 * (`ownDatabaseProblem`), and the reader role holds no more than it should
 * (`checkReaderRole`). Each failure throws an error that says what to fix, so
 * a misconfiguration stops the start instead of failing queries later.
 */
export const checkUploadsSetup = async (): Promise<void> => {
  try {
    uploadsReaderSettings();
  } catch (err) {
    if (err instanceof UploadsMisconfiguredError) {
      throw new Error(err.problem, { cause: err });
    }
    if (err instanceof UploadsNotConfiguredError) {
      throw new Error("UPLOADS_READER_URL is not set", { cause: err });
    }
    throw err;
  }
  const problem = ownDatabaseProblem(await db.uploadStorage.ownDatabaseFacts());
  if (problem) throw new Error(problem);
  await checkReaderRole();
};
