import { SheetInUseError } from "../utils/errors.js";
import type { Prisma } from "../utils/db/prisma.js";
import { db } from "../utils/db/index.js";

/**
 * Claims: one spreadsheet backs tables in at most one unarchived upload
 * source, the first to claim it. A claim is written (in `upload_claims`) in
 * the transaction that gives a source its first table of the spreadsheet,
 * released when the source's last table of it is removed or the source is
 * deleted, and moves with the source on a transfer (it names the source).
 * `sheet_in_use` never says whose a claim is.
 */

/** The vendor a Google Sheets claim is kept under. */
export const SHEETS_VENDOR = "google-sheets";

/**
 * Claims the spreadsheet for the source in `tx`: a claim the source already
 * holds is fine; another source's is `SheetInUseError`. A concurrent claim
 * by another source waits on the first to commit, then sees it.
 */
export const claimSpreadsheet = async (
  tx: Prisma.TransactionClient,
  sourceId: string,
  spreadsheetId: string
): Promise<void> => {
  if (await db.uploadClaims.claim(SHEETS_VENDOR, spreadsheetId, sourceId, tx)) {
    return;
  }
  const held = await db.uploadClaims.findHolder(
    SHEETS_VENDOR,
    spreadsheetId,
    tx
  );
  if (held !== sourceId) throw new SheetInUseError();
};

/**
 * Deletes the source's claims of spreadsheets none of its tables comes from
 * any more. A table its owner removed does not count; one a sync marked
 * missing (its tab deleted in Sheets) does, as it comes back with its tab.
 */
export const releaseUnusedClaims = async (
  tx: Prisma.TransactionClient,
  sourceId: string
): Promise<void> => {
  await db.uploadClaims.releaseUnusedSheets(SHEETS_VENDOR, sourceId, tx);
};

/** Deletes every claim of the source: it is being deleted. */
export const releaseAllClaims = async (
  tx: Prisma.TransactionClient,
  sourceId: string
): Promise<void> => {
  await db.uploadClaims.releaseAll(sourceId, tx);
};

/**
 * A pre-check before reading or loading a spreadsheet: `SheetInUseError`
 * when a source other than `sourceId` claims it. The claim written in the
 * change's own transaction is the guard; this only answers early.
 */
export const assertSheetUnclaimed = async (
  spreadsheetId: string,
  sourceId?: string,
  tx?: Prisma.TransactionClient
): Promise<void> => {
  const held = await db.uploadClaims.findHolder(
    SHEETS_VENDOR,
    spreadsheetId,
    tx
  );
  if (held !== null && held !== sourceId) throw new SheetInUseError();
};
