import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import nextConfig from "../../next.config";
import { BUSINESS_PATH } from "./site";

type RedirectRule = {
  source: string;
  destination: string;
  statusCode?: number;
  permanent?: boolean;
  has?: unknown;
  missing?: unknown;
};

const ROOT_PATH = "/";
const REDIRECT_STATUS = 307;

const scenarios = [
  { name: "direct access", headers: { accept: "text/html" } },
  {
    name: "prefetch",
    headers: {
      accept: "*/*",
      rsc: "1",
      "next-router-prefetch": "1",
      "next-url": ROOT_PATH,
    },
  },
  {
    name: "reload",
    headers: {
      accept: "text/html",
      "cache-control": "max-age=0",
      pragma: "no-cache",
    },
  },
];

function findWebRoot(start = process.cwd()): string {
  let current = start;
  while (true) {
    if (existsSync(join(current, "next.config.ts"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error("Could not locate apps/web from the current working directory");
    }
    current = parent;
  }
}

async function getRootRedirect(): Promise<RedirectRule> {
  const redirectsFn = nextConfig.redirects;
  if (typeof redirectsFn !== "function") {
    throw new Error("next.config.ts must define redirects()");
  }
  const redirects = ((await redirectsFn()) ?? []) as RedirectRule[];
  const rule = redirects.find((redirect) => redirect.source === ROOT_PATH);
  assert.ok(rule, "next.config.ts must define a redirect for /");
  return rule;
}

function rootRedirectStatus(rule: RedirectRule, headers: Record<string, string>) {
  if (rule.source !== ROOT_PATH || rule.has !== undefined || rule.missing !== undefined) {
    return { status: 200, location: null };
  }
  return {
    status: rule.statusCode ?? (rule.permanent ? 308 : REDIRECT_STATUS),
    location: rule.destination,
    headers,
  };
}

test("/ redirects to /empresas with status 307", async () => {
  const rule = await getRootRedirect();
  assert.equal(rule.destination, BUSINESS_PATH);
  assert.equal(rule.destination, "/empresas");
  assert.equal(rule.statusCode, REDIRECT_STATUS);
  assert.equal(rule.permanent, undefined);
  assert.equal(rule.has, undefined);
  assert.equal(rule.missing, undefined);
});

test("root route does not render a page that calls redirect()", () => {
  const rootPage = join(findWebRoot(), "src", "app", "page.tsx");
  assert.equal(existsSync(rootPage), false);
});

for (const scenario of scenarios) {
  test(`/ returns 307 to /empresas on ${scenario.name}`, async () => {
    const rule = await getRootRedirect();
    const response = rootRedirectStatus(rule, scenario.headers);
    assert.equal(response.status, REDIRECT_STATUS);
    assert.equal(response.location, "/empresas");
  });
}

const baseUrl = process.env.ROOT_REDIRECT_BASE_URL;
if (baseUrl) {
  test("running server returns 307 to /empresas for direct, prefetch, and reload", async () => {
    for (const scenario of scenarios) {
      const response = await fetch(new URL(ROOT_PATH, baseUrl), {
        redirect: "manual",
        headers: scenario.headers,
      });
      assert.equal(response.status, REDIRECT_STATUS, scenario.name);
      const location = response.headers.get("location");
      assert.ok(location, `${scenario.name} missing Location header`);
      assert.equal(new URL(location, baseUrl).pathname, BUSINESS_PATH, scenario.name);
    }
  });
}
