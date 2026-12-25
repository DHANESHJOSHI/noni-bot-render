/**
 * runtime-logs.js
 * Lightweight in-memory ring buffer capturing console logs + Render build metadata
 * for the Noni Common Control Panel (/panel).
 */

import util from "util";

const MAX_LOGS = 250;
const runtimeLogBuffer = [];
const serverStartedAt = Date.now();
let initialized = false;

function redactSecrets(line) {
  return String(line)
    .replace(/(Bearer\s+)[A-Za-z0-9._\-|]+/gi, "$1[REDACTED]")
    .replace(/("(?:access_token|refresh_token|client_secret|token|password)"\s*:\s*")[^"]+"/gi, '$1[REDACTED]"');
}

function pushEntry(level, args) {
  const ts = new Date().toISOString().slice(11, 23);
  const text = redactSecrets(util.format(...args));
  runtimeLogBuffer.push({ ts, level, text });
  if (runtimeLogBuffer.length > MAX_LOGS) {
    runtimeLogBuffer.shift();
  }
}

export function initRuntimeLogCapture() {
  if (initialized) return;
  initialized = true;

  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  console.log = (...args) => {
    pushEntry("INFO", args);
    origLog(...args);
  };
  console.warn = (...args) => {
    pushEntry("WARN", args);
    origWarn(...args);
  };
  console.error = (...args) => {
    pushEntry("ERROR", args);
    origError(...args);
  };
}

export function getRuntimeLogs(limit = 150) {
  const n = Math.max(1, Math.min(MAX_LOGS, Number(limit) || 150));
  return runtimeLogBuffer.slice(-n);
}

export function getServerBuildInfo() {
  return {
    startedAt: serverStartedAt,
    startedAtIso: new Date(serverStartedAt).toISOString(),
    uptimeSec: Math.round((Date.now() - serverStartedAt) / 1000),
    nodeVersion: process.version,
    renderCommit: process.env.RENDER_GIT_COMMIT || null,
    renderServiceId: process.env.RENDER_SERVICE_ID || null,
    renderInstanceId: process.env.RENDER_INSTANCE_ID || null,
    renderApiConfigured: Boolean(process.env.RENDER_API_KEY && process.env.RENDER_SERVICE_ID),
  };
}
