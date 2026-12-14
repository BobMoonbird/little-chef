import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { startUpdates } from "./update";
import { App } from "./App";
import { startTimerWatch } from "./timers";
import { startKitchenSync } from "./kitchen";

startUpdates();
startTimerWatch();
startKitchenSync();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
