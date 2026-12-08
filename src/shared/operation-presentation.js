import { t } from "./i18n.js";
import { createBatchOperationResult, addOperationSuccess, addOperationFailure, addOperationSkip } from "./operation-result.js";

export function operationItemFromRow(row, after) {
  return {
    id: row.id,
    kind: row.type === "local" ? "localStorage" : row.type === "session" ? "sessionStorage" : "cookies",
    name: row.name,
    before: structuredClone(row.raw),
    after: after === null ? null : structuredClone(after)
  };
}

/**
 * Build one recoverable delete item for every row in the current site's data.
 * Keeping the rows grouped by kind lets callers preserve the existing read
 * contract while submitting one cross-view operation to the background queue.
 */
export function operationItemsFromSiteDataRows(rowsByKind = {}) {
  return ["cookies", "localStorage", "sessionStorage"].flatMap((kind) =>
    (Array.isArray(rowsByKind[kind]) ? rowsByKind[kind] : [])
      .map((row) => operationItemFromRow(row, null))
  );
}

export function operationToBatchResult(job, { undo = false, itemIds = null } = {}) {
  const result = createBatchOperationResult();
  for (const item of job.items) {
    if (itemIds && !itemIds.includes(item.id)) continue;
    if (item.state === (undo ? "undone" : "applied")) {
      addOperationSuccess(result, item, undo ? item.before : item.after);
    } else if (["failed", "conflict", "undo-failed", "undo-conflict"].includes(item.state)) {
      addOperationFailure(result, item, item.error || t("The operation could not be completed."));
    }
  }
  if (!undo) {
    for (const entry of job.skipped || []) {
      addOperationSkip(result, entry.item || entry, entry.reason);
    }
  }
  return result;
}

export function assertOperationSucceeded(job) {
  const failure = job.items.find((item) => item.state !== "applied");
  if (failure) throw new Error(failure.error || t("The operation was not completed. Open Operations to review its result."));
  return job;
}
