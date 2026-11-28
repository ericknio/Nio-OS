/**
 * @file scripts/testes/_loader.mts
 * @description Hook de resolução ESM nativo (`node:module` `registerHooks`) para permitir que
 * os testes em Node.js importem módulos TypeScript do projeto usando alias `@/`,
 * caminhos relativos sem extensão e shims de `next/server` e `next/headers`.
 */

import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const globalScope = globalThis as typeof globalThis & {
  __NIO_TEST_LOADER_REGISTERED__?: boolean;
};

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const NEXT_HEADERS_SHIM_URL = pathToFileURL(
  path.join(ROOT_DIR, "scripts", "testes", "_next-headers-shim.mts"),
).href;

const EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"];

/**
 * Resolve um caminho de arquivo no sistema tentando extensões TypeScript/JavaScript e arquivos `index`.
 *
 * @param basePath - Caminho absoluto candidato no repositório.
 * @returns URL `file://` do arquivo encontrado ou `null` caso não exista.
 */
function resolveFileCandidate(basePath: string): string | null {
  if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) {
    return pathToFileURL(basePath).href;
  }
  for (const ext of EXTENSIONS) {
    const withExt = `${basePath}${ext}`;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return pathToFileURL(withExt).href;
    }
  }
  if (fs.existsSync(basePath) && fs.statSync(basePath).isDirectory()) {
    for (const ext of EXTENSIONS) {
      const indexFile = path.join(basePath, `index${ext}`);
      if (fs.existsSync(indexFile) && fs.statSync(indexFile).isFile()) {
        return pathToFileURL(indexFile).href;
      }
    }
  }
  return null;
}

if (!globalScope.__NIO_TEST_LOADER_REGISTERED__) {
  globalScope.__NIO_TEST_LOADER_REGISTERED__ = true;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "next/headers") {
        return { url: NEXT_HEADERS_SHIM_URL, shortCircuit: true };
      }
      if (specifier === "next/server") {
        return nextResolve("next/server.js", context);
      }
      if (specifier.startsWith("@/")) {
        const target = path.join(ROOT_DIR, specifier.slice(2));
        const resolved = resolveFileCandidate(target);
        if (resolved) {
          return { url: resolved, shortCircuit: true };
        }
      }
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL?.startsWith("file:") &&
        !context.parentURL.includes("/node_modules/") &&
        !context.parentURL.includes("\\node_modules\\")
      ) {
        const parentDir = path.dirname(fileURLToPath(context.parentURL));
        const target = path.resolve(parentDir, specifier);
        const resolved = resolveFileCandidate(target);
        if (resolved) {
          return { url: resolved, shortCircuit: true };
        }
      }
      return nextResolve(specifier, context);
    },
  });
}
