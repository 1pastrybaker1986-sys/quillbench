import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

function buildSha(): string {
  try {
    return execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    return process.env.COMMIT_REF?.slice(0, 7) ?? "unknown";
  }
}
const QB_BUILD = buildSha();

// The marketing site is static HTML in public/ (including public/index.html).
// The writing app is this Vite entry and is published at /app/.
export default defineConfig({
  plugins: [
    react(),
    {
      name: "qb-build-sha",
      transformIndexHtml(html) {
        return html.replace("</head>", `    <meta name="qb-build" content="${QB_BUILD}" />\n  </head>`);
      },
    },
  ],
  define: {
    __QB_BUILD__: JSON.stringify(QB_BUILD),
  },
  base: "/",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: resolve(rootDir, "app/index.html"),
    },
  },
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
});
