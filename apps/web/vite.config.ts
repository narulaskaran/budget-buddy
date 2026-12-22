import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

/** Leaves a `.br` and a `.gz` beside each text file for the server to send. */
function precompress(): Plugin {
  let dir = "";
  return {
    name: "precompress",
    apply: "build",
    configResolved(config) {
      dir = join(config.root, config.build.outDir);
    },
    async closeBundle() {
      const files = await readdir(dir, { recursive: true });
      await Promise.all(
        files
          .filter((name) => /\.(js|css|svg|json|html)$/.test(name))
          .map(async (name) => {
            const file = join(dir, name);
            const text = await readFile(file);
            if (text.length < 1024) return;
            await writeFile(
              file + ".br",
              await promisify(brotliCompress)(text),
            );
            await writeFile(
              file + ".gz",
              await promisify(gzip)(text, { level: 9 }),
            );
          }),
      );
    },
  };
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [react(), tailwind(), precompress()],
});
