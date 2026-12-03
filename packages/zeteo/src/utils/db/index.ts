import * as principalLimits from "./principalLimits.js";
import * as uploadStagings from "./uploadStagings.js";
import * as uploadSources from "./uploadSources.js";
import * as uploadStorage from "./uploadStorage.js";
import * as uploadClaims from "./uploadClaims.js";
import * as savedQueries from "./savedQueries.js";
import * as connections from "./connections.js";
import * as savedPanels from "./savedPanels.js";
import * as dashboards from "./dashboards.js";
import * as queryRuns from "./queryRuns.js";
import * as calendar from "./calendar.js";
import * as measures from "./measures.js";
import * as identity from "./identity.js";
import * as metrics from "./metrics.js";
import * as sources from "./sources.js";
import * as catalog from "./catalog.js";
import * as grants from "./grants.js";

/** One object across all tables: `db.sources.findById(...)`. */
export const db = {
  sources,
  calendar,
  measures,
  metrics,
  catalog,
  grants,
  identity,
  principalLimits,
  connections,
  uploadClaims,
  uploadSources,
  uploadStagings,
  uploadStorage,
  queryRuns,
  savedQueries,
  dashboards,
  savedPanels,
};

export { prisma as outboxDb, disconnectDatabase } from "./prisma.js";
export type { Prisma } from "./prisma.js";
