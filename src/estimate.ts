// The rough cost shown before a run starts. Pure, so the web page can use it too.

/** Each board's list, then a few credits per check. Capped. */
export function estimateCredits(boards: number, maxJobs: number, cap: number): number {
  return Math.min(cap, boards * 2 + maxJobs * 3);
}
