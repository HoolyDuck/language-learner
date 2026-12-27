import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const worker = "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  // `npm run dev` serves everything from the Worker. `npm run dev:ui` adds hot reload on top of it.
  server: { proxy: { "/api": { target: worker, changeOrigin: true, headers: { origin: worker } } } },
});
