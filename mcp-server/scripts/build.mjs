import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSource = path.resolve(root, "../src");
const forbidden = /server-only|firebaseAdmin|^firebase(\/|$)|^next(\/|$)|^react/;

fs.rmSync(path.join(root, "dist"), { recursive: true, force: true });
const result = await build({
  absWorkingDir: root,
  entryPoints: ["src/main-http.ts", "src/main-stdio.ts", "src/main-token.ts", "src/main-ctl.ts", "src/main-signin.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  metafile: true,
  plugins: [{
    name: "ledgerly",
    setup(builder) {
      builder.onResolve({ filter: /^@\// }, ({ path: name, importer }) => {
        const base = path.join(appSource, name.slice(2));
        const file = [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find((candidate) => fs.existsSync(candidate));
        return file ? { path: file } : { errors: [{ text: `${importer} needs ${name}, which does not exist` }] };
      });
      // Code that opens Firebase with write access must never end up in this server.
      builder.onResolve({ filter: forbidden }, ({ path: name, importer }) =>
        ({ errors: [{ text: `${path.relative(root, importer)} imports ${name}, which is not allowed here` }] }));
      // Everything else from npm is installed next to the bundle.
      builder.onResolve({ filter: /^[^./]/ }, ({ path: name, kind }) => kind === "entry-point" ? undefined : { path: name, external: true });
    },
  }],
});
// The sign-in page runs in the browser, so it is a separate bundle.
await build({ absWorkingDir: root, entryPoints: { "signin-page": "signin-page/page.ts" }, outdir: "dist", bundle: true, minify: true, platform: "browser", target: "es2022", format: "esm" });
const shared = Object.keys(result.metafile.inputs).filter((file) => file.startsWith("../src/")).sort();
fs.writeFileSync(path.join(root, "dist", "ledgerly-files.json"), JSON.stringify(shared, null, 2));
console.log(`Built dist/ using ${shared.length} Ledgerly files.`);
