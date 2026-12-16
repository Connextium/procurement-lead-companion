import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createServer } from "vite";

test("Advisor keeps its layout preference through role switches and viewport changes", async (t) => {
  const window = new Window({
    url: "https://companion.example.test/#/workspaces",
  });
  window.happyDOM.setViewport({ width: 1280, height: 900 });
  for (const key of [
    "window",
    "document",
    "location",
    "navigator",
    "HTMLElement",
    "HTMLTextAreaElement",
  ])
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: key === "window" ? window : window[key],
    });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const workspace = { workspace_id: "acme", org_id: "acme", name: "Acme" };
  const record = {
    requisition_id: "req-advisor-layout",
    title: "Sensor quote",
    status: "AWAITING_HUMAN_REVIEW",
    buyer_org_id: "acme",
    supplier_org_id: "acme",
    updated_at: "2026-12-16T01:00:00Z",
    draft_agreement_url: "/draft-agreement",
  };
  const pendingAnswer = Promise.withResolvers();
  const advisorRequests = [];
  t.mock.method(globalThis, "fetch", async (path, options) => {
    switch (path) {
      case "/api/session":
        return Response.json({
          user: { id: "advisor-user", name: "Advisor Tester" },
          memberships: [
            { ...workspace, key: "acme-buyer", scope: "buyer" },
            { ...workspace, key: "acme-supplier", scope: "supplier" },
            {
              key: "pending",
              org_id: "pending-org",
              name: "Pending Workspace",
              scope: "supplier",
              negotiation_connected: false,
            },
          ],
          advisor_enabled: true,
        });
      case "/api/agents":
        return Response.json({
          agents: [{ id: "negotiation-advisor", name: "Advisor" }],
        });
      case "/api/procurement":
        return Response.json({ products: [], relationships: [], events: [] });
      case "/api/requisitions":
        return Response.json({ requisitions: [record] });
      case `/api/requisitions/${record.requisition_id}`:
        return Response.json(record);
      case "/api/advisor":
        advisorRequests.push({
          workspace: options.headers["X-Workspace"],
          ...JSON.parse(options.body),
        });
        return advisorRequests.length === 1
          ? pendingAnswer.promise
          : Response.json({ text: "The draft agreement is ready to review." });
      default:
        assert.fail(`Unexpected request to ${path}`);
    }
  });

  const { createRoot } = await import("react-dom/client");
  const vite = await createServer({
    server: { middlewareMode: true, ws: false },
    appType: "custom",
  });
  t.after(async () => {
    await vite.close();
    await window.happyDOM.close();
  });
  const { default: Entry } = await vite.ssrLoadModule("/src/Entry.tsx");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const mount = (key) => {
    window.history.replaceState(null, "", "#/workspaces");
    return act(async () => root.render(createElement(Entry, { key })));
  };
  const pane = () => host.querySelector("#workspace-advisor");
  const docked = () => host.querySelector(".app.with-docked-advisor");
  const button = (label, container = host) =>
    [...container.querySelectorAll("button")].find(
      (element) =>
        element.getAttribute("aria-label") === label ||
        element.textContent.trim() === label,
    );
  const navButton = (label) =>
    [...host.querySelectorAll('nav[aria-label="Main navigation"] button')].find(
      (element) => element.querySelector("span").textContent === label,
    );
  const click = (element) =>
    act(async () => {
      assert.ok(element, "Expected the control to be available");
      element.click();
    });
  const enterWorkspace = (scope) =>
    click(
      [...host.querySelectorAll(".owned-space")].find(
        (element) => element.querySelector("strong").textContent === scope,
      ),
    );
  const resize = (width) =>
    act(async () => window.happyDOM.setViewport({ width, height: 900 }));

  try {
    await mount("buyer-desktop");
    await enterWorkspace("Buyer");
    assert.ok(docked());
    await click(navButton("Sourcing"));
    await click(host.querySelector(".negotiation-list-row"));

    const initialPane = pane();
    const draft = pane().querySelector("textarea");
    await act(async () => {
      const { set } = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      );
      set.call(draft, "Check the terms in this quote.");
      draft.dispatchEvent(new window.Event("input", { bubbles: true }));
    });

    const layoutControl = button("Float Advisor");
    layoutControl.focus();
    await click(layoutControl);
    assert.equal(document.activeElement, layoutControl);
    assert.equal(pane(), initialPane);
    assert.equal(docked(), null);
    assert.ok(pane().classList.contains("advisor-floating"));
    assert.equal(draft.value, "Check the terms in this quote.");
    await click(button("Dock Advisor"));
    assert.ok(docked());
    assert.equal(pane().querySelector("textarea"), draft);

    await click(button("Send to Advisor"));
    assert.deepEqual(advisorRequests[0], {
      workspace: "acme-buyer",
      message: "Check the terms in this quote.",
      requisition_id: record.requisition_id,
      agent_id: "negotiation-advisor",
    });
    await click(button("Float Advisor"));
    await act(async () =>
      pendingAnswer.resolve(Response.json({ text: "Buyer review response" })),
    );
    assert.match(pane().textContent, /Buyer review response/);

    await click(button("Close Advisor"));
    assert.equal(document.activeElement, button("Toggle Advisor"));
    assert.equal(pane(), null);
    await click(button("Ask Advisor"));
    assert.ok(pane().classList.contains("advisor-floating"));
    assert.equal(advisorRequests[1].requisition_id, record.requisition_id);

    await click(
      button("Supplier", host.querySelector(".private-space-switch")),
    );
    assert.ok(pane().classList.contains("advisor-floating"));
    assert.doesNotMatch(pane().textContent, /Buyer review response/);
    await click(navButton("Settings"));
    assert.equal(pane(), null);
    assert.equal(docked(), null);
    await click(navButton("Home"));
    assert.ok(pane().classList.contains("advisor-floating"));

    await resize(1440);
    await mount("supplier-desktop");
    await enterWorkspace("Supplier");
    assert.ok(docked());
    const supplierPane = pane();
    await resize(1280);
    assert.ok(docked());
    await resize(390);
    assert.ok(pane().classList.contains("advisor-floating"));
    assert.equal(docked(), null);
    assert.equal(button("Dock Advisor"), undefined);
    await resize(1440);
    assert.equal(pane(), supplierPane);
    assert.ok(docked());

    await click(host.querySelector(".workspace-switch-trigger"));
    await click(
      button("Pending Workspace", host.querySelector(".workspace-options")),
    );
    assert.equal(pane(), null);
    assert.equal(docked(), null);

    await resize(390);
    await mount("compact");
    await enterWorkspace("Buyer");
    assert.equal(pane(), null);
    await click(button("Toggle Advisor"));
    assert.ok(pane().classList.contains("advisor-floating"));
  } finally {
    pendingAnswer.resolve(Response.json({ text: "Buyer review response" }));
    await act(async () => root.unmount());
  }
});
