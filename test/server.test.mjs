import assert from "node:assert/strict";
import { once } from "node:events";
import { afterEach, describe, it } from "node:test";
import { createServer } from "../src/server.mjs";

const SAMPLE_YAML = `
proxies:
  - name: demo-node
    type: ss
    server: node.example.com
    port: 8388
    cipher: aes-256-gcm
    password: demo-password
proxy-groups:
  - name: main
    type: select
    proxies: [demo-node]
rules:
  - MATCH,main
`;

const serversToClose = [];

async function startTestServer(options = {}) {
  const logs = [];
  const server = createServer({
    logger: (entry) => logs.push(entry),
    ...options,
  });
  serversToClose.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  return { baseUrl: `http://127.0.0.1:${port}`, logs };
}

afterEach(async () => {
  while (serversToClose.length > 0) {
    const s = serversToClose.pop();
    await new Promise((resolve) => s.close(resolve));
  }
});

describe("HTTP server", () => {
  it("serves healthz, Web UI without X-Frame-Options, and local assets", async () => {
    const { baseUrl } = await startTestServer();

    const health = await fetch(`${baseUrl}/healthz`);
    assert.equal(health.status, 200);
    assert.equal(await health.text(), "ok\n");

    const ui = await fetch(`${baseUrl}/`);
    assert.equal(ui.status, 200);
    assert.match(ui.headers.get("content-type"), /text\/html/);
    assert.equal(ui.headers.get("x-frame-options"), null);
    assert.equal(ui.headers.get("referrer-policy"), "no-referrer");
    const html = await ui.text();
    assert.match(html, /c2s-url/);

    // GET /?url= still serves the Web UI rather than converting.
    const uiWithQuery = await fetch(`${baseUrl}/?url=https://sub.example.com/a.yaml`);
    assert.equal(uiWithQuery.status, 200);
    assert.match(uiWithQuery.headers.get("content-type"), /text\/html/);

    for (const [assetPath, mime] of [
      ["/assets/style.css", /text\/css/],
      ["/assets/app.js", /javascript/],
      ["/assets/uqr.mjs", /javascript/],
    ]) {
      const resp = await fetch(`${baseUrl}${assetPath}`);
      assert.equal(resp.status, 200);
      assert.match(resp.headers.get("content-type"), mime);
      assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
    }
  });

  it("serves converted profiles on /profile with cache MISS, HIT, refresh, and STALE fallback", async () => {
    let calls = 0;
    let shouldFail = false;
    const mockFetch = async () => {
      calls += 1;
      if (shouldFail) return new Response("boom", { status: 503 });
      return new Response(SAMPLE_YAML, {
        status: 200,
        headers: {
          "subscription-userinfo": "upload=1; download=2; total=10",
          "profile-update-interval": "24",
          "profile-title": "DemoSub",
        },
      });
    };

    const { baseUrl, logs } = await startTestServer({
      fetchImpl: mockFetch,
      tsAuthKey: "tskey-super-secret",
    });

    const upstream = "https://sub.example.com/api/secret-path?token=super-secret-token";
    const encoded = encodeURIComponent(upstream);

    // 1. MISS
    const r1 = await fetch(`${baseUrl}/profile?url=${encoded}`);
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get("x-cache"), "MISS");
    assert.equal(r1.headers.get("subscription-userinfo"), "upload=1; download=2; total=10");
    assert.equal(r1.headers.get("profile-title"), "DemoSub");
    const j1 = await r1.json();
    assert.equal(j1.endpoints[0].auth_key, "tskey-super-secret");
    assert.equal(calls, 1);

    // 2. HIT
    const r2 = await fetch(`${baseUrl}/profile?url=${encoded}`);
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get("x-cache"), "HIT");
    assert.equal(calls, 1);

    // 3. refresh=1 forces refetch
    const r3 = await fetch(`${baseUrl}/profile?url=${encoded}&refresh=1`);
    assert.equal(r3.status, 200);
    assert.equal(r3.headers.get("x-cache"), "MISS");
    assert.equal(calls, 2);

    // 4. STALE fallback when upstream fails
    shouldFail = true;
    const r4 = await fetch(`${baseUrl}/profile?url=${encoded}&refresh=1`);
    assert.equal(r4.status, 200);
    assert.equal(r4.headers.get("x-cache"), "STALE");
    assert.equal(calls, 3);

    // 5. ts=0 disables Tailscale injection and misses cache
    shouldFail = false;
    const r5 = await fetch(`${baseUrl}/profile?url=${encoded}&ts=0`);
    assert.equal(r5.status, 200);
    assert.equal(r5.headers.get("x-cache"), "MISS");
    const j5 = await r5.json();
    assert.equal(j5.endpoints, undefined);

    // Privacy check: logs must never contain upstream path, query token, or auth key.
    const serialized = JSON.stringify(logs);
    assert.equal(serialized.includes("secret-path"), false);
    assert.equal(serialized.includes("super-secret-token"), false);
    assert.equal(serialized.includes("tskey-super-secret"), false);
    assert.equal(serialized.includes("sub.example.com"), true);
  });

  it("returns proper 400, 404, and 502 responses", async () => {
    const { baseUrl } = await startTestServer({
      fetchImpl: async () => new Response("err", { status: 500 }),
    });

    assert.equal((await fetch(`${baseUrl}/profile`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/profile?url=not-a-url`)).status, 400);
    assert.equal(
      (await fetch(`${baseUrl}/profile?url=${encodeURIComponent("file:///etc/passwd")}`))
        .status,
      400,
    );
    assert.equal((await fetch(`${baseUrl}/convert?url=https://a.example.com`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/unknown`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/profile`, { method: "POST" })).status, 404);
    assert.equal(
      (await fetch(`${baseUrl}/profile?url=${encodeURIComponent("https://down.example.com/sub")}`))
        .status,
      502,
    );
  });
});
