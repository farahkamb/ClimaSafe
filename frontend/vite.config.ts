import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      disable: Boolean(process.env.VITEST),
      registerType: "prompt",
      includeAssets: ["favicon.svg", "apple-touch-icon.png", "offline.html"],
      manifest: {
        id: "/",
        name: "ClimaSafe",
        short_name: "ClimaSafe",
        description:
          "ClimaSafe — Surveillance des risques climatiques au Maroc, cache local IndexedDB et assistant sécurité déterministe hors ligne.",
        theme_color: "#0F2744",
        background_color: "#f4f7fb",
        display: "standalone",
        orientation: "portrait-primary",
        scope: "/",
        start_url: "/",
        lang: "fr",
        categories: ["weather", "utilities", "safety"],
        icons: [
          {
            src: "/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
          {
            src: "/favicon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
        ],
      },
      workbox: {
        globPatterns: [
          "**/*.{js,css,html,ico,png,svg,woff,woff2,webmanifest}",
        ],
        cleanupOutdatedCaches: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/__\//,
          /^\/manifest\.webmanifest$/,
        ],
        runtimeCaching: [
          {
            // Never cache live weather or Risk Engine API responses (or network errors) in SW Cache Storage.
            urlPattern: ({ url }) => url.pathname.startsWith("/api/"),
            handler: "NetworkOnly",
          },
          {
            // Never cache Firebase, App Check, or Gemini Cloud credentials/endpoints.
            urlPattern: ({ url }) =>
              /(?:googleapis\.com|gstatic\.com|google\.com|firebaseio\.com|firebaseapp\.com)$/i.test(
                url.hostname,
              ),
            handler: "NetworkOnly",
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    port: 5173,
    host: true,
  },
});
