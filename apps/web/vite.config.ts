import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { ICONS } from "./src/icons.ts";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "icon-subset",
      transformIndexHtml: (html) => html.replace("%ICONS%", [...ICONS].sort().join(",")),
    },
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: null, // registered in main.tsx
      // Cloudflare Access only lets requests through with the sign-in cookie, so
      // the manifest must be fetched with credentials or iOS cannot install the app.
      useCredentials: true,
      injectManifest: { globPatterns: ["**/*.{js,css,html,svg,png,woff2,webmanifest}"] },
      manifest: {
        id: "/",
        name: "Cheff Guy",
        short_name: "Cheff Guy",
        description: "Your recipes, cook mode and kitchen.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait",
        background_color: "#FCFBFD",
        theme_color: "#FCFBFD",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
    {
      // The PWA plugin links the app's manifest into every page; Groceries has its own.
      name: "groceries-manifest",
      enforce: "post",
      transformIndexHtml: {
        order: "post",
        handler: (html, ctx) => (ctx.filename.endsWith("shop.html") ? html.replace(/<link rel="manifest" href="\/manifest\.webmanifest"[^>]*>/, "") : html),
      },
    },
  ],
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8787", "/media": "http://127.0.0.1:8787", "/health": "http://127.0.0.1:8787" },
  },
  build: {
    target: "es2022",
    // Two pages: the app, and Groceries at /shop with its own manifest.
    rollupOptions: { input: { main: "index.html", shop: "shop.html" } },
  },
});
