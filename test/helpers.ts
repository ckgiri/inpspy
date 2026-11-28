import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/* Shared by the real-browser test and scripts/screenshots.mjs. Only erasable TypeScript here. */

const EDGE_PATHS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/microsoft-edge",
  "/usr/bin/google-chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
];

/** Edge (or any Chromium set in BROWSER_PATH), or null if none is installed. */
export function findBrowser(): string | null {
  const fromEnv = process.env.BROWSER_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return EDGE_PATHS.find((p) => existsSync(p)) ?? null;
}

const SRC = fileURLToPath(new URL("../src/index.ts", import.meta.url));

/**
 * Bundles a file for the browser. `esm` keeps it a plain ES module (like dist/index.js);
 * `iife` is for apps. `inpspy` resolves to src so the React entry shares the main entry's code.
 */
export async function bundle(entry: string, format: "esm" | "iife" = "iife"): Promise<string> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    bundle: true,
    write: false,
    format,
    jsx: "automatic",
    target: "es2020",
    alias: { inpspy: SRC },
    define: { "process.env.NODE_ENV": '"development"' },
    logLevel: "silent",
  });
  return result.outputFiles[0]!.text;
}

export interface Served {
  /** The page origin: http://127.0.0.1:port/ */
  url: string;
  /** The same server under another origin (http://localhost:port/), for third-party scripts. */
  otherOrigin: string;
  close(): Promise<void>;
}

export type Files = Record<string, { type: string; body: string | ((origin: string, other: string) => string) }>;

/** Serves a fixed set of files from memory on a random local port. */
export async function serve(files: Files): Promise<Served> {
  let url = "";
  let otherOrigin = "";
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const file = files[path === "/" ? "/index.html" : path];
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    const body = typeof file.body === "function" ? file.body(url, otherOrigin) : file.body;
    res.writeHead(200, { "content-type": file.type, "cache-control": "no-store" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}/`;
  otherOrigin = `http://localhost:${port}/`;
  return {
    url,
    otherOrigin,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

export const JS = "text/javascript; charset=utf-8";
export const HTML = "text/html; charset=utf-8";
