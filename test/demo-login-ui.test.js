import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createServer } from "vite";
import { DEMO_SESSION_KEY, saveDemoSession } from "../src/demo-session.ts";

test("demo sign-in follows the live session policy and supports staging previews", async (t) => {
  const window = new Window({ url: "https://companion.example.test/#/login" });
  for (const key of [
    "window",
    "document",
    "location",
    "localStorage",
    "navigator",
    "HTMLElement",
    "Event",
  ])
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: key === "window" ? window : window[key],
    });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  t.after(() => window.happyDOM.close());

  async function loadEntry(sampleMode) {
    const vite = await createServer({
      server: { middlewareMode: true, ws: false },
      appType: "custom",
      define: {
        "import.meta.env.VITE_SAMPLE_MODE": JSON.stringify(sampleMode),
      },
    });
    t.after(() => vite.close());
    return (await vite.ssrLoadModule("/src/Entry.tsx")).default;
  }
  const ConnectedEntry = await loadEntry("false");
  const PreviewEntry = await loadEntry("true");

  let sessionResponse;
  t.mock.method(globalThis, "fetch", async (path) => {
    assert.equal(path, "/api/session");
    return sessionResponse();
  });
  const session = (demoEnabled) =>
    Response.json({
      user: null,
      memberships: [],
      google_enabled: true,
      demo_enabled: demoEnabled,
      advisor_enabled: false,
      billing_enabled: false,
    });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const mount = (Entry, route, key) => {
    window.history.replaceState(null, "", `#${route}`);
    return act(async () => root.render(createElement(Entry, { key })));
  };
  const demoButton = () =>
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "Continue with a demo profile",
    );

  try {
    sessionResponse = () => session(false);
    saveDemoSession(window.sessionStorage, {
      version: 1,
      startedAt: Date.now(),
      memberKey: "acme-buyer",
    });
    await mount(ConnectedEntry, "/app/home", "production");
    assert.equal(demoButton(), undefined);
    assert.equal(host.querySelector(".login-divider"), null);
    assert.equal(window.sessionStorage.getItem(DEMO_SESSION_KEY), null);
    assert.equal(host.querySelector(".google-button").disabled, false);

    await mount(PreviewEntry, "/login", "production-with-preview-build");
    assert.equal(demoButton(), undefined);
    assert.equal(host.querySelector(".demo-button-label"), null);
    assert.equal(host.querySelector(".google-button").disabled, false);

    sessionResponse = () => session(true);
    await mount(ConnectedEntry, "/login", "staging");
    assert.ok(demoButton());
    await act(async () => {
      demoButton().click();
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    assert.ok(window.sessionStorage.getItem(DEMO_SESSION_KEY));
    await mount(ConnectedEntry, "/workspaces", "staging-resume");
    assert.match(host.textContent, /Acme Electronics/);

    window.sessionStorage.removeItem(DEMO_SESSION_KEY);
    sessionResponse = () => new Response(null, { status: 404 });
    await mount(PreviewEntry, "/login", "standalone-staging");
    assert.equal(host.querySelector(".demo-button-label").textContent, "Demo");
    assert.equal(host.querySelector(".google-button").disabled, false);
  } finally {
    await act(async () => root.unmount());
  }
});
