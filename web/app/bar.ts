// The top bar's action slot: a screen puts its main action there while its own header is scrolled out of view.

import { createContext, type ReactNode } from "react";

export const BarContext = createContext<(action: ReactNode) => void>(() => {});
