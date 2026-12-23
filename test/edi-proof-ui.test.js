import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createServer } from "vite";

test("buyer demo completes ordering, changed-term review, correction and revision with no network calls", async (t) => {
  const window = new Window({
    url: "https://companion.example.test/#/app/orders",
  });
  window.happyDOM.setViewport({ width: 1280, height: 900 });
  for (const key of [
    "window",
    "document",
    "location",
    "localStorage",
    "navigator",
    "HTMLElement",
    "HTMLTextAreaElement",
    "HTMLInputElement",
    "Event",
  ])
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: key === "window" ? window : window[key],
    });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("EDI local proof must not use network APIs"),
  );
  const { createRoot } = await import("react-dom/client");
  const vite = await createServer({
    server: { middlewareMode: true, ws: false },
    appType: "custom",
  });
  t.after(async () => {
    await vite.close();
    await window.happyDOM.close();
  });
  const { default: Workplace } = await vite.ssrLoadModule("/src/App.tsx");
  const { createSampleAdapter } = await vite.ssrLoadModule("/src/sample.ts");
  const { emptyPrivateSpace } = await vite.ssrLoadModule(
    "/src/private-space.ts",
  );
  const adapter = createSampleAdapter();
  const session = await adapter.session();
  const buyer = session.memberships.find(
    (member) => member.key === "acme-buyer",
  );
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const button = (name) =>
    [...host.querySelectorAll("button")].find(
      (item) => item.textContent.trim() === name,
    );
  const click = async (element) =>
    act(async () => {
      assert.ok(element);
      assert.equal(element.disabled, false);
      element.click();
    });
  async function input(element, value) {
    await act(async () => {
      const prototype =
        element.tagName === "TEXTAREA"
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(
        element,
        value,
      );
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  }
  const choose = (scenario) =>
    act(async () => {
      const element = host.querySelector(".edi-scenario select");
      element.value = scenario;
      element.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  const mount = (key, member = buyer, activeAdapter = adapter) =>
    act(async () =>
      root.render(
        createElement(Workplace, {
          key,
          adapter: activeAdapter,
          session,
          member,
          advisorLayout: "docked",
          onAdvisorLayoutChange() {},
          onChangeSpace() {},
          onChooseWorkspace() {},
          onSettingsRefresh: async () => {},
          onSignOut: async () => {},
          initialState: emptyPrivateSpace(),
          onSaveState() {},
        }),
      ),
    );
  async function reset() {
    await click(button("Reset proof"));
    await click(button("Reset local proof"));
  }
  async function release() {
    await click(button("Approve PO version"));
    await click(button("Generate & release test 850"));
  }
  try {
    await mount("first");
    assert.ok(button("Orders · EDI proof"));
    assert.equal(button("Generate & release test 850").disabled, true);
    assert.equal(button("Receive test 855").disabled, true);
    assert.match(host.querySelector(".edi-total").textContent, /4,000\.00/);
    await release();
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Delivered to local simulator/,
    );
    assert.doesNotMatch(
      host.querySelector(".edi-status-grid").textContent,
      /Commercially confirmed/,
    );
    assert.match(
      host.querySelector('[aria-label="Generated X12 850"]').textContent,
      /ST\*850/,
    );
    await click(button("Receive test 855"));
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Commercially confirmed/,
    );
    assert.equal(host.querySelector('[aria-label="Buyer review"]'), null);

    await reset();
    await release();
    await choose("changed");
    await click(button("Receive test 855"));
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Buyer review required/,
    );
    assert.match(host.querySelector(".edi-comparison").textContent, /150\.00/);
    assert.match(
      host.querySelector(".edi-comparison").textContent,
      /5 calendar days later/,
    );
    assert.match(host.querySelector(".edi-total").textContent, /4,000\.00/);
    assert.equal(button("Prepare revised PO").disabled, true);
    await mount("refresh");
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Buyer review required/,
    );
    await input(
      host.querySelector(".edi-review textarea"),
      "The new delivery works. Prepare a revised order.",
    );
    await click(button("Prepare revised PO"));
    assert.match(host.querySelector(".edi-status-grid").textContent, /v2/);
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /approval required/,
    );
    assert.match(host.querySelector(".edi-total").textContent, /4,150\.00/);
    assert.equal(button("Generate & release test 850").disabled, true);
    await release();
    await choose("exact");
    await click(button("Receive test 855"));
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Commercially confirmed/,
    );

    await reset();
    await release();
    await choose("changed");
    await click(button("Receive test 855"));
    await input(
      host.querySelector(".edi-review textarea"),
      "Please keep the original terms.",
    );
    await click(button("Request supplier correction"));
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Awaiting corrected 855/,
    );
    await choose("exact");
    await click(button("Receive corrected test 855"));
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Commercially confirmed/,
    );
    assert.match(host.querySelector(".edi-total").textContent, /4,000\.00/);

    await mount(
      "other-buyer",
      session.memberships.find((member) => member.key === "pacific-buyer"),
    );
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /approval required/,
    );
    await mount("original-buyer");
    assert.match(
      host.querySelector(".edi-status-grid").textContent,
      /Commercially confirmed/,
    );
    await mount(
      "supplier",
      session.memberships.find((member) => member.key === "acme-supplier"),
    );
    assert.equal(button("Orders · EDI proof"), undefined);
    assert.equal(
      host.querySelector('[aria-label="Local EDI ordering proof"]'),
      null,
    );
    assert.match(host.textContent, /Open a demo Buyer workspace/);
    await mount("live-route", buyer, { ...adapter, sample: false });
    assert.equal(button("Approve PO version"), undefined);
    assert.equal(button("Orders · EDI proof"), undefined);
  } finally {
    await act(async () => root.unmount());
  }
});
