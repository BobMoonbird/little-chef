import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import "./styles.css";
import { App } from "./App";
import { startTimerWatch } from "./timers";
import { startKitchenSync } from "./kitchen";

registerSW({ immediate: true });
startTimerWatch();
startKitchenSync();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
