// The stores (src/lib/*.svelte.ts) under node --test, as Vite compiles them: imports without their ending, TypeScript
// that isn't only types, and Svelte's runes. Import this first, then a store with `await import(...)`.
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { compileModule } from "svelte/compiler";
import { initSync } from "../../src/core-wasm/core.js";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "virtual:embedded") return { url: "data:text/javascript,export default {}", shortCircuit: true }; // vite.config.js: the single file's
    if (spec.startsWith(".") && ctx.parentURL?.includes("/src/lib/"))
      for (const end of [".ts", "/index.ts"]) {
        const u = new URL(spec + end, ctx.parentURL);
        if (existsSync(u)) return next(u.href, ctx);
      }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (!url.includes("/src/lib/") || !url.endsWith(".ts")) return next(url, ctx);
    let source = stripTypeScriptTypes(readFileSync(new URL(url), "utf8"), { mode: "transform" });
    if (url.endsWith(".svelte.ts")) source = compileModule(source, { filename: url, generate: "client" }).js.code;
    return { format: "module", source: `import.meta.env ??= {};${source}`, shortCircuit: true };
  },
});

initSync({ module: readFileSync(new URL("../../src/core-wasm/core_bg.wasm", import.meta.url)) });
