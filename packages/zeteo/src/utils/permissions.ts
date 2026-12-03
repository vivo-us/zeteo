const ADMIN_LEVEL = 5;

/** The superuser permission: `tereo.admin` from Tereo 0.9.0, `admin` before. */
export const SUPERUSER_PERMISSIONS = ["tereo.admin", "admin"] as const;

export const isSuperuser = (held: string[]): boolean =>
  SUPERUSER_PERMISSIONS.some((p) => held.includes(p));

export const hasPermission = (
  userPermissions: string[],
  requiredPermission: string
): boolean => {
  if (isSuperuser(userPermissions)) return true;
  if (userPermissions.includes(requiredPermission)) return true;

  for (const userPerm of userPermissions) {
    if (isAdminCovering(userPerm, requiredPermission)) return true;
    if (hasPermissionLevel(userPerm, requiredPermission)) return true;
  }

  return false;
};

const isAdminCovering = (
  userPermission: string,
  requiredPermission: string
): boolean => {
  const userLevel = getPermissionLevel(userPermission);
  if (userLevel !== ADMIN_LEVEL) return false;

  const userBase = getPermissionBase(userPermission);
  const requiredBase = getPermissionBase(requiredPermission);
  if (!userBase) return false;
  return requiredBase === userBase || requiredBase.startsWith(userBase + ".");
};

const getPermissionLevel = (permission: string): number => {
  const suffix = permission.split(".").pop();
  switch (suffix) {
    case "read":
      return 1;
    case "write":
      return 2;
    case "archive":
      return 3;
    case "delete":
      return 4;
    case "admin":
      return ADMIN_LEVEL;
    default:
      return 0;
  }
};

const hasPermissionLevel = (
  userPermission: string,
  requiredPermission: string
): boolean => {
  const userBase = getPermissionBase(userPermission);
  const requiredBase = getPermissionBase(requiredPermission);
  if (userBase !== requiredBase) return false;

  const userLevel = getPermissionLevel(userPermission);
  const requiredLevel = getPermissionLevel(requiredPermission);
  // An action outside the ladder (`webhooks.emit`, `services.approve`) is
  // granted only by itself or an `admin` above it, never by `x.read`.
  if (userLevel === 0 || requiredLevel === 0) return false;
  return userLevel >= requiredLevel;
};

const getPermissionBase = (permission: string): string => {
  const parts = permission.split(".");
  if (parts.length <= 1) return "";
  return parts.slice(0, -1).join(".");
};
