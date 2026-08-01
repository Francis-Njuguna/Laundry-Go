import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  // Env lives in the monorepo root, not per-app, so VITE_* vars (notably
  // VITE_NOMINATIM_URL) are shared by all three frontends.
  envDir: path.resolve(__dirname, "../.."),
  resolve: {
    alias: {
      "@laundrygo/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
      "@laundrygo/ui":     path.resolve(__dirname, "../../packages/ui/src/index.ts"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api":     "http://localhost:4000",
      "/socket.io": { target: "http://localhost:4000", ws: true },
    },
  },
});
