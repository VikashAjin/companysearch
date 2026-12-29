import { defineConfig } from "vite";

const apiTarget = process.env.VITE_API_TARGET || ["http:", "", "127.0.0.1:8000"].join("/");

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
