# clash2sfa

[English](README.md) | [简体中文](README.zh-CN.md)

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18.18-brightgreen.svg)](package.json)
[![Nix Flake](https://img.shields.io/badge/Nix-Flake-5277C3?logo=nixos&logoColor=white)](flake.nix)

A minimal, self-hosted HTTP service that converts Clash/Mihomo YAML subscriptions into **sing-box 1.14+** JSON (tailored for SFA) with optional **Tailscale & MagicDNS** injection and a built-in zero-CDN **QR code Web UI**.

## Features

- Converts `hysteria2`, `vless` (including REALITY, WS, gRPC, HTTP), `anytls`, `trojan`, `shadowsocks`, and `vmess` proxies.
- Supports `select`, `url-test`, `fallback`, `include-all` with `filter`/`exclude-filter`, and automatic inclusion of nodes into `main`.
- Translates rules (`DOMAIN`, `DOMAIN-SUFFIX`, `DOMAIN-KEYWORD`, `IP-CIDR`, `IP-CIDR6`, `GEOIP`, `GEOSITE`, `AND`/`OR`/`NOT`, `MATCH`, `REJECT`, `DIRECT`) with adjacent rule batching.
- Optional Tailscale endpoint (`ts-ep`) and MagicDNS (`ts-dns`) injection (`ts=1` by default, toggleable per request with `ts=0`).
- Built-in LRU TTL cache with `STALE` fallback when upstream fetch fails, preserving subscription metadata (traffic usage, expiry, update interval, and profile title).
- Built-in dark/light bilingual (`en`/`zh`) Web UI with client-side URL encoding, `sing-box://` import scheme, and local SVG QR generation (`uqr`, zero CDN).

## Quick Start

### 1. Node.js

Requires Node.js >= 18.18.

```bash
npm ci --omit=dev
npm start
# Open http://127.0.0.1:18765/
```

Run tests:

```bash
npm test
```

### 2. Nix Flake

Run directly:

```bash
nix run github:Cricarvbnm/clash2sfa
```

Or consume via overlay in your flake:

```nix
inputs.clash2sfa.url = "github:Cricarvbnm/clash2sfa";
# overlays = [ inputs.clash2sfa.overlays.default ];
# then use pkgs.clash2sfa
```

### 3. Docker / Docker Compose

Bind the container port to localhost so it stays private:

```bash
docker build -t clash2sfa .
docker run --rm -p 127.0.0.1:18765:18765 clash2sfa
```

`compose.yml` example:

```yaml
services:
  clash2sfa:
    build: .
    restart: unless-stopped
    ports:
      - "127.0.0.1:18765:18765"
    environment:
      # TAILSCALE_AUTH_KEY: tskey-auth-...
      CACHE_TTL_SEC: "300"
```

### 4. systemd

```ini
[Unit]
Description=Clash to sing-box (SFA) subscription converter
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/bin/env node /opt/clash2sfa/src/server.mjs
Environment=HOST=127.0.0.1
Environment=PORT=18765
# EnvironmentFile=/etc/clash2sfa.env
DynamicUser=true
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

## API

| Method & Path | Description |
| --- | --- |
| `GET /` | Built-in Web UI |
| `GET /profile?url=<encoded_url>` | Fetch and return the converted sing-box JSON profile |
| `GET /healthz` | Returns `200 OK` with `ok` |
| `GET /assets/*` | Static UI assets (`style.css`, `app.js`, `uqr.mjs`) |

Query parameters for `/profile`:

| Parameter | Default | Description |
| --- | --- | --- |
| `url` | *(required)* | URL-encoded Clash subscription (`http://` or `https://` only) |
| `ts` | `1` | Set to `0` or `false` to disable Tailscale & MagicDNS injection |
| `refresh` | `0` | Set to `1` or `true` to bypass the TTL cache |

Response header `x-cache` indicates `MISS`, `HIT`, or `STALE`.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Listen address (`Dockerfile` defaults to `0.0.0.0` inside the container) |
| `PORT` | `18765` | Listen port |
| `TAILSCALE_AUTH_KEY` | `""` | Optional Tailscale auth key injected into `ts-ep` when `ts=1` |
| `TAILSCALE_DOMAIN` | `ts.net` | Tailscale MagicDNS suffix routed to `ts-ep` / `ts-dns` |
| `CACHE_TTL_SEC` | `300` | In-memory cache TTL in seconds |
| `FETCH_TIMEOUT_MS` | `15000` | Upstream fetch timeout in milliseconds |
| `MAX_CACHE_ENTRIES` | `64` | Maximum number of cached subscription entries (LRU) |

## Reverse Proxy

The Web UI uses relative paths (`./assets/...`, `./profile`), so it works under any subpath as long as the reverse proxy strips the prefix and redirects the bare path to include a trailing slash.

### Caddy

```caddyfile
redir /tools/clash2sfa /tools/clash2sfa/ permanent
handle_path /tools/clash2sfa/* {
    reverse_proxy 127.0.0.1:18765
}
```

### Nginx

```nginx
location /tools/clash2sfa/ {
    proxy_pass http://127.0.0.1:18765/;
    proxy_set_header Host $host;
}
```

The trailing `/` on `proxy_pass` strips the `/tools/clash2sfa/` prefix before forwarding.

## Security

- **Private use only (SSRF warning)**: This service fetches any `http://` or `https://` URL passed via `?url=`. It is designed to listen on `127.0.0.1` or inside a private network (e.g., Tailscale). Do not expose it directly to the public internet without authentication and egress controls.
- **Privacy**: Upstream URL paths, query strings, `TAILSCALE_AUTH_KEY`, and response bodies are never logged. Only the upstream hostname, HTTP status, cache state, and latency are printed.

## License

[GNU AGPL-3.0](LICENSE)
