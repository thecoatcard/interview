import { parentPort, workerData } from "node:worker_threads";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { requestedProgrammingLanguage } from "../../shared/code-language";
import type { QuickJSWASMModule } from "quickjs-emscripten";
import type * as TypeScript from "typescript";
const require = createRequire(__filename);
const ts = require(workerData.typescriptPath) as typeof TypeScript;
const input = workerData.input as {
  code: string;
  language: string;
  tests?: { name: string; expression: string; expected: unknown }[];
};
input.language = requestedProgrammingLanguage(input.language) ?? input.language;
const fileName = input.language === "TypeScript" ? "snippet.ts" : "snippet.js";
const compilerOptions: TypeScript.CompilerOptions = {
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  strict: true,
  noImplicitAny: input.language === "TypeScript",
  noEmit: true,
  allowJs: true,
  checkJs: input.language === "JavaScript",
  noResolve: true,
  lib: ["lib.es2020.d.ts"],
  types: [],
};
const source = ts.createSourceFile(
  fileName,
  input.code,
  ts.ScriptTarget.ES2020,
  true,
  input.language === "TypeScript" ? ts.ScriptKind.TS : ts.ScriptKind.JS,
);
const host = ts.createCompilerHost(compilerOptions);
const originalGetSourceFile = host.getSourceFile.bind(host),
  originalReadFile = host.readFile.bind(host),
  originalFileExists = host.fileExists.bind(host);
const libraryDir = dirname(workerData.typescriptPath);
const allowedLibrary = (name: string) =>
  dirname(resolve(name)) === resolve(libraryDir) &&
  /^lib\.[a-z0-9.]+\.d\.ts$/i.test(name.replace(/^.*[\\/]/, ""));
host.getSourceFile = (name, version, onError, shouldCreate) =>
  name === fileName
    ? source
    : name === "globals.d.ts"
      ? ts.createSourceFile(
          name,
          `declare const console: { log(...args: unknown[]): void; warn(...args: unknown[]): void; error(...args: unknown[]): void; info(...args: unknown[]): void; };`,
          ts.ScriptTarget.ES2020,
          true,
        )
      : allowedLibrary(name)
        ? originalGetSourceFile(name, version, onError, shouldCreate)
        : undefined;
host.readFile = (name) =>
  allowedLibrary(name) ? originalReadFile(name) : undefined;
host.fileExists = (name) =>
  [fileName, "globals.d.ts"].includes(name) ||
  (allowedLibrary(name) && originalFileExists(name));
host.writeFile = () => {};

function formatQuickJSError(dumped: unknown): string {
  if (typeof dumped === "string") return dumped;
  if (typeof dumped === "object" && dumped !== null) {
    const err = dumped as { name?: string; message?: string; stack?: string };
    const name = typeof err.name === "string" ? err.name : "Error";
    const msg = typeof err.message === "string" ? err.message : "";
    const prefix = msg ? `${name}: ${msg}` : name;
    if (err.stack && typeof err.stack === "string") {
      const stack = err.stack.trim();
      return stack ? `${prefix}\n${stack}` : prefix;
    }
    return prefix;
  }
  return String(dumped);
}

const diagnostics = ts
  .getPreEmitDiagnostics(
    ts.createProgram([fileName, "globals.d.ts"], compilerOptions, host),
  )
  .filter((d) => !d.file || d.file.fileName === fileName)
  .slice(0, 15)
  .map((d) => ({
    code: d.code,
    message: ts.flattenDiagnosticMessageText(d.messageText, "\n").slice(0, 300),
    line:
      d.file && d.start !== undefined
        ? d.file.getLineAndCharacterOfPosition(d.start).line + 1
        : null,
  }));
