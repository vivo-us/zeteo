import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  LOGIN_CLIENTS,
  TEREO_UI_CLIENT,
  TEST_ADMIN_EMAIL,
  TEST_PASSWORD,
  type LoginClientName,
} from "./pure/tereoTest.js";

// The test Tereo, as its admin API and sign-in see it. Test files seed what
// zeteo reads from Tereo (users, groups, their members, reporting lines) and
// get their callers' tokens through these; nothing here reaches zeteo.

export const tereoUrl = (): string => {
  const url = process.env.TEREO_URL;
  if (!url)
    throw new Error("TEREO_URL is not set: the tests run against a Tereo");
  return url;
};

export interface TereoResponse {
  status: number;
  headers: Headers;
  // Each caller asserts the shape it expects.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

const call = async (
  method: string,
  path: string,
  options: { token?: string; body?: unknown; ifMatch?: string } = {}
): Promise<TereoResponse> => {
  const res = await fetch(`${tereoUrl()}${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
      ...(options.ifMatch && { "If-Match": options.ifMatch }),
      ...(options.body !== undefined && { "Content-Type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Left as text.
  }
  return { status: res.status, headers: res.headers, body };
};

const expectStatus = (expected: number, what: string, res: TereoResponse) => {
  if (res.status !== expected) {
    throw new Error(
      `Tereo ${what}: expected ${expected}, got ${res.status}: ${JSON.stringify(res.body)}`
    );
  }
  return res.body;
};

// --- Sign-in -------------------------------------------------------------

type CookieJar = Map<string, string>;

const absorbCookies = (jar: CookieJar, res: Response) => {
  for (const cookie of res.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const eq = pair.indexOf("=");
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!value || /expires=Thu, 01 Jan 1970/i.test(cookie)) jar.delete(name);
    else jar.set(name, value);
  }
};

/**
 * A user's access token as a browser signs them in: authorize, the password
 * step, the code exchange (PKCE). `resource` is an RFC 8707 resource
 * indicator, as an MCP client sends it.
 */
export const signIn = async (
  client: { clientId: string; redirectUri: string },
  email: string,
  options: { password?: string; resource?: string } = {}
): Promise<string> => {
  const verifier = randomBytes(32).toString("base64url");
  const params: Record<string, string> = {
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    state: randomBytes(8).toString("hex"),
    scope: "openid profile email",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    ...(options.resource && { resource: options.resource }),
  };
  const jar: CookieJar = new Map();
  const cookies = () =>
    [...jar].map(([name, value]) => `${name}=${value}`).join("; ");

  const start = await fetch(
    `${tereoUrl()}/oauth/authorize?${new URLSearchParams(params)}`,
    { redirect: "manual" }
  );
  absorbCookies(jar, start);
  if (start.status !== 302) {
    throw new Error(`Tereo authorize: ${start.status} ${await start.text()}`);
  }
  const submit = await fetch(`${tereoUrl()}/oauth/authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies() },
    body: JSON.stringify({
      ...params,
      email,
      password: options.password ?? TEST_PASSWORD,
    }),
  });
  if (submit.status !== 200) {
    throw new Error(`Tereo login: ${submit.status} ${await submit.text()}`);
  }
  const redirect = new URL(
    ((await submit.json()) as { redirect_url: string }).redirect_url
  );
  const code = redirect.searchParams.get("code");
  if (!code) throw new Error(`Tereo login gave no code: ${redirect.href}`);
  const token = await fetch(`${tereoUrl()}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: client.redirectUri,
      code_verifier: verifier,
      client_id: client.clientId,
      ...(options.resource && { resource: options.resource }),
    }),
  });
  if (token.status !== 200) {
    throw new Error(`Tereo token: ${token.status} ${await token.text()}`);
  }
  return ((await token.json()) as { access_token: string }).access_token;
};

/** A service account's token, from its integration's credentials. */
export const clientCredentialsToken = async (
  clientId: string,
  clientSecret: string
): Promise<string> => {
  const res = await fetch(`${tereoUrl()}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
  });
  if (res.status !== 200) {
    throw new Error(
      `Tereo client credentials: ${res.status} ${await res.text()}`
    );
  }
  return ((await res.json()) as { access_token: string }).access_token;
};

// --- The admin ------------------------------------------------------------

let adminToken: Promise<string> | undefined;

