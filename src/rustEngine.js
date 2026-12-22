"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

/**
 * Locate the compiled Rust csv_engine binary.
 * @returns {string}
 */
function getBinaryPath() {
  const exeName = process.platform === "win32" ? "csv_engine.exe" : "csv_engine";
  const binPath = path.join(__dirname, "..", "bin", exeName);
  if (fs.existsSync(binPath)) {
    return binPath;
  }
  const releasePath = path.join(
    __dirname,
    "..",
    "rust",
    "csv_engine",
    "target",
    "release",
    exeName
  );
  if (fs.existsSync(releasePath)) {
    return releasePath;
  }
  throw new Error(
    `Rust CSV engine binary not found at ${binPath}. Run: cargo build --release --manifest-path rust/csv_engine/Cargo.toml`
  );
}

/**
 * Execute a JSON command against the Rust csv_engine binary.
 * Supports AbortSignal so superseded requests cancel immediately.
 * @param {object} payload
 * @param {{ signal?: AbortSignal, binaryPath?: string }} [options]
 * @returns {Promise<any>}
 */
function runEngine(payload, options = {}) {
  const binaryPath = options.binaryPath || getBinaryPath();
  const signal = options.signal;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("Request aborted"), { aborted: true }));
      return;
    }

    const child = spawn(binaryPath, [], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;

    const cleanup = () => {
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      child.kill();
      cleanup();
      reject(Object.assign(new Error("Request aborted"), { aborted: true }));
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      const stdout = Buffer.concat(stdoutChunks).toString("utf8").trim();
      const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();

      if (!stdout) {
        reject(
          new Error(
            stderr || `csv_engine exited with code ${code} and produced no output.`
          )
        );
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(stdout);
      } catch (err) {
        reject(new Error(`Invalid JSON from csv_engine: ${err.message}`));
        return;
      }

      if (code !== 0 || parsed.ok === false) {
        reject(new Error(parsed.error || stderr || `csv_engine error (code ${code})`));
        return;
      }

      resolve(parsed);
    });

    child.stdin.on("error", () => {
      // Ignore EPIPE when child exits early or is killed
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

/**
 * Helper to create a cancellable per-channel runner so fast user typing
 * or rapid filter/chart changes cancel stale Rust processes.
 */
function createSessionRunner() {
  /** @type {Map<string, AbortController>} */
  const controllers = new Map();

  return {
    run(channel, payload) {
      const prev = controllers.get(channel);
      if (prev) {
        prev.abort();
      }
      const ctrl = new AbortController();
      controllers.set(channel, ctrl);

      return runEngine(payload, { signal: ctrl.signal }).finally(() => {
        if (controllers.get(channel) === ctrl) {
          controllers.delete(channel);
        }
      });
    },
    cancelAll() {
      for (const ctrl of controllers.values()) {
        ctrl.abort();
      }
      controllers.clear();
    },
  };
}

module.exports = {
  getBinaryPath,
  runEngine,
  createSessionRunner,
};
