# clash2sfa

[English](README.md) | [简体中文](README.zh-CN.md)

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18.18-brightgreen.svg)](package.json)
[![Nix Flake](https://img.shields.io/badge/Nix-Flake-5277C3?logo=nixos&logoColor=white)](flake.nix)

轻量、可自托管的 Clash/Mihomo YAML → **sing-box 1.14+**（SFA）订阅转换服务，可选注入 **Tailscale 与 MagicDNS**，内置零 CDN 的 **二维码 Web UI**。

## 特性

- 支持转换 `hysteria2`、`vless`（含 REALITY、WS、gRPC、HTTP）、`anytls`、`trojan`、`shadowsocks`、`vmess`。
- 支持 `select`、`url-test`、`fallback`、`include-all` + `filter`/`exclude-filter`，并自动将节点汇总进 `main` 分组。
- 支持规则转换（`DOMAIN`、`DOMAIN-SUFFIX`、`DOMAIN-KEYWORD`、`IP-CIDR`、`IP-CIDR6`、`GEOIP`、`GEOSITE`、`AND`/`OR`/`NOT`、`MATCH`、`REJECT`、`DIRECT`）及相邻同类规则合并。
- 默认注入 Tailscale 节点（`ts-ep`）与 MagicDNS（`ts-dns`），可通过请求参数 `ts=0` 随时关闭。
- 内置 LRU TTL 缓存与上游故障 `STALE` 兜底，保留订阅元信息（流量用量、到期时间、更新间隔与名称）。
- 内置暗色/浅色双语（中文/英文）Web UI，链接编码与 SVG 二维码（`uqr`）均在浏览器本地完成，支持 `sing-box://` 一键导入码。

## 快速开始

### 1. Node.js

需要 Node.js >= 18.18。

```bash
npm ci --omit=dev
npm start
# 浏览器打开 http://127.0.0.1:18765/
```

运行测试：

```bash
npm test
```

### 2. Nix Flake

直接运行：

```bash
nix run github:Cricarvbnm/clash2sfa
```

或在你的 Flake 中通过 Overlay 引入：

```nix
inputs.clash2sfa.url = "github:Cricarvbnm/clash2sfa";
# overlays = [ inputs.clash2sfa.overlays.default ];
# 随后使用 pkgs.clash2sfa
```

### 3. Docker / Docker Compose

建议将端口仅绑定到宿主机回环地址：

```bash
docker build -t clash2sfa .
docker run --rm -p 127.0.0.1:18765:18765 clash2sfa
```

`compose.yml` 示例：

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

## API 接口

| 方法与路径 | 说明 |
| --- | --- |
| `GET /` | 内置 Web UI |
| `GET /profile?url=<编码后URL>` | 获取转换后的 sing-box JSON 配置 |
| `GET /healthz` | 健康检查，返回 `200 OK` 及 `ok` |
| `GET /assets/*` | 静态前端资源（`style.css`、`app.js`、`uqr.mjs`） |

`/profile` 查询参数：

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `url` | *（必填）* | URL 编码后的原始订阅地址（仅限 `http://` / `https://`） |
| `ts` | `1` | 设为 `0` 或 `false` 时不注入 Tailscale 与 MagicDNS |
| `refresh` | `0` | 设为 `1` 或 `true` 时强制跳过缓存 |

响应头 `x-cache` 指示缓存状态：`MISS`、`HIT` 或 `STALE`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址（`Dockerfile` 内默认 `0.0.0.0`） |
| `PORT` | `18765` | 监听端口 |
| `TAILSCALE_AUTH_KEY` | `""` | 可选的 Tailscale auth key，在 `ts=1` 时写入 `ts-ep` |
| `TAILSCALE_DOMAIN` | `ts.net` | 需要路由到 `ts-ep` / `ts-dns` 的 MagicDNS 后缀 |
| `CACHE_TTL_SEC` | `300` | 内存缓存过期时间（秒） |
| `FETCH_TIMEOUT_MS` | `15000` | 拉取上游订阅的超时时间（毫秒） |
| `MAX_CACHE_ENTRIES` | `64` | LRU 缓存最大条目数 |

## 反向代理

前端全部使用相对路径（`./assets/...`、`./profile`），因此只需在反向代理层剥离路径前缀并确保目录末尾带 `/`，即可部署在任意子路径下。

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

`proxy_pass` 末尾的 `/` 会自动剥离 `/tools/clash2sfa/` 前缀后再转发给后端。

## 安全说明

- **仅限内网自托管（SSRF 警示）**：服务会请求 `?url=` 参数传入的任意 `http://` 或 `https://` 地址，默认仅监听 `127.0.0.1`，适合本机或 Tailscale 内网使用。请勿在无鉴权、无出站限制的情况下直接暴露至公网。
- **隐私保护**：日志绝不记录上游订阅 URL 的路径、查询参数、`TAILSCALE_AUTH_KEY` 或响应体，仅输出上游域名、状态码、缓存状态与耗时。

## 许可证

[GNU AGPL-3.0](LICENSE)