/** The first admin's token for Tereo's admin API, signed in once per test file. */
export const admin = (): Promise<string> => {
  adminToken ??= signIn(
    {
      clientId: TEREO_UI_CLIENT,
      redirectUri: `${tereoUrl()}/callback`,
    },
    TEST_ADMIN_EMAIL
  );
  return adminToken;
};

const etagOf = async (path: string): Promise<string> => {
  const res = await call("GET", path, { token: await admin() });
  const etag = res.headers.get("ETag");
  if (res.status !== 200 || !etag) {
    throw new Error(
      `Tereo GET ${path}: expected 200 with an ETag, got ${res.status}`
    );
  }
  return etag;
};

/** An admin call with the resource's ETag as `If-Match` (Tereo's updates all need it). */
const adminUpdate = async (
  method: string,
  path: string,
  body: unknown,
  etagPath = path
) =>
  call(method, path, {
    token: await admin(),
    body,
    ifMatch: await etagOf(etagPath),
  });

export const adminGet = async (path: string): Promise<TereoResponse> =>
  call("GET", path, { token: await admin() });

// --- Permissions and roles --------------------------------------------------

const permissionIds = new Map<string, Promise<string>>();

const permissionId = (name: string): Promise<string> => {
  let id = permissionIds.get(name);
  if (!id) {
    id = (async () => {
      const page = expectStatus(
        200,
        `permissions ${name}`,
        await adminGet(
          `/v1/admin/permissions?${new URLSearchParams({ "filter[name]": name, limit: "100" })}`
        )
      );
      const found = (page.data as Array<{ id: string; name: string }>).find(
        (p) => p.name === name
      );
      if (!found) throw new Error(`Tereo has no permission ${name}`);
      return found.id;
    })();
    permissionIds.set(name, id);
  }
  return id;
};

const roles = new Map<string, Promise<string>>();

/**
 * The id of the custom role holding exactly `permissions`, made on first use
 * (and found again by the name its permission set gives it, so a rerun
 * against the same Tereo reuses it).
 */
export const roleFor = (permissions: string[]): Promise<string> => {
  const sorted = [...new Set(permissions)].sort();
  const name = `zeteo_test_${createHash("sha1").update(sorted.join(",")).digest("hex").slice(0, 16)}`;
  let id = roles.get(name);
  if (!id) {
    id = (async () => {
      const existing = await adminGet(
        `/v1/admin/roles?${new URLSearchParams({ "filter[name]": name, limit: "100" })}`
      );
      const found = (
        existing.body.data as Array<{ id: string; name: string }>
      ).find((r) => r.name === name);
      if (found) return found.id;
      const created = await call("POST", "/v1/admin/roles", {
        token: await admin(),
        body: { name, displayName: name },
      });
      const roleId = expectStatus(201, `create role ${name}`, created)
        .id as string;
      expectStatus(
        200,
        `set the permissions of ${name}`,
        await adminUpdate(
          "PUT",
          `/v1/admin/roles/${roleId}/permissions`,
          {
            permissionIds: await Promise.all(sorted.map(permissionId)),
          },
          `/v1/admin/roles/${roleId}`
        )
      );
      return roleId;
    })();
    roles.set(name, id);
  }
  return id;
};

// --- Users, groups, reporting lines -------------------------------------------

export interface TestUser {
  id: string;
  email: string;
  name: string;
}

let sequence = 0;
/** Unique across runs against the same Tereo, short enough for a slug. */
export const unique = (): string =>
  `${Date.now().toString(36)}${(sequence++).toString(36)}${randomBytes(2).toString("hex")}`;

export interface NewUser {
  name?: string;
  email?: string;
  /** Roles (by permission set) the user holds directly. */
  permissions?: string[];
  /** Whether the user can sign in; false creates one with no password. */
  password?: boolean;
  /** Deactivated at once. */
  inactive?: boolean;
}

/** A human user in Tereo, with no groups and no manager unless given afterwards. */
export const createUser = async (options: NewUser = {}): Promise<TestUser> => {
  const tag = unique();
  const email = options.email ?? `u-${tag}@zeteo-test.example.com`;
  const name = options.name ?? `User ${tag}`;
  const body = expectStatus(
    201,
    `create user ${email}`,
    await call("POST", "/v1/admin/users", {
      token: await admin(),
      body: {
        email,
        name,
        ...(options.password !== false && { password: TEST_PASSWORD }),
      },
    })
  );
  const user = { id: body.id as string, email, name };
  if (options.permissions?.length) {
    await setUserPermissions(user.id, options.permissions);
  }
  if (options.inactive) await deactivateUser(user.id);
  return user;
};