const syntaxDiagnostics = diagnostics.filter(
  (d) => d.code >= 1000 && d.code < 2000,
);
if (workerData.mode === "inspect") {
  parentPort!.postMessage({
    language: input.language,
    diagnostics,
    executed: false,
    limitations:
      "Standalone ES2020 snippet with the ES2020 standard library; imports/host APIs are unavailable. Static checks do not prove correctness or complexity.",
  });
} else if (syntaxDiagnostics.length > 0 && input.language === "TypeScript") {
  parentPort!.postMessage({
    executed: false,
    error: syntaxDiagnostics.map((d) => d.message).join("\n"),
    tests: [],
    diagnostics,
  });
} else {
  const js =
    input.language === "TypeScript"
      ? ts.transpileModule(input.code, {
          compilerOptions: {
            target: ts.ScriptTarget.ES2020,
            module: ts.ModuleKind.ESNext,
          },
        }).outputText
      : input.code;
  const { getQuickJS } = require(workerData.quickjsPath) as {
    getQuickJS: () => Promise<QuickJSWASMModule>;
  };
  void (async () => {
    const module = await getQuickJS();
    const runtime = module.newRuntime();
    runtime.setMemoryLimit(16 * 1024 * 1024);
    runtime.setMaxStackSize(256 * 1024);
    const deadline = Date.now() + 750;
    runtime.setInterruptHandler(() => Date.now() > deadline);
    const context = runtime.newContext();
    try {
      const prelude = context.evalCode(
        "globalThis.__copilotLogs = []; const __copilotFormatArg = (x) => { if (typeof x === 'object' && x !== null) { try { return JSON.stringify(x); } catch (_) {} } return String(x); }; globalThis.console = { log: (...args) => { if (__copilotLogs.length < 30) { __copilotLogs.push(args.map(__copilotFormatArg).map(x => String(x).slice(0, 200)).join(' ')); } else if (__copilotLogs.length === 30) { __copilotLogs.push('[output truncated...]'); } } }; console.warn = console.log; console.error = console.log; console.info = console.log;",
      );
      if (prelude.error) prelude.error.dispose();
      else prelude.value.dispose();
      // No host functions or module loader are installed. Even constructor-based escapes remain inside QuickJS.
      const result = context.evalCode(`"use strict";\n${js}`);
      if (result.error) {
        const dumped = context.dump(result.error);
        const error = formatQuickJSError(dumped).slice(0, 1000);
        const isSyntax =
          typeof dumped === "object" &&
          dumped !== null &&
          (dumped as { name?: string }).name === "SyntaxError";
        result.error.dispose();
        parentPort!.postMessage({
          executed: !isSyntax,
          error,
          tests: [],
          diagnostics,
        });
      } else {
        result.value.dispose();
        const tests = (input.tests ?? []).map((test) => {
          const evaluated = context.evalCode(`(${test.expression})`);
          if (evaluated.error) {
            const dumped = context.dump(evaluated.error);
            const error = formatQuickJSError(dumped).slice(0, 500);
            evaluated.error.dispose();
            return { name: test.name, passed: false, error };
          }
          try {
            if (
              context.typeof(evaluated.value) === "object" &&
              !context.eq(evaluated.value, context.null)
            ) {
              const checkPromise = context.evalCode(
                `((v) => typeof v === 'object' && v !== null && (v instanceof Promise || Object.prototype.hasOwnProperty.call(v, 'then')))`,
              );
              let isAsync = false;
              if (!checkPromise.error) {
                const isPromise = context.callFunction(
                  checkPromise.value,
                  context.undefined,
                  evaluated.value,
                );
                if (!isPromise.error) {
                  isAsync = context.dump(isPromise.value) === true;
                  isPromise.value.dispose();
                } else {
                  isPromise.error.dispose();
                }
                checkPromise.value.dispose();
              } else {
                checkPromise.error.dispose();
              }
              if (isAsync) {
                return {
                  name: test.name,
                  passed: false,
                  error: "Async tests are unsupported.",
                };
              }
            }
            const actual = context.dump(evaluated.value);
            let encoded: string;
            try {
              encoded = JSON.stringify(actual) ?? "undefined";
            } catch {
              encoded = String(actual);
            }
            return {
              name: test.name,
              passed: isDeepStrictEqual(actual, test.expected),
              actual:
                encoded.slice(0, 400) + (encoded.length > 400 ? "..." : ""),
            };
          } finally {
            evaluated.value.dispose();
          }
        });
        const logs = context.evalCode(
          "Array.isArray(globalThis.__copilotLogs) ? globalThis.__copilotLogs.join('\\n').slice(0,4000) : ''",
        );
        const stdout = logs.error ? "" : context.getString(logs.value);
        if (logs.error) logs.error.dispose();
        else logs.value.dispose();
        parentPort!.postMessage({
          executed: true,
          stdout,
          tests,
          diagnostics,
          runtime:
            "QuickJS WebAssembly; synchronous JS/TS only; 16 MB heap; 750 ms CPU deadline; no host access",
        });
      }
    } finally {
      context.dispose();
      runtime.dispose();
    }
  })().catch(() => {
    parentPort!.postMessage({
      executed: false,
      error: "Isolated runtime unavailable.",
      tests: [],
      diagnostics,
    });
  });
}
