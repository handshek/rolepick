// Writes web/favicon.svg from RolePick's mark in web/app/brand.tsx: `bun scripts/favicon.tsx`.
// A favicon has no currentColor, so it takes Pine's ink for the browser's light or dark theme. A tab gives it 16px and
// nothing beside it, so it drops the icon margin: the box ends where the case and the badge do (0 to 557).

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { Mark } from "../web/app/brand.tsx";

export const FAVICON = join(import.meta.dir, "../web/favicon.svg");

export function faviconSvg(): string {
  const style = "<style>svg{color:oklch(20% 0.018 171.9)}@media (prefers-color-scheme:dark){svg{color:oklch(96.5% 0.004 159.9)}}</style>";
  return (
    renderToStaticMarkup(<Mark size={32} />)
      .replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ')
      .replace(/viewBox="[^"]+"/, 'viewBox="-4 -4 565 565"')
      .replace(' aria-hidden="true"', "")
      .replace(' focusable="false"', "")
      .replace(/(<svg[^>]*>)/, `$1${style}`) + "\n"
  );
}

if (import.meta.main) writeFileSync(FAVICON, faviconSvg());
