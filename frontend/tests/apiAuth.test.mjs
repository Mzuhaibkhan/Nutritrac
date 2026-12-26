import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  delete globalThis.__TEST_MOCKS__;
});

describe("apiFetch Bearer token attachment and 401 retry", () => {
  it("attaches Clerk token and retries once with skipCache on 401", async () => {
    const tokenCalls = [];
    const fetchCalls = [];

    globalThis.window = {};
    globalThis.__TEST_MOCKS__ = {
      "@clerk/nextjs": {
        getToken: async (opts) => {
          tokenCalls.push(Boolean(opts?.skipCache));
          return opts?.skipCache ? "fresh-jwt-token" : "stale-jwt-token";
        },
      },
    };

    globalThis.fetch = async (url, init) => {
      fetchCalls.push({ url, headers: init.headers });
      if (fetchCalls.length === 1) {
        return new Response(JSON.stringify({ error: "Expired" }), { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const { apiFetch } = await import(`../src/lib/api.ts?case=retry-${Date.now()}`);
    const response = await apiFetch("/api/profile");

    assert.equal(response.status, 200);
    assert.deepEqual(tokenCalls, [false, true]);
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[0].headers.Authorization, "Bearer stale-jwt-token");
    assert.equal(fetchCalls[1].headers.Authorization, "Bearer fresh-jwt-token");
  });

  it("does not retry when skipCache returns the same token or caller provided Authorization", async () => {
    let customFetchCount = 0;
    globalThis.window = {};
    globalThis.__TEST_MOCKS__ = {
      "@clerk/nextjs": {
        getToken: async () => "same-token",
      },
    };

    globalThis.fetch = async (_url, init) => {
      customFetchCount += 1;
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer custom-token");
      return new Response(null, { status: 401 });
    };

    const { apiFetch } = await import(`../src/lib/api.ts?case=custom-${Date.now()}`);
    const customRes = await apiFetch("/api/profile", {
      headers: { Authorization: "Bearer custom-token" },
    });
    assert.equal(customRes.status, 401);
    assert.equal(customFetchCount, 1);

    let sameTokenFetchCount = 0;
    globalThis.fetch = async () => {
      sameTokenFetchCount += 1;
      return new Response(null, { status: 401 });
    };
    const sameRes = await apiFetch("/api/profile");
    assert.equal(sameRes.status, 401);
    assert.equal(sameTokenFetchCount, 1);
  });
});
