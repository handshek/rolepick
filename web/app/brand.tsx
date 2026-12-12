// RolePick's mark: Font Awesome's briefcase with a circle-check badge at its lower right. The design is the Doop
// frame "JobCheck" on the page "Brand 2". web/favicon.svg is this same drawing; scripts/favicon.tsx writes it.

import { useId } from "react";
import { Briefcase, CheckmarkFilled } from "@/components/quartz/icon";

const [W, H, , , CASE] = Briefcase.icon;
const [, , , , CHECK] = CheckmarkFilled.icon;
// The same box as Quartz's Icon, an eighth of the glyph as margin, so the mark sits on a line with the icons.
const PAD = H / 8;
const BADGE = 0.55;
const CENTRE = 416;
// The cut-out is wider than the badge, so a ring of empty space keeps the two apart at 16px.
const GAP = 190;
const AT = CENTRE - (CheckmarkFilled.icon[1] / 2) * BADGE;
// The whole box less that circle: what of the case stays drawn.
const CUT = `M${-PAD} ${-PAD}h${W + PAD * 2}v${H + PAD * 2}h${-(W + PAD * 2)}z M${CENTRE - GAP} ${CENTRE}a${GAP} ${GAP} 0 1 0 ${GAP * 2} 0a${GAP} ${GAP} 0 1 0 ${-GAP * 2} 0z`;

export function Mark({ size = 20 }: { size?: 16 | 20 | 24 | 32 }) {
  const cut = useId();
  return (
    <svg
      viewBox={`${-PAD} ${-PAD} ${W + PAD * 2} ${H + PAD * 2}`}
      width={size}
      height={size}
      fill="currentColor"
      focusable="false"
      aria-hidden
    >
      <clipPath id={cut}>
        <path clipRule="evenodd" d={CUT} />
      </clipPath>
      <path d={String(CASE)} clipPath={`url(#${cut})`} />
      <path d={String(CHECK)} transform={`translate(${AT} ${AT}) scale(${BADGE})`} />
    </svg>
  );
}
