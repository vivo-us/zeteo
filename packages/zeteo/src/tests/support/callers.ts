import { BASE_URL } from "./http.js";
import {
  admin,
  clientCredentialsToken,
  createUser,
  LOGIN_CLIENTS,
  roleFor,
  signIn,
  tereoCall,
  unique,
  type LoginClientName,
  type TestUser,
} from "./tereo.js";

/** A caller of zeteo: a token Tereo issued, and the Tereo user it is for. */
export interface Caller {
  token: string;
  userId: string;
}

/** A service account's caller, which can be given other permissions under the same user id. */
export interface ServiceCaller extends Caller {
  /**
   * A token for the same service account after its role is replaced by one
   * holding exactly `permissions`: the account that lost (or gained) a
   * permission. Earlier tokens are not revoked.
   */
  reissue: (permissions: string[]) => Promise<string>;
}

/** The request headers of a caller. */
export const asCaller = (caller: Caller | string) => ({
  headers: {
    Authorization: `Bearer ${typeof caller === "string" ? caller : caller.token}`,
  },
});

/**
 * A new service account holding `permissions`: an integration of its own (one
 * per call, so that its user id is its own), with a custom role for the
 * permission set, and a `client_credentials` token. The default caller of the
 * suite. A service account has no groups and no reporting lines; a test that
 * needs either calls `humanCaller`.
 */
export const serviceCaller = async (
  permissions: string[] = [],
  options: { organizationId?: string } = {}
): Promise<ServiceCaller> => {
  const slug = `t-${unique()}`;
  const token = await admin();
  const created = await tereoCall("POST", "/v1/admin/integrations", {
    token,
    body: {
      slug,
      name: slug,
      ...(options.organizationId && { organizationId: options.organizationId }),
    },
  });
  if (created.status !== 201) {
    throw new Error(
      `Tereo create integration: ${created.status} ${JSON.stringify(created.body)}`
    );
  }
  const { id, serviceAccountUserId, credentials } = created.body as {
    id: string;
    serviceAccountUserId: string;
    credentials: { clientId: string; clientSecret: string };
  };
  const put = async (what: string, path: string, body: unknown) => {
    const etag =
      (
        await tereoCall("GET", `/v1/admin/integrations/${id}`, { token })
      ).headers.get("ETag") ?? undefined;
    const res = await tereoCall("PUT", `/v1/admin/integrations/${id}/${path}`, {
      token,
      body,
      ifMatch: etag,
    });
    if (res.status !== 200) {
      throw new Error(
        `Tereo set integration ${what}: ${res.status} ${JSON.stringify(res.body)}`
      );
    }
  };
  // The token is for zeteo only once the integration may call it.
  await put("audiences", "audiences", { slugs: ["zeteo"] });
  if (permissions.length > 0) {
    await put("roles", "roles", { roleIds: [await roleFor(permissions)] });
  }
  const issued = await clientCredentialsToken(
    credentials.clientId,
    credentials.clientSecret
  );
  return {
    token: issued,
    userId: serviceAccountUserId,
    reissue: async (next) => {
      // A token first presented after its account's roles changed is refused,
      // one zeteo has already accepted is not: present it once.
      await fetch(`${BASE_URL}/v1/sources?mine=true`, {
        headers: { Authorization: `Bearer ${issued}` },
      });
      await put("roles", "roles", {
        roleIds: next.length > 0 ? [await roleFor(next)] : [],
      });
      return clientCredentialsToken(
        credentials.clientId,
        credentials.clientSecret
      );
    },
  };
};

export interface HumanCaller extends Caller {
  user: TestUser;
}

/**
 * A new human user holding `permissions`, signed in through the test login
 * client (`connector` for MCP). Only a human has groups and reporting lines, so
 * a test about either uses one; put them in groups with `addMembers` and under
 * a manager with `setReportsTo` from `support/tereo.ts` (a user's groups are
 * cached 30 seconds, so do it before the first request).
 */
export const humanCaller = async (
  permissions: string[] = [],
  options: {
    client?: LoginClientName;
    resource?: string;
    name?: string;
    email?: string;
  } = {}
): Promise<HumanCaller> => {
  const user = await createUser({
    permissions,
    name: options.name,
    email: options.email,
  });
  const token = await signIn(
    LOGIN_CLIENTS[options.client ?? "web"],
    user.email,
    {
      resource: options.resource,
    }
  );
  return { token, userId: user.id, user };
};

/** Signs an existing user in (a new token for a user a test made earlier). */
export const tokenOf = (
  user: TestUser,
  client: LoginClientName = "web"
): Promise<string> => signIn(LOGIN_CLIENTS[client], user.email);

const shared = new Map<string, Promise<Caller>>();

/**
 * One service account per permission set for the whole test file, for the
 * callers whose identity does not matter (an admin registering a source, a
 * reader of the catalogue). A test that owns something, is granted
 * something or is counted per user makes its own with `serviceCaller`.
 */
export const sharedCaller = (permissions: string[]): Promise<Caller> => {
  const key = [...new Set(permissions)].sort().join(",");
  let caller = shared.get(key);
  if (!caller) {
    caller = serviceCaller(permissions);
    shared.set(key, caller);
  }
  return caller;
};

/** The token of `sharedCaller`. */
export const sharedToken = async (permissions: string[]): Promise<string> =>
  (await sharedCaller(permissions)).token;
