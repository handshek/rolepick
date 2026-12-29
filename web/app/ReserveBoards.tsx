import { useId, useState } from "react";
import { Button } from "@/components/quartz/ui/button";
import { ChevronDown, Icon } from "@/components/quartz/icon";
import { boardParts } from "./words.ts";

/** The queue shrinks in place as boards are read. Keep it closed unless requested. */
export function ReserveBoards({ names, creditCap, finished }: { names?: string[]; creditCap: number; finished?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!names?.length) return null;
  return (
    <div className="min-w-0 p-1">
      <Button
        variant="ghost"
        className="w-full justify-start"
        title={finished ? undefined : "Used if a board fails or the shortlist needs more jobs, within the credit limit"}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Icon icon={ChevronDown} size={12} className={open ? undefined : "-rotate-90"} />
        {names.length} {names.length === 1 ? "board" : "boards"} {finished ? "held in reserve" : "in reserve"}
        <span className="ml-auto type-body-sm text-text-3 tabular-nums">{creditCap}-credit limit</span>
      </Button>
      <div id={id} hidden={!open}>
        <ol className="grid gap-x-4 gap-y-2 px-3 py-2 type-body-sm text-text-2 sm:grid-cols-2">
          {names.map((name, i) => {
            const { site, section } = boardParts(name);
            return (
              <li key={name} className="flex min-w-0 gap-2">
                <span className="text-text-3 tabular-nums">{i + 1}.</span>
                <span className="min-w-0 wrap-anywhere">{site} <span className="text-text-3">{section}</span></span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
