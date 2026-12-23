import { readFile, readdir, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

// Compress public build output once. Private API responses never go through this path.
const root = new URL("./dist/assets/", import.meta.url);
for (const name of await readdir(root)) {
  if (!/\.(js|mjs|css|wasm)$/.test(name)) continue;
  const file = await readFile(new URL(name, root));
  if (file.length >= 1024)
    await writeFile(new URL(name + ".gz", root), gzipSync(file, { level: 9 }));
}
