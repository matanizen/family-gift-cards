/**
 * Multi-batch stale `_scan-tmp` object drain helper.
 *
 * Repeatedly queries batches of orphaned temporary scan files and deletes them
 * in Storage chunks until the queue is completely empty (or a safe iteration
 * ceiling is reached), preventing large backlogs from accumulating across runs.
 */

export interface DrainStaleScanTempOptions {
  batchSize?: number;
  deleteChunkSize?: number;
  maxBatches?: number;
  listStaleBatch: (batchSize: number) => Promise<string[]>;
  removePaths: (paths: string[]) => Promise<{ removedCount: number; error?: boolean }>;
}

export interface DrainStaleScanTempResult {
  totalRemoved: number;
  batchesProcessed: number;
  drainedCompletely: boolean;
}

export async function drainStaleScanTempObjects(
  options: DrainStaleScanTempOptions
): Promise<DrainStaleScanTempResult> {
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 500, 1000));
  const deleteChunkSize = Math.max(1, Math.min(options.deleteChunkSize ?? 100, 200));
  const maxBatches = Math.max(1, Math.min(options.maxBatches ?? 20, 100));

  let totalRemoved = 0;
  let batchesProcessed = 0;
  let drainedCompletely = false;

  for (let iteration = 0; iteration < maxBatches; iteration += 1) {
    const stalePaths = await options.listStaleBatch(batchSize);
    batchesProcessed += 1;

    if (stalePaths.length === 0) {
      drainedCompletely = true;
      break;
    }

    let removedInBatch = 0;
    for (let i = 0; i < stalePaths.length; i += deleteChunkSize) {
      const chunk = stalePaths.slice(i, i + deleteChunkSize);
      try {
        const res = await options.removePaths(chunk);
        if (!res.error && res.removedCount > 0) {
          removedInBatch += res.removedCount;
        }
      } catch {
        // Best-effort per chunk; continue remaining chunks
      }
    }

    totalRemoved += removedInBatch;

    // Guard against reporting `drainedCompletely = true` (or infinite loops) if
    // Storage failed to delete any objects in this batch (even on a partial batch).
    if (removedInBatch === 0) {
      drainedCompletely = false;
      break;
    }

    // Stop if fewer than a full batch came back (queue is now empty)
    if (stalePaths.length < batchSize) {
      drainedCompletely = true;
      break;
    }
  }

  return {
    totalRemoved,
    batchesProcessed,
    drainedCompletely,
  };
}
