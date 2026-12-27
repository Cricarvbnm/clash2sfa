import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  convertClashYaml,
  convertConfig,
  convertProxy,
  parseRuleCondition,
} from "../src/convert.mjs";

describe("convertProxy", () => {
  it("converts hysteria2 with obfs and TLS options", () => {
    const out = convertProxy({
      name: "hy2-node",
      type: "hysteria2",
      server: "example.com",
      port: 443,
      password: "secret",
      sni: "sni.example.com",
      "skip-cert-verify": true,
      alpn: ["h3"],
      obfs: "salamander",
      "obfs-password": "obfs-secret",
    });
    assert.deepEqual(out, {
      type: "hysteria2",
      tag: "hy2-node",
      server: "example.com",
      server_port: 443,
      password: "secret",
      tls: {
        enabled: true,
        server_name: "sni.example.com",
        insecure: true,
        alpn: ["h3"],
      },
      obfs: {
        type: "salamander",
        password: "obfs-secret",
      },
    });
  });

  it("converts vless with reality and ws/grpc/http transports", () => {
    const reality = convertProxy({
      name: "vless-reality",
      type: "vless",
      server: "v.example.com",
      port: 443,
      uuid: "11111111-1111-1111-1111-111111111111",
      flow: "xtls-rprx-vision",
      "packet-encoding": "xudp",
      servername: "www.example.com",
      "client-fingerprint": "chrome",
      "reality-opts": {
        "public-key": "pub-key",
        "short-id": "abcd",
      },
    });
    assert.equal(reality.type, "vless");
    assert.equal(reality.flow, "xtls-rprx-vision");
    assert.equal(reality.packet_encoding, "xudp");
    assert.deepEqual(reality.tls.utls, { enabled: true, fingerprint: "chrome" });
    assert.deepEqual(reality.tls.reality, {
      enabled: true,
      public_key: "pub-key",
      short_id: "abcd",
    });

    const ws = convertProxy({
      name: "vless-ws",
      type: "vless",
      server: "ws.example.com",
      port: 443,
      uuid: "22222222-2222-2222-2222-222222222222",
      tls: true,
      network: "ws",
      "ws-opts": { path: "/ws", headers: { Host: "ws.example.com" } },
    });
    assert.deepEqual(ws.transport, {
      type: "ws",
      path: "/ws",
      headers: { Host: "ws.example.com" },
    });

    const grpc = convertProxy({
      name: "vless-grpc",
      type: "vless",
      server: "g.example.com",
      port: 443,
      uuid: "33333333-3333-3333-3333-333333333333",
      tls: true,
      network: "grpc",
      "grpc-opts": { "grpc-service-name": "tun" },
    });
    assert.deepEqual(grpc.transport, { type: "grpc", service_name: "tun" });

    const h2 = convertProxy({
      name: "vless-http",
      type: "vless",
      server: "h.example.com",
      port: 443,
      uuid: "44444444-4444-4444-4444-444444444444",
      tls: true,
      network: "http",
      "http-opts": { path: ["/h2"], host: "h.example.com" },
    });
    assert.deepEqual(h2.transport, {
      type: "http",
      path: "/h2",
      host: ["h.example.com"],
    });
  });

  it("converts anytls, trojan, ss, and vmess", () => {
    const anytls = convertProxy({
      name: "anytls-1",
      type: "anytls",
      server: "a.example.com",
      port: 8443,
      password: "pw",
    });
    assert.equal(anytls.type, "anytls");
    assert.equal(anytls.tls.enabled, true);

    const trojan = convertProxy({
      name: "trojan-1",
      type: "trojan",
      server: "t.example.com",
      port: 443,
      password: "pw",
      network: "ws",
      "ws-opts": { path: "/tr" },
    });
    assert.equal(trojan.type, "trojan");
    assert.equal(trojan.transport.type, "ws");

    const ss = convertProxy({
      name: "ss-1",
      type: "ss",
      server: "s.example.com",
      port: 8388,
      cipher: "aes-256-gcm",
      password: "pw",
    });
    assert.equal(ss.type, "shadowsocks");
    assert.equal(ss.method, "aes-256-gcm");

    const vmess = convertProxy({
      name: "vmess-1",
      type: "vmess",
      server: "m.example.com",
      port: 443,
      uuid: "55555555-5555-5555-5555-555555555555",
      alterId: 0,
      cipher: "auto",
      tls: true,
    });
    assert.equal(vmess.type, "vmess");
    assert.equal(vmess.security, "auto");
    assert.equal(vmess.tls.enabled, true);
  });

  it("skips invalid and unsupported proxies", () => {
    assert.equal(convertProxy(null), null);
    assert.equal(convertProxy({ name: "no-server", type: "ss", port: 443 }), null);
    assert.equal(
      convertProxy({ name: "bad-port", type: "ss", server: "x", port: "abc" }),
      null,
    );
    assert.equal(
      convertProxy({ name: "unknown", type: "wireguard", server: "x", port: 51820 }),
      null,
    );
  });
});

