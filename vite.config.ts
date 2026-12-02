import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "/Card-Spotter/",
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      // GitHub Pages serves this repo at /Card-Spotter/ (the name is case-sensitive).
      scope: "/Card-Spotter/",
      includeAssets: ["favicon.png", "icons/apple-touch-icon.png"],
      manifest: {
        name: "Card Spotter",
        short_name: "Card Spotter",
        description: "Point a camera at one playing card and read its rank and suit.",
        theme_color: "#10241c",
        background_color: "#10241c",
        display: "standalone",
        orientation: "portrait",
        start_url: "/Card-Spotter/",
        scope: "/Card-Spotter/",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
        globPatterns: ["**/*.{js,css,html,svg,png,json,wasm,ico,webmanifest}"],
        navigateFallback: "/Card-Spotter/index.html",
      },
    }),
  ],
  server: { host: "0.0.0.0", port: 43123, strictPort: true, allowedHosts: true },
  preview: { host: "0.0.0.0", port: 43124, strictPort: true, allowedHosts: true },
});