/** Replaces the permissions a user holds directly (through one custom role). */
export const setUserPermissions = async (
  userId: string,
  permissions: string[]
) => {
  const roleIds = permissions.length ? [await roleFor(permissions)] : [];
  expectStatus(
    200,
    `set the roles of ${userId}`,
    await adminUpdate("PUT", `/v1/admin/users/${userId}/roles`, { roleIds })
  );
};

export const deactivateUser = async (userId: string) =>
  expectStatus(
    200,
    `deactivate ${userId}`,
    await adminUpdate("PATCH", `/v1/admin/users/${userId}`, { isActive: false })
  );

export interface TestGroup {
  id: string;
  slug: string;
  name: string;
  organizationId: string | null;
}

/** A group in Tereo, global unless `organizationId` is given; `members` join it. */
export const createGroup = async (
  options: { name?: string; organizationId?: string; members?: string[] } = {}
): Promise<TestGroup> => {
  const tag = unique();
  const slug = `g-${tag}`;
  const name = options.name ?? `Group ${tag}`;
  const body = expectStatus(
    201,
    `create group ${slug}`,
    await call("POST", "/v1/admin/groups", {
      token: await admin(),
      body: {
        slug,
        name,
        ...(options.organizationId && {
          organizationId: options.organizationId,
        }),
      },
    })
  );
  const group = {
    id: body.id as string,
    slug,
    name,
    organizationId: (body.organizationId as string | null) ?? null,
  };
  if (options.members?.length) await addMembers(group.id, options.members);
  return group;
};

/** Archives a group (Tereo keeps it, with `archivedAt` set, and stops listing it). */
export const archiveGroup = async (groupId: string) =>
  expectStatus(
    200,
    `archive group ${groupId}`,
    await adminUpdate(
      "POST",
      `/v1/admin/groups/${groupId}/archive`,
      undefined,
      `/v1/admin/groups/${groupId}`
    )
  );

export const addMembers = async (groupId: string, userIds: string[]) =>
  expectStatus(
    200,
    `add members to ${groupId}`,
    await call("POST", `/v1/admin/groups/${groupId}/members`, {
      token: await admin(),
      body: { userIds },
    })
  );

export const removeMember = async (groupId: string, userId: string) =>
  expectStatus(
    204,
    `remove ${userId} from ${groupId}`,
    await call("DELETE", `/v1/admin/groups/${groupId}/members/${userId}`, {
      token: await admin(),
    })
  );

/** Makes `userId` report to `managerId` in Tereo's reporting lines. */
export const setReportsTo = async (userId: string, managerId: string) =>
  expectStatus(
    200,
    `set ${userId} to report to ${managerId}`,
    await adminUpdate(
      "PUT",
      `/v1/admin/users/${userId}/reports-to`,
      { userId: managerId },
      `/v1/admin/users/${userId}`
    )
  );

/** An organization of Tereo's, for groups and tokens of an organization. */
export const createOrganization = async (): Promise<{
  id: string;
  name: string;
}> => {
  const tag = unique();
  const body = expectStatus(
    201,
    "create an organization",
    await call("POST", "/v1/admin/organizations", {
      token: await admin(),
      body: {
        name: `Org ${tag}`,
        slug: `org-${tag}`,
        code: tag.toUpperCase().slice(-6),
      },
    })
  );
  return { id: body.id as string, name: `Org ${tag}` };
};

/** Makes the user a member of the organization (a group of an organization takes only members of it). */
export const addOrganizationMember = async (
  organizationId: string,
  userId: string
) =>
  expectStatus(
    201,
    `add ${userId} to organization ${organizationId}`,
    await call("POST", `/v1/admin/organizations/${organizationId}/members`, {
      token: await admin(),
      body: { userId },
    })
  );

/** An id Tereo has no user or group for: a principal that is gone. */
export const absentId = (): string => randomUUID();

export { LOGIN_CLIENTS };
export type { LoginClientName };
export { call as tereoCall };
