import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  base: "/travelmaster/",
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:3001",
      "/travelmaster/api": {
        target: "http://127.0.0.1:3001",
        rewrite: path => path.replace(/^\/travelmaster/, ""),
      },
    },
  },
});
