import { startRunsHousekeepingJob } from "./jobs/runsHousekeeping.js";
import { startRefreshJob } from "./jobs/refreshSources.js";

// Background work: the scheduled catalogue refresh and Sheets sync, and the
// runs housekeeping. Runs in processes started with ROLE=worker or ROLE=all.
// Every job is safe on several pods at once: a Redis lock per source, or one
// for the sweep.

let stopRefreshJob: (() => Promise<void>) | null = null;
let stopHousekeepingJob: (() => Promise<void>) | null = null;

export const startWorker = (): void => {
  stopRefreshJob = startRefreshJob();
  stopHousekeepingJob = startRunsHousekeepingJob();
};

/** Stops each job and waits briefly for a sweep in progress. */
export const stopWorker = async (): Promise<void> => {
  const stops = [stopRefreshJob, stopHousekeepingJob];
  stopRefreshJob = null;
  stopHousekeepingJob = null;
  await Promise.all(stops.map((stop) => stop?.()));
};