describe("parseRuleCondition", () => {
  it("parses logical AND/OR/NOT conditions and registers remote rule sets", () => {
    const ruleSets = new Map();
    const andRule = parseRuleCondition(
      "AND,((DOMAIN-SUFFIX,example.com),(GEOSITE,cn))",
      ruleSets,
    );
    assert.deepEqual(andRule, {
      type: "logical",
      mode: "and",
      rules: [{ domain_suffix: ["example.com"] }, { rule_set: ["geosite-cn"] }],
    });

    const orRule = parseRuleCondition(
      "OR,((DOMAIN,a.example.com),(GEOIP,US))",
      ruleSets,
    );
    assert.equal(orRule.mode, "or");
    assert.deepEqual(orRule.rules[1], { rule_set: ["geoip-us"] });

    const notRule = parseRuleCondition("NOT,((DOMAIN-KEYWORD,ads))", ruleSets);
    assert.deepEqual(notRule, { domain_keyword: ["ads"], invert: true });

    assert.equal(ruleSets.has("geosite-cn"), true);
    assert.equal(ruleSets.has("geoip-us"), true);
  });
});

describe("convertConfig & convertClashYaml", () => {
  it("handles groups, include-all filters, main auto-inclusion, rule batching, and Tailscale", () => {
    const yaml = `
proxies:
  - { name: "HK-1", type: ss, server: hk.example.com, port: 8388, cipher: aes-128-gcm, password: pw }
  - { name: "US-1", type: ss, server: us.example.com, port: 8388, cipher: aes-128-gcm, password: pw }
  - { name: "Info-Expire", type: ss, server: info.example.com, port: 8388, cipher: aes-128-gcm, password: pw }
proxy-groups:
  - name: main
    type: select
    proxies: [auto, REJECT]
  - name: auto
    type: url-test
    include-all: true
    filter: "^(HK|US)-"
    exclude-filter: "Expire"
    url: https://cp.cloudflare.com/generate_204
    interval: 300
    tolerance: 100
rules:
  - DOMAIN,direct.example.com,DIRECT
  - DOMAIN,direct2.example.com,DIRECT
  - DOMAIN-SUFFIX,cn.example.com,DIRECT
  - DOMAIN-KEYWORD,blocked,REJECT
  - IP-CIDR,1.1.1.0/24,main
  - IP-CIDR6,2001:db8::/32,main
  - GEOIP,private,DIRECT
  - GEOSITE,cn,DIRECT
  - GEOIP,CN,DIRECT
  - AND,((DOMAIN-SUFFIX,api.example.com),(IP-CIDR,10.0.0.0/8)),DIRECT
  - MATCH,main
`;
    const cfg = convertClashYaml(yaml, {
      tsEnabled: true,
      tsDomain: "custom.ts.net",
      tsAuthKey: "tskey-auth-test",
    });

    const mainGroup = cfg.outbounds.find((o) => o.tag === "main");
    assert.deepEqual(mainGroup.outbounds, [
      "auto",
      "HK-1",
      "US-1",
      "Info-Expire",
      "DIRECT",
    ]);

    const autoGroup = cfg.outbounds.find((o) => o.tag === "auto");
    assert.equal(autoGroup.type, "urltest");
    assert.deepEqual(autoGroup.outbounds, ["HK-1", "US-1"]);
    assert.equal(autoGroup.interval, "300s");
    assert.equal(autoGroup.idle_timeout, "1800s");
    assert.equal(autoGroup.tolerance, 100);

    // Adjacent DOMAIN rules targeting DIRECT should batch together.
    const batchedDomain = cfg.route.rules.find((r) => Array.isArray(r.domain));
    assert.deepEqual(batchedDomain, {
      domain: ["direct.example.com", "direct2.example.com"],
      outbound: "DIRECT",
    });

    // Adjacent IP-CIDR and IP-CIDR6 targeting main share the ip_cidr batch key.
    const batchedCidr = cfg.route.rules.find(
      (r) => Array.isArray(r.ip_cidr) && r.outbound === "main",
    );
    assert.deepEqual(batchedCidr, {
      ip_cidr: ["1.1.1.0/24", "2001:db8::/32"],
      outbound: "main",
    });

    const rejectRule = cfg.route.rules.find((r) => Array.isArray(r.domain_keyword));
    assert.deepEqual(rejectRule, { domain_keyword: ["blocked"], action: "reject" });

    assert.equal(
      cfg.route.rules.some((r) => r.ip_is_private === true && r.outbound === "DIRECT"),
      true,
    );

    // Tailscale endpoint, route rules, and DNS rules.
    assert.deepEqual(cfg.endpoints, [
      { type: "tailscale", tag: "ts-ep", auth_key: "tskey-auth-test" },
    ]);
    assert.equal(
      cfg.route.rules.some(
        (r) => Array.isArray(r.domain_suffix) && r.domain_suffix.includes("custom.ts.net"),
      ),
      true,
    );
    assert.equal(cfg.dns.servers[0].type, "tailscale");
    assert.equal(cfg.dns.final, "proxy-dns");
    assert.equal(
      cfg.dns.rules.some((r) => r.rule_set?.includes("geosite-cn")),
      true,
    );
    assert.equal(
      cfg.dns.rules.some((r) => r.domain?.includes("direct.example.com")),
      true,
    );
  });

  it("supports geosite-gfw DNS branch and tsEnabled=false", () => {
    const cfg = convertConfig(
      {
        proxies: [
          {
            name: "n1",
            type: "ss",
            server: "s.example.com",
            port: 8388,
            cipher: "aes-256-gcm",
            password: "pw",
          },
        ],
        "proxy-groups": [{ name: "proxy", type: "fallback", proxies: ["n1"] }],
        rules: ["GEOSITE,gfw,proxy", "MATCH,DIRECT"],
      },
      { tsEnabled: false },
    );
    assert.equal(cfg.endpoints, undefined);
    assert.equal(cfg.dns.servers.some((s) => s.type === "tailscale"), false);
    assert.equal(cfg.dns.final, "direct-dns");
    assert.deepEqual(cfg.dns.rules, [
      { rule_set: ["geosite-gfw"], server: "proxy-dns" },
    ]);
    assert.equal(cfg.route.final, "DIRECT");
  });

  it("always pairs urltest/fallback interval with idle_timeout using a 1800s floor and handles invalid intervals", () => {
    const cfg = convertConfig(
      {
        proxies: [
          {
            name: "n1",
            type: "ss",
            server: "s.example.com",
            port: 8388,
            cipher: "aes-256-gcm",
            password: "pw",
          },
        ],
        "proxy-groups": [
          { name: "short-30", type: "url-test", proxies: ["n1"], interval: 30 },
          { name: "auto-86400", type: "url-test", proxies: ["n1"], interval: 86400 },
          { name: "fb-7200", type: "fallback", proxies: ["n1"], interval: 7200 },
          { name: "eq-1800", type: "url-test", proxies: ["n1"], interval: 1800 },
          { name: "gt-1801", type: "url-test", proxies: ["n1"], interval: 1801 },
          { name: "str-3600", type: "url-test", proxies: ["n1"], interval: "3600" },
          { name: "def-180", type: "url-test", proxies: ["n1"], interval: 180 },
          { name: "frac-05", type: "url-test", proxies: ["n1"], interval: 0.5 },
          { name: "zero", type: "url-test", proxies: ["n1"], interval: 0 },
          { name: "neg", type: "url-test", proxies: ["n1"], interval: -10 },
          { name: "inf", type: "url-test", proxies: ["n1"], interval: Number.POSITIVE_INFINITY },
        ],
      },
      { tsEnabled: false },
    );

    const byTag = (tag) => cfg.outbounds.find((o) => o.tag === tag);

    assert.equal(byTag("short-30").interval, "30s");
    assert.equal(byTag("short-30").idle_timeout, "1800s");

    assert.equal(byTag("auto-86400").interval, "86400s");
    assert.equal(byTag("auto-86400").idle_timeout, "86400s");

    assert.equal(byTag("fb-7200").interval, "7200s");
    assert.equal(byTag("fb-7200").idle_timeout, "7200s");

    assert.equal(byTag("eq-1800").interval, "1800s");
    assert.equal(byTag("eq-1800").idle_timeout, "1800s");

    assert.equal(byTag("gt-1801").interval, "1801s");
    assert.equal(byTag("gt-1801").idle_timeout, "1801s");

    assert.equal(byTag("str-3600").interval, "3600s");
    assert.equal(byTag("str-3600").idle_timeout, "3600s");

    for (const tag of ["def-180", "frac-05", "zero", "neg", "inf"]) {
      assert.equal(byTag(tag).interval, undefined, tag);
      assert.equal(byTag(tag).idle_timeout, undefined, tag);
    }
  });

  it("throws on non-mapping YAML", () => {
    assert.throws(() => convertClashYaml("- item1\n- item2\n"), /mapping object/);
    assert.throws(() => convertClashYaml("null"), /mapping object/);
  });
});
