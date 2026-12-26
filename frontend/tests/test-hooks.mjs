import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const srcRoot = path.join(frontendRoot, "src");

function resolveCandidateFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mts`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
    path.join(basePath, "index.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const mocks = globalThis.__TEST_MOCKS__;
    if (mocks && specifier in mocks) {
      return {
        shortCircuit: true,
        url: `mock://${encodeURIComponent(specifier)}`,
      };
    }

    if (specifier.startsWith("@/")) {
      const target = path.join(srcRoot, specifier.slice(2));
      const resolved = resolveCandidateFile(target);
      if (resolved) {
        return {
          shortCircuit: true,
          url: pathToFileURL(resolved).href,
        };
      }
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const resolved = resolveCandidateFile(path.resolve(parentDir, specifier));
      if (resolved) {
        return {
          shortCircuit: true,
          url: pathToFileURL(resolved).href,
        };
      }
    }

    return nextResolve(specifier, context);
  },

  load(url, context, nextLoad) {
    if (url.startsWith("mock://")) {
      const specifier = decodeURIComponent(url.slice("mock://".length));
      const mockExports = globalThis.__TEST_MOCKS__?.[specifier] ?? {};
      const names = Object.keys(mockExports).filter((k) => k !== "default");
      const lines = [
        `const key = ${JSON.stringify(specifier)};`,
        ...names.map((name) => {
          if (typeof mockExports[name] === "function") {
            return `export function ${name}(...args) { return globalThis.__TEST_MOCKS__[key][${JSON.stringify(name)}](...args); }`;
          }
          return `export const ${name} = globalThis.__TEST_MOCKS__[key][${JSON.stringify(name)}];`;
        }),
      ];
      if ("default" in mockExports) {
        if (typeof mockExports.default === "function") {
          lines.push(
            "export default function MockDefault(...args) { return globalThis.__TEST_MOCKS__[key].default(...args); }"
          );
        } else {
          lines.push("export default globalThis.__TEST_MOCKS__[key].default;");
        }
      }
      return {
        shortCircuit: true,
        format: "module",
        source: lines.join("\n"),
      };
    }

    if (url.startsWith("file://")) {
      const cleanUrl = new URL(url);
      cleanUrl.search = "";
      cleanUrl.hash = "";
      if (cleanUrl.pathname.endsWith(".ts") || cleanUrl.pathname.endsWith(".tsx")) {
        const filePath = fileURLToPath(cleanUrl);
        const sourceText = fs.readFileSync(filePath, "utf8");
        const transpiled = ts.transpileModule(sourceText, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
            esModuleInterop: true,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
          },
        });
        return {
          shortCircuit: true,
          format: "module",
          source: transpiled.outputText,
        };
      }
    }

    return nextLoad(url, context);
  },
});
