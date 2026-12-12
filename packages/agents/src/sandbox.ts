import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type SandboxRunResult = {
  ok: boolean;
  durationMs: number;
  stdout: string;
  result?: unknown;
  error?: string;
};

const PYTHON_RUNNER_WRAPPER = `
import ast
import json
import sys

ALLOWED_MODULES = {
    "math", "statistics", "random", "json", "collections",
    "itertools", "functools", "decimal", "numpy"
}

FORBIDDEN_NAMES = {
    "open", "exec", "eval", "compile", "__import__", "input",
    "breakpoint", "globals", "locals", "vars", "dir", "getattr", "setattr", "delattr"
}

FORBIDDEN_ATTRS = {
    "__subclasses__", "__bases__", "__mro__", "__globals__",
    "__builtins__", "__code__", "__closure__", "__import__"
}

def validate_ast(source: str):
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root not in ALLOWED_MODULES:
                    raise SecurityError(f"Import '{alias.name}' is blocked in analytics sandbox.")
        elif isinstance(node, ast.ImportFrom):
            mod = (node.module or "").split(".")[0]
            if mod not in ALLOWED_MODULES:
                raise SecurityError(f"Import from '{node.module}' is blocked in analytics sandbox.")
        elif isinstance(node, ast.Name):
            if node.id in FORBIDDEN_NAMES:
                raise SecurityError(f"Builtin '{node.id}' is blocked in analytics sandbox.")
        elif isinstance(node, ast.Attribute):
            if node.attr in FORBIDDEN_ATTRS:
                raise SecurityError(f"Attribute '{node.attr}' is blocked in analytics sandbox.")

class SecurityError(Exception):
    pass

def main():
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        user_code = f.read()
    with open(sys.argv[2], "r", encoding="utf-8") as f:
        data_obj = json.load(f)
    if isinstance(data_obj, str):
        try:
            data_obj = json.loads(data_obj)
        except Exception:
            pass

    validate_ast(user_code)

    import math, statistics, random, collections, itertools, functools, decimal
    safe_globals = {
        "__builtins__": {
            "abs": abs, "all": all, "any": any, "bool": bool, "dict": dict,
            "enumerate": enumerate, "filter": filter, "float": float, "int": int,
            "isinstance": isinstance, "len": len, "list": list, "map": map,
            "max": max, "min": min, "pow": pow, "print": print, "range": range,
            "round": round, "set": set, "sorted": sorted, "str": str, "sum": sum,
            "tuple": tuple, "type": type, "zip": zip, "__import__": __import__,
        },
        "DATA": data_obj,
        "RESULT": None,
        "math": math,
        "statistics": statistics,
        "random": random,
        "json": json,
    }
    exec(compile(user_code, "<halfspace-sandbox>", "exec"), safe_globals, safe_globals)
    res = safe_globals.get("RESULT")
    if res is not None:
        print("__HALFSPACE_RESULT__:" + json.dumps(res, default=str))

if __name__ == "__main__":
    main()
`;

/**
 * Executes Python analytical/simulation code inside a strict isolated sandbox:
 * - AST whitelist (`math`, `statistics`, `random`, `json`, `collections`, `itertools`, `numpy`)
 * - Blocks filesystem, network, subprocess, and dunder escapes
 * - Runs `python -I` (isolated mode) with stripped environment variables (no `.env` secrets)
 * - Enforces 10-second timeout and 512KB output limit
 */
export async function runPythonAnalyticsSandbox(options: {
  code: string;
  data?: unknown;
  timeoutMs?: number;
}): Promise<SandboxRunResult> {
  const start = Date.now();
  const timeoutMs = Math.min(15_000, Math.max(1000, options.timeoutMs ?? 10_000));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "halfspace-py-"));

  try {
    const runnerPath = path.join(tmpDir, "runner.py");
    const codePath = path.join(tmpDir, "user_code.py");
    const dataPath = path.join(tmpDir, "data.json");

    fs.writeFileSync(runnerPath, PYTHON_RUNNER_WRAPPER, "utf8");
    fs.writeFileSync(codePath, options.code, "utf8");
    fs.writeFileSync(dataPath, JSON.stringify(options.data ?? {}), "utf8");

    const execOpts = {
      cwd: tmpDir,
      timeout: timeoutMs,
      maxBuffer: 512 * 1024,
      env: {
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
        SYSTEMROOT: process.env.SYSTEMROOT || "",
        TEMP: tmpDir,
        TMP: tmpDir,
      },
    };

    const candidates = Array.from(
      new Set([process.env.PYTHON_BIN, process.platform === "win32" ? "python" : "python3", "python3", "python"].filter(Boolean) as string[]),
    );

    let stdout = "";
    let stderr = "";
    let lastErr: any;
    for (const bin of candidates) {
      try {
        const res = await execFileAsync(bin, ["-I", runnerPath, codePath, dataPath], execOpts);
        stdout = res.stdout;
        stderr = res.stderr;
        lastErr = undefined;
        break;
      } catch (err: any) {
        lastErr = err;
        if (err?.code !== "ENOENT") throw err;
      }
    }
    if (lastErr) throw lastErr;

    const lines = stdout.split(/\r?\n/);
    let parsedResult: unknown = undefined;
    const cleanStdoutLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith("__HALFSPACE_RESULT__:")) {
        try {
          parsedResult = JSON.parse(line.slice("__HALFSPACE_RESULT__:".length));
        } catch {
          // ignore
        }
      } else {
        cleanStdoutLines.push(line);
      }
    }

    const cleanStdout = cleanStdoutLines.join("\n").trim();
    if (stderr && stderr.trim() && !cleanStdout) {
      return {
        ok: false,
        durationMs: Date.now() - start,
        stdout: cleanStdout,
        error: stderr.trim(),
      };
    }

    return {
      ok: true,
      durationMs: Date.now() - start,
      stdout: cleanStdout.slice(0, 8000),
      result: parsedResult,
    };
  } catch (err: any) {
    const errMsg = String(err?.stderr || err?.message || err).trim();
    return {
      ok: false,
      durationMs: Date.now() - start,
      stdout: "",
      error: errMsg.slice(0, 2000),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
