import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createElement, StrictMode, act } from "react";
import { createServer } from "vite";

const window = new Window({
  url: "https://companion.example.com/#/app/settings",
});
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLSelectElement",
  "Element",
  "Node",
  "Event",
  "MouseEvent",
  "MutationObserver",
])
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === "window" ? window : window[key],
  });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");
const pending = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const oauth = (scope) => ({
  id: `${scope}-oauth`,
  kind: "oauth",
  scope,
  environment: "production",
  version: 1,
  state: "verified",
  is_primary: false,
  client_id: `${scope}-client`,
  has_secret: true,
  api_origin: "https://api.example.com",
  token_url: "https://api.example.com/oauth2/token",
  checked_at: null,
  error_code: null,
  server_info: null,
  tools: [],
});
const connector = (scope) => ({
  id: `${scope}-mcp`,
  kind: "mcp",
  scope,
  environment: "production",
  version: 1,
  state: "verified",
  is_primary: true,
  name: `${scope} connector`,
  oauth_id: `${scope}-oauth`,
  has_secret: false,
  mcp_endpoint: "https://api.example.com/mcp",
  checked_at: null,
  error_code: null,
  server_info: null,
  tools: [],
});
function fixture(units = [oauth("buyer"), connector("buyer")]) {
  let state = {
    organization: { id: "org-a", name: "Example", code: "EXAMPLE" },
    environment: "production",
    active_environment: "production",
    available: true,
    registration_available: true,
    allowed_origins: ["https://api.example.com"],
    units: structuredClone(units),
  };
  let readGate,
    failRead = false,
    failSave = false;
  const calls = [];
  const actions = {
    async read(org, environment) {
      calls.push(["read", org, environment]);
      if (failRead) {
        failRead = false;
        throw Error("List unavailable");
      }
      if (readGate) {
        const gate = readGate;
        readGate = null;
        await gate.promise;
      }
      return structuredClone(state);
    },
    async saveOAuth(org, scope, input) {
      calls.push(["saveOAuth", org, scope, input]);
      if (failSave) {
        failSave = false;
        throw Error("Client was rejected");
      }
      const old = state.units.find(
        (u) => u.kind === "oauth" && u.scope === scope,
      );
      const unit = {
        ...oauth(scope),
        state: "configured",
        id: old?.id ?? `${scope}-oauth`,
        version: (old?.version ?? 0) + 1,
        client_id: input.client_id,
        client_name: input.client_name,
      };
      state.units = [...state.units.filter((u) => u.id !== unit.id), unit];
      return structuredClone(unit);
    },
    async registerOAuth(org, scope, input) {
      calls.push(["registerOAuth", org, scope, input]);
      const unit = {
        ...oauth(scope),
        state: "configured",
        client_name: input.client_name,
      };
      state.units = [...state.units.filter((u) => u.id !== unit.id), unit];
      return structuredClone(unit);
    },
    async saveConnector(org, input) {
      calls.push(["saveConnector", org, input]);
      const old = state.units.find((u) => u.id === input.id);
      const unit = {
        ...connector(input.scope),
        state: "configured",
        is_primary: false,
        version: (old?.version ?? 0) + 1,
        name: input.name,
        mcp_endpoint: input.mcp_endpoint,
      };
      state.units = [...state.units.filter((u) => u.id !== unit.id), unit];
      return structuredClone(unit);
    },
    async deleteUnit(org, id, input) {
      calls.push(["deleteUnit", org, id, input]);
      state.units = state.units.filter((u) => u.id !== id && u.oauth_id !== id);
      return { deleted: true };
    },
  };
  return {
    actions,
    calls,
    deferRead: () => (readGate = pending()),
    rejectRead: () => {
      failRead = true;
    },
    rejectSave: () => {
      failSave = true;
    },
  };
}
const section = (host, type) =>
  host.querySelector(`[aria-labelledby="${type}-configurations-title"]`);
