import { createRoot } from "react-dom/client";
import { QuartzPortalProvider } from "@/lib/quartz/portal";
import { App } from "./app/App.tsx";

createRoot(document.getElementById("root")!).render(
  <QuartzPortalProvider>
    <App />
  </QuartzPortalProvider>,
);
