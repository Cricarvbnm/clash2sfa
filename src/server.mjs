#!/usr/bin/env node
// Zero-framework Clash -> sing-box (1.14+) HTTP converter with built-in QR Web UI.
// Privacy: never logs upstream URL path/query, auth_key, or response bodies.

import { readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { convertClashYaml } from "./convert.mjs";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.join(__dirname, "web");

const PASSTHROUGH_HEADERS = [
  "subscription-userinfo",
  "profile-update-interval",
  "profile-title",
];

const PLACEHOLDER_AUTH_KEY = "REPLACE_WITH_YOUR_TAILSCALE_AUTH_KEY";

function resolveUqrModulePath() {
  // uqr only exports ".", which resolves to dist/index.cjs in CJS resolution.
  const cjsEntry = require.resolve("uqr");
  return path.join(path.dirname(cjsEntry), "index.mjs");
}

function loadStaticAssets() {
  const uqrPath = resolveUqrModulePath();
  return {
    indexHtml: readFileSync(path.join(WEB_DIR, "index.html")),
    styleCss: readFileSync(path.join(WEB_DIR, "style.css")),
    appJs: readFileSync(path.join(WEB_DIR, "app.js")),
    uqrMjs: readFileSync(uqrPath),
  };
}

function sanitizeAuthKey(raw) {
  const trimmed = String(raw || "").trim();
  return trimmed && trimmed !== PLACEHOLDER_AUTH_KEY ? trimmed : "";
}

function sendBuffer(res, statusCode, body, contentType, extraHeaders = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  res.writeHead(statusCode, {
    "content-type": contentType,
    "content-length": String(buf.length),
    ...extraHeaders,
  });
  res.end(buf);
}

function sendJson(res, statusCode, body, extraHeaders = {}) {
  const buf = Buffer.isBuffer(body)
    ? body
    : Buffer.from(JSON.stringify(body, null, 2) + "\n", "utf8");
  sendBuffer(res, statusCode, buf, "application/json; charset=utf-8", extraHeaders);
}

function defaultLogger(entry) {
  const ts = new Date().toISOString();
  if (entry.level === "error") {
    console.error(`[${ts}] ERROR host=${entry.host} ${entry.message}`);
    return;
  }
  console.log(
    `[${ts}] GET ${entry.pathname} host=${entry.host} ts=${entry.tsEnabled ? 1 : 0} status=${entry.status} cache=${entry.cacheState} ${entry.ms}ms`,
  );
}

export function createServer(options = {}) {
  const cacheTtlMs =
    options.cacheTtlMs !== undefined ? options.cacheTtlMs : 300 * 1000;
  const fetchTimeoutMs =
    options.fetchTimeoutMs !== undefined ? options.fetchTimeoutMs : 15000;
  const maxCacheEntries =
    options.maxCacheEntries !== undefined ? options.maxCacheEntries : 64;
  const tsAuthKey = sanitizeAuthKey(options.tsAuthKey);
  const tsDomain = (options.tsDomain || "ts.net").trim() || "ts.net";
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || defaultLogger;

  const assets = loadStaticAssets();

  // Map<cacheKey, { body: Buffer, headers: Record<string, string>, expiresAt: number }>
  const cache = new Map();

  function setCache(key, entry) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, entry);
    while (cache.size > maxCacheEntries) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }

  return http.createServer(async (req, res) => {
    const startedAt = Date.now();
    const method = req.method || "GET";
    const reqUrl = new URL(req.url || "/", "http://localhost");
    const { pathname, searchParams } = reqUrl;

    if (method !== "GET") {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    if (pathname === "/healthz") {
      sendBuffer(res, 200, "ok\n", "text/plain; charset=utf-8");
      return;
    }

    if (pathname === "/assets/style.css") {
      sendBuffer(res, 200, assets.styleCss, "text/css; charset=utf-8", {
        "cache-control": "public, max-age=300",
        "x-content-type-options": "nosniff",
      });
      return;
    }

    if (pathname === "/assets/app.js") {
      sendBuffer(
        res,
        200,
        assets.appJs,
        "text/javascript; charset=utf-8",
        {
          "cache-control": "public, max-age=300",
          "x-content-type-options": "nosniff",
        },
      );
      return;
    }

    if (pathname === "/assets/uqr.mjs") {
      sendBuffer(
        res,
        200,
        assets.uqrMjs,
        "text/javascript; charset=utf-8",
        {
          "cache-control": "public, max-age=300",
          "x-content-type-options": "nosniff",
        },
      );
      return;
    }

    if (pathname === "/") {
      // Intentionally omit X-Frame-Options so the UI can be embedded in homelab dashboards.
      sendBuffer(res, 200, assets.indexHtml, "text/html; charset=utf-8", {
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      });
      return;
    }

    if (pathname !== "/profile") {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    const rawUpstream = searchParams.get("url");
    if (!rawUpstream) {
      sendJson(res, 400, { error: "missing required query parameter: url" });
      return;
    }

    let upstreamUrl;
    try {
      upstreamUrl = new URL(rawUpstream);
    } catch {
      sendJson(res, 400, { error: "invalid url" });
      return;
    }

    if (upstreamUrl.protocol !== "http:" && upstreamUrl.protocol !== "https:") {
      sendJson(res, 400, { error: "url must use http or https" });
      return;
    }

    const tsParam = (searchParams.get("ts") || "1").toLowerCase();
    const tsEnabled = tsParam !== "0" && tsParam !== "false";

    const refreshParam = (searchParams.get("refresh") || "0").toLowerCase();
    const forceRefresh = refreshParam === "1" || refreshParam === "true";

    const cacheKey = `${upstreamUrl.toString()}|ts=${tsEnabled ? 1 : 0}`;
    const cached = cache.get(cacheKey);
    const now = Date.now();

    if (!forceRefresh && cached && cached.expiresAt > now) {
      sendJson(res, 200, cached.body, {
        ...cached.headers,
        "x-cache": "HIT",
      });
      logger({
        level: "info",
        pathname,
        host: upstreamUrl.host,
        tsEnabled,
        status: 200,
        cacheState: "HIT",
        ms: Date.now() - startedAt,
      });
      return;
    }

    try {
      const upstreamResp = await fetchImpl(upstreamUrl, {
        headers: { "user-agent": "clash-verge/v2.0" },
        signal: AbortSignal.timeout(fetchTimeoutMs),
      });
      if (!upstreamResp.ok) {
        throw new Error(`upstream HTTP ${upstreamResp.status}`);
      }

      const yamlText = await upstreamResp.text();
      const config = convertClashYaml(yamlText, {
        tsEnabled,
        tsDomain,
        tsAuthKey: tsEnabled ? tsAuthKey : "",
      });

      const headers = {};
      for (const name of PASSTHROUGH_HEADERS) {
        const value = upstreamResp.headers.get(name);
        if (value) headers[name] = value;
      }

      const body = Buffer.from(JSON.stringify(config, null, 2) + "\n", "utf8");
      setCache(cacheKey, {
        body,
        headers,
        expiresAt: Date.now() + cacheTtlMs,
      });

      sendJson(res, 200, body, {
        ...headers,
        "x-cache": "MISS",
      });
      logger({
        level: "info",
        pathname,
        host: upstreamUrl.host,
        tsEnabled,
        status: 200,
        cacheState: "MISS",
        ms: Date.now() - startedAt,
      });
    } catch (err) {
      if (cached) {
        sendJson(res, 200, cached.body, {
          ...cached.headers,
          "x-cache": "STALE",
        });
        logger({
          level: "info",
          pathname,
          host: upstreamUrl.host,
          tsEnabled,
          status: 200,
          cacheState: "STALE",
          ms: Date.now() - startedAt,
        });
        return;
      }

      const msg = err instanceof Error ? err.message : "upstream_error";
      logger({
        level: "error",
        host: upstreamUrl.host,
        message: msg,
      });
      sendJson(res, 502, { error: "upstream_failed", detail: msg });
      logger({
        level: "info",
        pathname,
        host: upstreamUrl.host,
        tsEnabled,
        status: 502,
        cacheState: "MISS",
        ms: Date.now() - startedAt,
      });
    }
  });
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(__filename);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number.parseInt(process.env.PORT || "18765", 10);
  const cacheTtlSec = Number.parseInt(process.env.CACHE_TTL_SEC || "300", 10);
  const fetchTimeoutMs = Number.parseInt(process.env.FETCH_TIMEOUT_MS || "15000", 10);
  const maxCacheEntries = Number.parseInt(process.env.MAX_CACHE_ENTRIES || "64", 10);
  const tsAuthKey = sanitizeAuthKey(process.env.TAILSCALE_AUTH_KEY);
  const tsDomain = (process.env.TAILSCALE_DOMAIN || "ts.net").trim() || "ts.net";

  const server = createServer({
    cacheTtlMs: (Number.isFinite(cacheTtlSec) && cacheTtlSec > 0 ? cacheTtlSec : 300) * 1000,
    fetchTimeoutMs:
      Number.isFinite(fetchTimeoutMs) && fetchTimeoutMs > 0 ? fetchTimeoutMs : 15000,
    maxCacheEntries:
      Number.isFinite(maxCacheEntries) && maxCacheEntries > 0 ? maxCacheEntries : 64,
    tsAuthKey,
    tsDomain,
  });

  server.listen(port, host, () => {
    console.log(
      `clash2sfa listening on http://${host}:${port}/ (auth_key=${tsAuthKey ? "configured" : "none"}, cache_ttl=${(Number.isFinite(cacheTtlSec) && cacheTtlSec > 0 ? cacheTtlSec : 300)}s)`,
    );
  });

  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000).unref();
    });
  }
}
