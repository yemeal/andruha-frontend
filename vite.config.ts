import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";

function designBook(): Plugin {
  const root = new URL("./docs/design-book/", import.meta.url);
  return {
    name: "andruha-design-book",
    apply: "build",
    buildStart() {
      this.emitFile({
        type: "chunk",
        id: fileURLToPath(new URL("media-demo.js", root)),
        fileName: "design-book/media-demo.js",
      });
    },
    async generateBundle() {
      const fonts = new URL("../../src/fonts/", root);
      for (const file of await readdir(fonts)) {
        if (file.endsWith(".woff2"))
          this.emitFile({
            type: "asset",
            fileName: "design-book/fonts/" + file,
            source: await readFile(new URL(file, fonts)),
          });
      }
      const images = await readdir(new URL("images/", root));
      const files = [
        "index.html",
        "book.js",
        "book.css",
        "inventory.js",
        "components.js",
        ...images
          .filter(
            (name) =>
              name.endsWith(".webp") || /^photo-\d+-\d+\.png$/.test(name),
          )
          .map((name) => "images/" + name),
      ];
      for (const file of files) {
        const bytes = await readFile(new URL(file, root));
        const source =
          file.endsWith(".css") || file.endsWith(".html")
            ? bytes
                .toString("utf8")
                .replaceAll("../../public/", "../")
                .replaceAll("../../src/ui/", "")
                .replaceAll("../../src/fonts/", "fonts/")
            : bytes;
        this.emitFile({
          type: "asset",
          fileName: "design-book/" + file,
          source,
        });
      }
      for (const file of [
        "controls.css",
        "chat-bubbles.css",
        "presence.css",
        "loading.css",
      ]) {
        this.emitFile({
          type: "asset",
          fileName: "design-book/" + file,
          source: await readFile(new URL("../../src/ui/" + file, root)),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [vue(), designBook()],
  server: {
    proxy: {
      "/api": {
        target: process.env.ANDRUHA_GATEWAY_URL || "http://127.0.0.1:8080",
        changeOrigin: true,
      },
      "/ws": {
        target: process.env.ANDRUHA_GATEWAY_URL || "http://127.0.0.1:8080",
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
