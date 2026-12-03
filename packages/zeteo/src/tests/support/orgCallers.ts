import type { HumanCaller } from "./callers.js";
import {
  admin,
  createUser,
  signIn,
  tereoCall,
  LOGIN_CLIENTS,
  type LoginClientName,
} from "./tereo.js";

/**
 * A new human user holding `permissions` who is a member of `organizationId`,
 * so that the token Tereo issues them carries that organization's `org_id`.
 * (A service account cannot do this: none of zeteo's permissions may be
 * granted within an organization.) A user in one organization only.
 */
export const orgHuman = async (
  organizationId: string,
  permissions: string[] = [],
  client: LoginClientName = "web"
): Promise<HumanCaller> => {
  const user = await createUser({ permissions });
  const res = await tereoCall(
    "POST",
    `/v1/admin/organizations/${organizationId}/members`,
    { token: await admin(), body: { userId: user.id } }
  );
  if (res.status !== 201) {
    throw new Error(
      `Tereo add organization member: ${res.status} ${JSON.stringify(res.body)}`
    );
  }
  return {
    token: await signIn(LOGIN_CLIENTS[client], user.email),
    userId: user.id,
    user,
  };
};
