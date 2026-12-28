# RolePick

Finds jobs worth applying to: reads job boards, shortlists the jobs that fit one person, reads each posting, and sorts them into Apply, Maybe and Skip with quotes from the posting.

## Language

**Board**:
A web page that lists many jobs: a job site's category or search page, or one company's careers page.
_Avoid_: site, source, feed (a feed is one way a board is read)

**Picked board**:
A board we chose and tested, offered to everyone in the board checklist. Only boards that worked reliably in test runs are picked.
_Avoid_: default board, built-in board

**Own board**:
A board link a person adds themselves, for a board we didn't pick (another country's board, a niche site). It is tried once when added, then kept in their checklist until they remove it.
_Avoid_: custom board, user board

**Board checklist**:
The screen where a person ticks the boards to screen: picked boards first, then their own boards, then a way to add one.

**Selection**:
The boards ticked for a run. It is remembered, and the next run offers to reuse it.

**Run**:
One screening of a selection. Every board in it feeds one shortlist and one set of results. The job and credit limits are for the whole run, however many boards it has.

**Shortlist**:
The few jobs, across all boards in a run, chosen from their titles for a full check.

**Check**:
Reading one shortlisted job's posting to settle where you can work from and whether it's still open.

**Apply / Maybe / Skip**:
The result of a check. Apply: both settled in your favour, with quotes. Maybe: something is still open, named in "to check". Skip: a quote rules it out.

**Reason**:
Why a check came out as it did, one of a fixed list in `src/reasons.ts` ("location not confirmed", "closed", "sources disagree"). A Maybe's reasons decide what it says to check.

**Interrupted run**:
A run whose server died before it finished (a crash, a kill, a reboot), or that the model account's spending limit ended. Its finished checks are kept. **Resume** picks it up: the same shortlist, checking only the jobs whose check never finished. It never resumes on its own.
_Avoid_: crashed run, failed run (a failed run ended on an error)

**Seen job**:
A job checked in an earlier run (last 14 days). It isn't checked again, but its earlier result is shown.

## Relationships

- A **Run** screens one **Selection**; a **Selection** holds one or more **Boards** (picked or own).
- A job listed on two **Boards** in one **Run** is one job: checked once, shown with both boards.
- A **Shortlist** is drawn from all boards in the **Run** together, not per board.

## Example dialogue

> **Dev:** "If someone ticks We Work Remotely and adds their own Berlin board, is that two runs?"
> **Domain expert:** "One run. Both boards feed one shortlist, and the results say which board each job came from."

## Flagged ambiguities

- "Someone from a different country" meant boards from other countries, not people living elsewhere. The terminal still screens for remote from India; the web page asks where (Workplace × Country, `src/search.ts`).

- "Job board" was used for both a job site and a company's careers page. Resolved: both are a **Board**.
