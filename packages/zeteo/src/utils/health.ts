let draining = false;

/** Set as shutdown starts, so readiness drops before the drain ends. */
export const setDraining = (value: boolean): void => {
  draining = value;
};

export interface HealthReport {
  status: "ok" | "draining";
  timestamp: string;
}

/** The process is up and serving: no dependency is checked. */
export const liveness = (): HealthReport => ({
  status: "ok",
  timestamp: new Date().toISOString(),
});

// Deliberately not a dependency probe: a Postgres or Redis outage would take
// every replica out of rotation at once, turning a slow dependency into a
// down service. Requests that need them fail with 503 instead.
/** Ready while the process is not draining; it only listens once it is set up. */
export const readiness = (): HealthReport => ({
  status: draining ? "draining" : "ok",
  timestamp: new Date().toISOString(),
});
