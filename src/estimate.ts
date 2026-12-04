// The rough cost shown before a run starts. Pure, so the web page can use it too.

/** Each board's list, then a few credits per check. Capped. */
export function estimateCredits(boards: number, maxJobs: number, cap: number): number {
  return Math.min(cap, boards * 2 + maxJobs * 3);
}

/**
 * Extra listing pages each board may read when several are ticked. Reading boards first must not eat
 * the credits the checks need (about 3 each), so the pages left after that reserve are shared out.
 * A board's own page is always read; one more page only pays off with its sitemap call too, so a
 * share under 3 credits reads the first page alone. One board keeps the full --pages.
 */
export function pagesPerBoard(boards: number, maxPages: number, maxJobs: number, cap: number): number {
  if (boards <= 1) return maxPages;
  const share = Math.floor((cap - maxJobs * 3) / boards);
  return share >= 3 ? Math.min(maxPages, share - 2) : 0;
}
