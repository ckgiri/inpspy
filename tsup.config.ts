import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    target: "es2020",
    clean: true,
  },
  {
    entry: { react: "src/react.ts" },
    format: ["esm", "cjs"],
    dts: true,
    target: "es2020",
    // The React entry imports the main entry by name, so both share one session at runtime.
    external: ["react", "inpspy"],
    // Lets Next.js App Router server components import <InpSpy />.
    banner: { js: '"use client";' },
  },
]);
