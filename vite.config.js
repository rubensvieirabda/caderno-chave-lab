import fs from "node:fs";
import { defineConfig } from "vite";

// base relativo: funciona em https://<user>.github.io/<repo>/ sem configurar o nome do repo.
export default defineConfig({
  base: "./",
  build: { sourcemap: false, assetsInlineLimit: 0 },
  plugins: [{
    name: "inject-catalog",
    transformIndexHtml(html) {
      const c = fs.readFileSync("content/catalog.json", "utf8").replace(/</g, "\\u003c");
      return html.replace("<!--CATALOG-->", `<script>window.__CATALOG__ = ${c.trim()};</script>`);
    }
  }]
});
