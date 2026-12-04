import type { Updateability } from "../types.js";
import type { ConnectionPool } from "mssql";

// A read-only intent routed to a read scale-out replica lands on a database
// that answers READ_ONLY; the primary answers READ_WRITE.
const UPDATEABILITY = `
  SELECT CAST(DATABASEPROPERTYEX(DB_NAME(), 'Updateability') AS nvarchar(20)) AS updateability`;

/** The connected database's updateability; throws as the driver does. */
export const readUpdateability = async (
  pool: ConnectionPool
): Promise<Updateability | null> => {
  const result = await pool
    .request()
    .query<{ updateability: string | null }>(UPDATEABILITY);
  const value = result.recordset[0]?.updateability;
  return value === "READ_ONLY" || value === "READ_WRITE" ? value : null;
};
