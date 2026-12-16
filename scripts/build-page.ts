// Builds the page into dist/web for the package. `npm pack` runs it first (prepack): an installed RolePick has no
// web/ source and no Tailwind to build with, so it serves this build (see PREBUILT in src/page.ts).

import { buildPage, PREBUILT } from "../src/page.ts";

await buildPage(PREBUILT);
console.log(`Built the page into ${PREBUILT}`);
