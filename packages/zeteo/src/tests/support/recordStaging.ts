import { recordStaging, type RecordStaging } from "../../uploads/staging.js";
import { withTransaction } from "../../utils/transaction.js";

/** What the upload controllers pass to `stageUpload` and `stageSheets`: the staging recorded in a transaction of its own. */
export const recordStagingForTest: RecordStaging = (input) =>
  withTransaction((tx) => recordStaging(tx, input));
