# ADR 0028: Cross-Platform `python3` / `python` Binary Resolution in Analytics Sandbox

- **Status**: Accepted
- **Date**: 2026-12-12

## Context

In production (`halfspace-app` Debian/Ubuntu Docker container), `python3` (`/usr/bin/python3` with `numpy 1.24.2`) is installed, while `python` is absent. As a result, `runPythonAnalyticsSandbox` in `packages/agents/src/sandbox.ts` failed with `spawn python ENOENT` during Hardani's league standings simulation (`chat-lpf8x3fn`).

## Decision

Try `PYTHON_BIN` (if set), platform default (`python` on Windows, `python3` on POSIX), and fallback across `["python3", "python"]` on `ENOENT` inside `runPythonAnalyticsSandbox`.
