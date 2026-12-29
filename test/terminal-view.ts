import { LiveView } from "../src/ui.ts";

// LiveView chooses its rendering mode at construction. The simulated terminal can redraw
// even when the test runner itself only supports plain text.
export function terminalView(options: ConstructorParameters<typeof LiveView>[0]) {
  const previous = process.env.TERM;
  try {
    process.env.TERM = "xterm-256color";
    return new LiveView(options);
  } finally {
    if (previous === undefined) delete process.env.TERM;
    else process.env.TERM = previous;
  }
}
