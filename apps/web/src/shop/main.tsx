import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import { startUpdates } from "../update";
import { Groceries } from "./Groceries";
import { startKitchenSync } from "../kitchen";

// Groceries: the shopping list on its own, as a second Home Screen app.
startUpdates();
startKitchenSync();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Groceries />
  </StrictMode>,
);
