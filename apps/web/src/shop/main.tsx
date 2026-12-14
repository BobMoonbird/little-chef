import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import "../styles.css";
import { Groceries } from "./Groceries";
import { startKitchenSync } from "../kitchen";

// Groceries: the shopping list on its own, as a second Home Screen app.
registerSW({ immediate: true });
startKitchenSync();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Groceries />
  </StrictMode>,
);
