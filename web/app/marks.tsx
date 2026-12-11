// Small marks the screens share: a board's favicon, a result's icon, a check's icon.
// The word always sits next to the icon, so the icon only speeds up reading; it never carries the meaning alone.

import { useState } from "react";
import type { Bucket } from "../../src/types.ts";
import type { Check } from "../../src/summary.ts";
import { cn } from "@/lib/quartz/utils";
import { Icon, CheckmarkFilled, CloseOutline, Help, SubtractAlt, type QuartzIcon } from "@/components/quartz/icon";

const BOX = { 14: "size-3.5", 16: "size-4", 20: "size-5" } as const;

/**
 * A board's favicon (fetched once by the server from the board's own site), or its first letter when it has none.
 * Many favicons are black, so in the dark theme each sits on a small light chip (.board-favicon in app.css).
 */
export function BoardIcon({ host, name, size = 16, className }: { host?: string; name: string; size?: keyof typeof BOX; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!host || failed)
    return (
      <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-inner bg-tile type-label-sm text-text-2", BOX[size], className)}>
        {name.replace(/^www\./, "").charAt(0).toUpperCase()}
      </span>
    );
  return <img alt="" src={`/api/icon?host=${encodeURIComponent(host)}`} onError={() => setFailed(true)} className={cn("board-favicon shrink-0 rounded-inner object-contain", BOX[size], className)} />;
}

export const RESULT_ICON: Record<Bucket, { icon: QuartzIcon; className: string }> = {
  apply: { icon: CheckmarkFilled, className: "mark-ok" },
  maybe: { icon: Help, className: "text-warn-text" },
  skip: { icon: SubtractAlt, className: "text-text-3" },
};

export function ResultIcon({ bucket, size = 16, className }: { bucket: Bucket; size?: 12 | 16 | 20 | 24; className?: string }) {
  const r = RESULT_ICON[bucket];
  return <Icon icon={r.icon} size={size} className={cn(r.className, className)} />;
}

const CHECK_ICON: Record<Check["status"], { icon: QuartzIcon; className: string; word: string }> = {
  yes: { icon: CheckmarkFilled, className: "mark-ok", word: "Yes" },
  no: { icon: CloseOutline, className: "text-fail-text", word: "No" },
  unclear: { icon: Help, className: "text-text-3", word: "Not sure" },
};

export function CheckIcon({ status, size = 16, className }: { status: Check["status"]; size?: 12 | 16 | 20 | 24; className?: string }) {
  const c = CHECK_ICON[status];
  return <Icon icon={c.icon} size={size} label={c.word} className={cn(c.className, className)} />;
}

/** One check with its icon ("Open to India"): one of a row of four. */
export function CheckChip({ check, className }: { check: Check; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1 type-body-sm", check.status === "unclear" ? "text-text-3" : "text-text-2", className)}>
      <CheckIcon status={check.status} />
      <span className="truncate">{check.label}</span>
    </span>
  );
}

export function CheckAnswer({ status }: { status: Check["status"] }) {
  const c = CHECK_ICON[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 type-body-sm", status === "unclear" ? "text-text-3" : "text-text-2")}>
      <Icon icon={c.icon} size={16} className={c.className} />
      {c.word}
    </span>
  );
}
