import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The PHP API runs on :8000 (see README). Proxying /api keeps the front end and API on one
// origin during development, so the PHP session cookie just works.
// `host: true` lets phones on the same Wi-Fi open the dev site (http://<your-PC-IP>:5173).
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      "/api": process.env.API_URL ?? "http://localhost:8000",
    },
  },
  preview: {
    port: 4173,
    host: true,
    proxy: {
      "/api": process.env.API_URL ?? "http://localhost:8000",
    },
  },
});
