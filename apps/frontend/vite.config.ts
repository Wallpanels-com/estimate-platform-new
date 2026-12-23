import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [
    react(),
    {
      name: "inline-page-skeleton",
      async transformIndexHtml(html) {
        // No extra round trip or React dependency on the first paint.
        const result = await build({
          entryPoints: [
            fileURLToPath(new URL("./src/boot.ts", import.meta.url)),
          ],
          bundle: true,
          format: "iife",
          minify: true,
          write: false,
        });
        return {
          html,
          tags: [
            {
              tag: "script",
              children: result.outputFiles[0].text,
              injectTo: "body",
            },
          ],
        };
      },
    },
  ],
  optimizeDeps: { exclude: ["@huggingface/transformers", "onnxruntime-web"] },
  envDir: "../..",
  server: {
    host: "127.0.0.1",
    port: 5190,
    strictPort: true,
    proxy: Object.fromEntries(
      ["/api", "/storage", "/health"].map((path) => [
        path,
        {
          target: process.env.BACKEND_URL || "http://127.0.0.1:8010",
          changeOrigin: true,
        },
      ]),
    ),
  },
});
