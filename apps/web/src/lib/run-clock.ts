/** First-seen start times per run id. Module-level so remounts and refetches
 *  never reset the elapsed timer. A server seed replaces an unseeded first-seen
 *  value, so a late `startedAt` corrects the clock; a value that itself came
 *  from a seed is left alone afterwards. */
const starts = new Map<string, number>();
const durations = new Map<string, number>();
const seeded = new Set<string>();

/** Both maps are capped so a long-lived tab with many runs cannot grow without bound. */
const MAX_ENTRIES = 200;

function cap(map: Map<string, number>, alsoUnseed?: Set<string>) {
  while (map.size > MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
    alsoUnseed?.delete(oldest);
  }
}

export function getRunStart(runId: string, seedMs?: number): number {
  const existing = starts.get(runId);
  if (seedMs !== undefined && Number.isFinite(seedMs)) {
    if (existing !== undefined && seeded.has(runId)) return existing;
    seeded.add(runId);
    starts.set(runId, seedMs);
    cap(starts, seeded);
    return seedMs;
  }
  if (existing !== undefined) return existing;
  const start = Date.now();
  starts.set(runId, start);
  cap(starts, seeded);
  return start;
}

export function getRunDuration(runId: string): number | undefined {
  return durations.get(runId);
}

/** The start time already recorded for a run, if any. Reads without creating one,
 *  so a completed run can be measured without restarting its clock. */
export function peekRunStart(runId: string): number | undefined {
  return starts.get(runId);
}

/** Call when a run ends. Freezes the elapsed value as the fallback duration
 *  (used only when the steps block carries no `durationMs`). */
export function endRun(runId: string): number | undefined {
  const start = starts.get(runId);
  if (start === undefined || durations.has(runId)) return durations.get(runId);
  const duration = Date.now() - start;
  durations.set(runId, duration);
  cap(durations);
  return duration;
}
