import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement, StrictMode } from "react";
import { createServer } from "vite";
import { emptyPrivateSpace } from "../src/private-space.ts";

async function setup(t) {
  const window = new Window({ url: "https://companion.test/#/workspaces" });
  window.happyDOM.setViewport({ width: 1280, height: 900 });
  for (const key of [
    "window",
    "document",
    "location",
    "navigator",
    "HTMLElement",
    "HTMLTextAreaElement",
    "HTMLInputElement",
  ])
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: key === "window" ? window : window[key],
    });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const buyer = "30000000-0000-4000-8000-000000000001",
    supplier = "30000000-0000-4000-8000-000000000002";
  const states = new Map();
  for (const [key, scope] of [
    [buyer, "buyer"],
    [supplier, "supplier"],
  ]) {
    const state = emptyPrivateSpace();
    state.page = "chat";
    state.chatInput = `${scope.toUpperCase()}-PRIVATE-UNSENT`;
    state.chat = [
      {
        id: "saved-message",
        role: "assistant",
        text: `${scope.toUpperCase()}-PRIVATE-CONVERSATION`,
      },
    ];
    states.set(key, {
      record_id: key,
      revision: 1,
      status: "active",
      expires_at: "2027-01-18T00:00:00Z",
      record: { state, revision: 1, expires_at: "2027-01-18T00:00:00Z" },
    });
  }
  const calls = [],
    controls = {
      holdLoad: null,
      holdSave: null,
      failLoad: false,
      denySave: false,
      conflict: false,
      user: true,
    };
  let diskWrites = 0;
  t.mock.method(window.localStorage, "setItem", () => {
    diskWrites++;
  });
  t.mock.method(window.sessionStorage, "setItem", () => {
    diskWrites++;
  });
  t.mock.method(globalThis, "fetch", async (path, options = {}) => {
    const method = options.method ?? "GET",
      workspace = options.headers?.["X-Workspace"];
    calls.push({ path, method, workspace, options });
    if (path === "/api/session")
      return Response.json({
        user: controls.user
          ? { id: "verified-user", name: "Private Tester" }
          : null,
        memberships: controls.user
          ? [
              {
                key: buyer,
                workspace_id: "acme",
                org_id: "acme",
                scope: "buyer",
                name: "Acme",
              },
              {
                key: supplier,
                workspace_id: "acme",
                org_id: "acme",
                scope: "supplier",
                name: "Acme",
              },
            ]
          : [],
        google_enabled: true,
        demo_enabled: false,
        advisor_enabled: true,
        private_persistence: { status: "available" },
      });
    if (path === "/api/agents")
      return Response.json({
        agents: [
          {
            id: "negotiation-advisor",
            name: "Negotiation Advisor",
            connected: true,
          },
        ],
      });
    if (path === "/api/requisitions")
      return Response.json({ requisitions: [] });
    if (path === "/api/procurement")
      return Response.json({ products: [], relationships: [], events: [] });
    if (path === "/api/auth/logout") {
      controls.user = false;
      return new Response(null, { status: 204 });
    }
    if (path === "/api/private-persistence/current") {
      if (controls.holdLoad) {
        const pending = controls.holdLoad;
        controls.holdLoad = null;
        await pending.promise;
      }
      if (controls.failLoad)
        return Response.json({ message: "Unavailable" }, { status: 503 });
      return Response.json(structuredClone(states.get(workspace)));
    }
    if (String(path).startsWith("/api/private-persistence/current/")) {
      const value = states.get(workspace);
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.cache, "no-store");
      if (controls.denySave)
        return Response.json({ message: "Access removed" }, { status: 404 });
      if (controls.conflict) {
        controls.conflict = false;
        value.revision++;
        value.record.revision = value.revision;
        value.record.state.chatInput = "OTHER-TAB-PRIVATE-VALUE";
        return Response.json({ error: "revision_conflict" }, { status: 409 });
      }
      if (options.headers["If-Match"] !== `"${value.revision}"`)
        return Response.json({ error: "revision_conflict" }, { status: 409 });
      if (method === "POST") {
        const fresh = {
          record_id: crypto.randomUUID(),
          revision: 0,
          status: "active",
          expires_at: null,
          record: null,
        };
        states.set(workspace, fresh);
        return Response.json(fresh);
      }
      assert.equal(method, "PUT");
      const payload = JSON.parse(options.body);
      assert.deepEqual(Object.keys(payload), ["state"]);
      const perform = () => {
        value.revision++;
        value.expires_at = "2027-01-18T00:00:00Z";
        value.record = {
          state: payload.state,
          revision: value.revision,
          expires_at: value.expires_at,
        };
        return Response.json({
          revision: value.revision,
          expires_at: value.expires_at,
        });
      };
      if (controls.holdSave) {
        const pending = controls.holdSave;
        controls.holdSave = null;
        await pending.promise;
      }
      return perform();
    }
    assert.fail(`Unexpected request ${method} ${path}`);
  });
  const { createRoot } = await import("react-dom/client");
  const vite = await createServer({
    server: { middlewareMode: true, ws: false },
    appType: "custom",
  });
  const { default: Entry } = await vite.ssrLoadModule("/src/Entry.tsx");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    await vite.close();
    await window.happyDOM.close();
  });
  const mount = async (key, strict = false) => {
    window.history.replaceState(null, "", "#/workspaces");
    await act(async () =>
      root.render(
        strict
          ? createElement(StrictMode, null, createElement(Entry, { key }))
          : createElement(Entry, { key }),
      ),
    );
  };
  const button = (label, container = host) =>
    [...container.querySelectorAll("button")].find(
      (b) =>
        b.getAttribute("aria-label") === label ||
        b.textContent.trim() === label,
    );
  const click = async (element) =>
    act(async () => {
      assert.ok(element, "Expected control to exist");
      element.click();
    });
  const enter = () =>
    click(
      [...host.querySelectorAll(".owned-space")].find(
        (el) => el.querySelector("strong").textContent === "Buyer",
      ),
    );
  const input = async (element, value) =>
    act(async () => {
      assert.ok(element);
      const prototype =
        element.tagName === "INPUT"
          ? window.HTMLInputElement.prototype
          : window.HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(
        element,
        value,
      );
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const nav = (label) =>
    [...host.querySelectorAll('nav[aria-label="Main navigation"] button')].find(
      (el) => el.querySelector("span").textContent === label,
    );
  return {
    window,
    host,
    mount,
    button,
    click,
    enter,
    input,
    nav,
    states,
    calls,
    controls,
    buyer,
    supplier,
    diskWrites: () => diskWrites,
  };
}

test("connected UI hydrates before opening, flushes before switching roles, and restores conversations and sourcing drafts after remount", async (t) => {
  const f = await setup(t);
  const pending = Promise.withResolvers();
  f.controls.holdLoad = pending;
  await f.mount("first");
  await f.enter();
  assert.match(f.host.textContent, /Opening your private work/);
  assert.equal(f.host.querySelector(".app"), null);
  assert.equal(f.calls.filter((c) => c.method === "PUT").length, 0);
  await act(async () => pending.resolve());
  assert.equal(
    f.host.querySelector("#workspace-message").value,
    "BUYER-PRIVATE-UNSENT",
  );
  assert.match(f.host.textContent, /BUYER-PRIVATE-CONVERSATION/);
  await f.input(
    f.host.querySelector("#workspace-message"),
    "BUYER-EDITED-PRIVATE",
  );
  const saved = Promise.withResolvers();
  f.controls.holdSave = saved;
  await f.click(
    f.button("Supplier", f.host.querySelector(".private-space-switch")),
  );
  assert.match(f.host.textContent, /Saving before leaving/);
  assert.equal(
    f.calls.filter(
      (c) =>
        c.path === "/api/private-persistence/current" &&
        c.workspace === f.supplier,
    ).length,
    0,
  );
  await act(async () => saved.resolve());
  assert.equal(
    f.host.querySelector("#workspace-message").value,
    "SUPPLIER-PRIVATE-UNSENT",
  );
  assert.doesNotMatch(f.host.textContent, /BUYER-PRIVATE-CONVERSATION/);
  await f.click(
    f.button("Buyer", f.host.querySelector(".private-space-switch")),
  );
  assert.equal(
    f.host.querySelector("#workspace-message").value,
    "BUYER-EDITED-PRIVATE",
  );
  await f.click(f.nav("Home"));
  await f.click(f.button("New sourcing event"));
  const title = f.host.querySelector(".module-editor input");
  assert.ok(title);
  await f.input(title, "PRIVATE-EVENT-DRAFT");
  await f.click(
    f.button("Supplier", f.host.querySelector(".private-space-switch")),
  );
  assert.equal(
    f.states.get(f.buyer).record.state.procurement.fields.title,
    "PRIVATE-EVENT-DRAFT",
  );
  await f.mount("reload-without-browser-cache");
  await f.enter();
  assert.equal(
    f.host.querySelector(".module-editor input").value,
    "PRIVATE-EVENT-DRAFT",
  );
  assert.match(
    f.host.textContent,
    /Saved privately|Unsaved private changes|Saving privately/,
  );
  await f.click(f.button("Clear private work"));
  await f.click(f.button("Clear and start new"));
  assert.equal(f.states.get(f.buyer).record, null);
  assert.doesNotMatch(
    f.host.textContent,
    /BUYER-PRIVATE-CONVERSATION|PRIVATE-EVENT-DRAFT/,
  );
  await f.click(f.button("Your account"));
  await f.click(f.button("Sign out"));
  assert.doesNotMatch(
    f.host.textContent,
    /BUYER-EDITED-PRIVATE|SUPPLIER-PRIVATE-CONVERSATION/,
  );
  assert.equal(f.controls.user, false);
  assert.equal(f.diskWrites(), 0);
});

test("failed hydration cannot overwrite saved work; conflict choices are explicit and revoked work disappears", async (t) => {
  const f = await setup(t);
  f.controls.failLoad = true;
  await f.mount("unavailable");
  await f.enter();
  assert.match(f.host.textContent, /could not open/);
  assert.equal(f.host.querySelector(".app"), null);
  assert.equal(f.calls.filter((c) => c.method === "PUT").length, 0);
  f.controls.failLoad = false;
  await f.click(f.button("Retry private storage"));
  assert.equal(
    f.host.querySelector("#workspace-message").value,
    "BUYER-PRIVATE-UNSENT",
  );
  await f.input(
    f.host.querySelector("#workspace-message"),
    "MY-PRIVATE-CHANGE",
  );
  f.controls.conflict = true;
  await f.click(f.button("Retry save"));
  assert.ok(f.host.querySelector(".private-conflicts"));
  assert.match(f.host.textContent, /OTHER-TAB-PRIVATE-VALUE/);
  assert.equal(f.button("Save chosen values").disabled, true);
  await f.click(f.host.querySelector('.private-conflicts input[type="radio"]'));
  await f.click(f.button("Save chosen values"));
  assert.equal(
    f.states.get(f.buyer).record.state.chatInput,
    "MY-PRIVATE-CHANGE",
  );
  assert.equal(f.host.querySelector(".private-conflicts"), null);
  f.controls.denySave = true;
  await f.input(
    f.host.querySelector("#workspace-message"),
    "PRIVATE-TO-REMOVE",
  );
  await f.click(f.button("Retry save"));
  assert.match(f.host.textContent, /Workspace access changed/);
  assert.doesNotMatch(
    f.host.textContent,
    /BUYER-PRIVATE-CONVERSATION|PRIVATE-TO-REMOVE/,
  );
  assert.equal(f.diskWrites(), 0);
});

test("React StrictMode remounts do not dispose the active private context or write before hydration", async (t) => {
  const f = await setup(t);
  await f.mount("strict-entry", true);
  await f.enter();
  assert.equal(
    f.host.querySelector("#workspace-message").value,
    "BUYER-PRIVATE-UNSENT",
  );
  await f.input(
    f.host.querySelector("#workspace-message"),
    "STRICTMODE-PRIVATE-DRAFT",
  );
  await f.click(
    f.button("Supplier", f.host.querySelector(".private-space-switch")),
  );
  assert.equal(
    f.states.get(f.buyer).record.state.chatInput,
    "STRICTMODE-PRIVATE-DRAFT",
  );
  assert.equal(
    f.host.querySelector("#workspace-message").value,
    "SUPPLIER-PRIVATE-UNSENT",
  );
  assert.equal(f.diskWrites(), 0);
});