const form = (host, label) => host.querySelector(`form[aria-label="${label}"]`);
function button(host, label) {
  const result = [...host.querySelectorAll("button")].find(
    (b) =>
      b.getAttribute("aria-label") === label || b.textContent.trim() === label,
  );
  assert.ok(result, `Button exists: ${label}`);
  return result;
}
function field(host, text) {
  const label = [...host.querySelectorAll("label")].find(
    (l) => l.firstChild.textContent.trim() === text,
  );
  assert.ok(label, `Field exists: ${text}`);
  return label.querySelector("input,select");
}
async function click(element) {
  assert.equal(element.disabled, false);
  await act(async () =>
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );
}
async function fill(input, value) {
  await act(async () => {
    if (input.tagName === "SELECT") {
      input.value = value;
      input.dispatchEvent(new window.Event("change", { bubbles: true }));
    } else {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
  });
}
async function submit(element) {
  await act(async () =>
    element.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
}

test("Settings updates its SPA lists and forms without navigation or list remounts", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
  });
  const { SettingsPage } = await vite.ssrLoadModule(
    "/src/OrganizationIntegrations.tsx",
  );
  t.after(async () => {
    await vite.close();
    await window.happyDOM.close();
  });
  async function mount(
    f,
    onRefresh = async () => {},
    organizations = [{ id: "org-a", name: "Example" }],
  ) {
    const host = window.document.createElement("div");
    window.document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(SettingsPage, {
            organizations,
            actions: f.actions,
            onRefresh,
          }),
        ),
      ),
    );
    return {
      host,
      async close() {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }
  await t.test(
    "OAuth2 Client add/edit/delete keeps an MCP draft and existing rows mounted",
    async () => {
      const f = fixture(),
        session = pending();
      let sessionRefreshes = 0;
      const view = await mount(f, async () => {
        sessionRefreshes++;
        await session.promise;
      });
      try {
        const { host } = view,
          url = window.location.href;
        const oauthTable = section(host, "oauth").querySelector("table"),
          mcpTable = section(host, "mcp").querySelector("table");
        const existingRow = oauthTable.querySelector("tbody tr");
        assert.ok(host.querySelector(".page-heading"));
        assert.ok(host.querySelector(".surface.editor-form"));
        assert.ok(
          section(host, "oauth")
            .querySelector("h2")
            .textContent.startsWith("OAuth2 Client"),
        );
        assert.ok(
          section(host, "mcp")
            .querySelector("h2")
            .textContent.startsWith("MCP Connector"),
        );
        await click(button(host, "Edit buyer connector"));
        const otherDraft = form(host, "Edit MCP Connector");
        await fill(
          field(otherDraft, "Connector name"),
          "Unsubmitted MCP draft",
        );
        await click(button(section(host, "oauth"), "Add OAuth2 Client"));
        const add = form(host, "Add OAuth2 Client");
        await fill(field(add, "Client name"), "  Supplier onboarding  ");
        await fill(field(add, "Client ID"), "supplier-new");
        await fill(field(add, "Client secret"), "new-secret");
        const read = f.deferRead();
        await submit(add);
        assert.equal(section(host, "oauth").querySelector("table"), oauthTable);
        assert.ok(host.contains(existingRow));
        assert.ok(host.contains(otherDraft));
        assert.ok(!host.textContent.includes("Loading settings…"));
        await act(async () => read.resolve());
        assert.equal(form(host, "Add OAuth2 Client"), null);
        assert.equal(form(host, "Edit MCP Connector"), otherDraft);
        assert.equal(
          field(otherDraft, "Connector name").value,
          "Unsubmitted MCP draft",
        );
        assert.ok(oauthTable.textContent.includes("supplier-new"));
        assert.ok(oauthTable.textContent.includes("Supplier onboarding"));
        assert.equal(
          f.calls.find(([method]) => method === "saveOAuth")[3].client_name,
          "Supplier onboarding",
        );
        assert.equal(sessionRefreshes, 1);
        // The pending session refresh must not block the saved form closing.
        await click(button(host, "Edit Supplier onboarding"));
        const edit = form(host, "Edit OAuth2 Client");
        assert.equal(field(edit, "Client name").value, "Supplier onboarding");
        await fill(field(edit, "Client name"), "Supplier operations");
        await fill(field(edit, "Client ID"), "supplier-edited");
        await fill(field(edit, "Replace client secret"), "replacement");
        await submit(edit);
        assert.equal(form(host, "Edit OAuth2 Client"), null);
        assert.ok(oauthTable.textContent.includes("supplier-edited"));
        assert.ok(oauthTable.textContent.includes("Supplier operations"));
        await click(button(host, "Delete Supplier operations"));
        await click(
          button(
            host.querySelector(".settings-delete-confirm"),
            "Confirm delete",
          ),
        );
        assert.equal(host.querySelector(".settings-delete-confirm"), null);
        assert.ok(!oauthTable.textContent.includes("supplier-edited"));
        assert.equal(section(host, "mcp").querySelector("table"), mcpTable);
        assert.equal(form(host, "Edit MCP Connector"), otherDraft);
        assert.equal(
          field(otherDraft, "Connector name").value,
          "Unsubmitted MCP draft",
        );
        assert.equal(window.location.href, url);
      } finally {
        session.resolve();
        await view.close();
      }
    },
  );
  await t.test(
    "automatic registration requires and sends the client name",
    async () => {
      const f = fixture(),
        view = await mount(f);
      try {
        const { host } = view;
        const catalog = section(host, "oauth");
        await click(button(catalog, "Add OAuth2 Client"));
        const add = form(host, "Add OAuth2 Client");
        await fill(field(add, "Setup method"), "register");
        await fill(field(add, "Client name"), "  ");
        assert.equal(button(add, "Register OAuth2 Client").disabled, true);
        await submit(add);
        assert.ok(!f.calls.some(([method]) => method === "registerOAuth"));
        await fill(field(add, "Client name"), "  Supplier registration  ");
        await submit(add);
        assert.equal(form(host, "Add OAuth2 Client"), null);
        assert.deepEqual(
          f.calls.find(([method]) => method === "registerOAuth"),
          [
            "registerOAuth",
            "org-a",
            "supplier",
            {
              environment: "production",
              version: 0,
              api_origin: "https://api.example.com",
              client_name: "Supplier registration",
            },
          ],
        );
        assert.ok(catalog.textContent.includes("Supplier registration"));
      } finally {
        await view.close();
      }
    },
  );
  await t.test(
    "MCP Connector add/edit/delete preserves an unrelated OAuth2 Client draft",
    async () => {
      const f = fixture([
          oauth("buyer"),
          { ...oauth("supplier"), client_name: "Supplier desk" },
        ]),
        view = await mount(f);
      try {
        const { host } = view;
        await click(button(host, "Edit buyer-client"));
        const otherDraft = form(host, "Edit OAuth2 Client");
        await fill(field(otherDraft, "Client ID"), "unsaved-client");
        await click(button(section(host, "mcp"), "Add MCP Connector"));
        const add = form(host, "Add MCP Connector");
        await fill(field(add, "OAuth2 Client"), "supplier-oauth");
        await fill(field(add, "Connector name"), "Supplier service");
        const table = section(host, "mcp").querySelector("table");
        await submit(add);
        assert.equal(form(host, "Add MCP Connector"), null);
        assert.ok(table.textContent.includes("Supplier service"));
        assert.ok(table.textContent.includes("Supplier desk"));
        assert.ok(table.textContent.includes("supplier-client"));
        await click(button(host, "Edit Supplier service"));
        const edit = form(host, "Edit MCP Connector");
        await fill(field(edit, "Connector name"), "Updated service");
        await submit(edit);
        assert.ok(table.textContent.includes("Updated service"));
        await click(button(host, "Delete Updated service"));
        await click(
          button(
            host.querySelector(".settings-delete-confirm"),
            "Confirm delete",
          ),
        );
        assert.ok(table.textContent.includes("No MCP Connectors configured"));
        assert.equal(section(host, "mcp").querySelector("table"), table);
        assert.equal(form(host, "Edit OAuth2 Client"), otherDraft);
        assert.equal(field(otherDraft, "Client ID").value, "unsaved-client");
      } finally {
        await view.close();
      }
    },
  );
  await t.test(
    "a failed save keeps the editor and draft fields available for retry",
    async () => {
      const f = fixture(),
        view = await mount(f);
      try {
        const { host } = view;
        await click(button(section(host, "oauth"), "Add OAuth2 Client"));
        const add = form(host, "Add OAuth2 Client");
        await fill(field(add, "Client name"), "Supplier retry");
        await fill(field(add, "Client ID"), "supplier-retry");
        await fill(field(add, "Client secret"), "secret");
        f.rejectSave();
        await submit(add);
        assert.ok(
          host
            .querySelector('[role="alert"]')
            .textContent.includes("Client was rejected"),
        );
        assert.equal(form(host, "Add OAuth2 Client"), add);
        assert.equal(field(add, "Client name").value, "Supplier retry");
        assert.equal(field(add, "Client ID").value, "supplier-retry");
        assert.equal(field(add, "Client secret").value, "");
        await fill(field(add, "Client secret"), "retry-secret");
        await submit(add);
        assert.equal(form(host, "Add OAuth2 Client"), null);
        assert.ok(
          section(host, "oauth").textContent.includes("supplier-retry"),
        );
      } finally {
        await view.close();
      }
    },
  );
  await t.test(
    "a confirmed save with a failed list read can sync in place without duplicate writes",
    async () => {
      const f = fixture(),
        view = await mount(f);
      try {
        const { host } = view,
          table = section(host, "oauth").querySelector("table");
        await click(button(section(host, "oauth"), "Add OAuth2 Client"));
        const add = form(host, "Add OAuth2 Client");
        await fill(field(add, "Client name"), "Supplier saved");
        await fill(field(add, "Client ID"), "supplier-saved");
        await fill(field(add, "Client secret"), "secret");
        f.rejectRead();
        await submit(add);
        assert.equal(form(host, "Add OAuth2 Client"), null);
        assert.equal(section(host, "oauth").querySelector("table"), table);
        assert.ok(
          host
            .querySelector('[role="alert"]')
            .textContent.includes("change was recorded"),
        );
        await click(button(host.querySelector('[role="alert"]'), "Sync lists"));
        assert.equal(host.querySelector('[role="alert"]'), null);
        assert.ok(table.textContent.includes("supplier-saved"));
        assert.equal(f.calls.filter((c) => c[0] === "saveOAuth").length, 1);
      } finally {
        await view.close();
      }
    },
  );
  await t.test(
    "late responses cannot put another organization's settings into the selected page",
    async () => {
      const f = fixture(),
        originalRead = f.actions.read,
        oldRead = pending();
      f.actions.read = async (org, env) => {
        if (org === "org-a") await oldRead.promise;
        const result = await originalRead(org, env);
        result.organization.id = org;
        result.units[0].client_id = `${org}-client`;
        return result;
      };
      const view = await mount(f, async () => {}, [
        { id: "org-a", name: "First" },
        { id: "org-b", name: "Second" },
      ]);
      try {
        await fill(field(view.host, "Organization"), "org-b");
        assert.ok(
          section(view.host, "oauth").textContent.includes("org-b-client"),
        );
        await act(async () => oldRead.resolve());
        assert.ok(
          !section(view.host, "oauth").textContent.includes("org-a-client"),
        );
      } finally {
        await view.close();
      }
    },
  );
});
