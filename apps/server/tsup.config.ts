import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/backup.ts", "src/restore-drill.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // Bundle the shared workspace package; keep real npm packages (native ones especially) external.
  noExternal: ["@little-chef/shared"],
});
