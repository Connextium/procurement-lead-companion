import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createServer } from "vite";

async function setupWorkplace(t) {
  const window = new Window({
    url: "https://companion.example.test/#/app/sourcing",
  });
  for (const key of [
    "window",
    "document",
    "location",
    "localStorage",
    "navigator",
    "HTMLElement",
    "HTMLTextAreaElement",
    "Event",
  ])
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: key === "window" ? window : window[key],
    });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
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
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  return {
    window,
    Workplace,
    createSampleAdapter,
    emptyPrivateSpace,
    host,
    root,
  };
}

test("a Supplier can open a shared sourcing event and quote its negotiation", async (t) => {
  const {
    window,
    Workplace,
    createSampleAdapter,
    emptyPrivateSpace,
    host,
    root,
  } = await setupWorkplace(t);
  const adapter = createSampleAdapter();
  const session = await adapter.session();
  const buyer = session.memberships.find(
    (member) => member.key === "acme-buyer",
  );
  const supplier = session.memberships.find(
    (member) => member.key === "pacific-supplier",
  );
  const procurement = adapter.procurement(buyer);
  await procurement.command({
    type: "product.create",
    code: "SENSOR",
    name: "Outdoor sensor",
    specification: "IP65 housing",
    reason: "Initial specification",
  });
  const [product] = (await procurement.read()).products;
  await procurement.command({
    type: "product.approve",
    product_id: product.id,
    revision_id: product.revisions[0].id,
  });
  await procurement.command({
    type: "relationship.invite",
    name: supplier.name,
    email: "supplier@example.test",
  });
  const [relationship] = (await procurement.read()).relationships;
  await adapter.procurement(supplier).command({
    type: "relationship.accept",
    invitation_id: relationship.id,
  });
  async function createEvent(title) {
    await procurement.command({
      type: "event.create",
      title,
      requirements: "Please quote delivery of 500 sensors.",
      relationship_ids: [relationship.id],
      lines: [
        {
          product_id: product.id,
          revision_id: product.revisions[0].id,
          quantity: 500,
          unit: "units",
        },
      ],
    });
    const [event] = (await procurement.read()).events;
    return event;
  }
  function startRequest(event) {
    return procurement.start(event.id, {
      relationship_id: relationship.id,
      buyer_mandate: "Private buyer ceiling",
      buyer_opening_ask: "Please include lead time.",
      max_rounds: 6,
      request_id: crypto.randomUUID(),
    });
  }
  const sendRequest = async (title) => startRequest(await createEvent(title));

  const click = (button) =>
    act(async () =>
      button.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
    );
  const button = (label) =>
    [...host.querySelectorAll("button")].find(
      (item) =>
        item.getAttribute("aria-label") === label ||
        item.textContent.trim() === label,
    );
  const requestRow = (id) =>
    [...host.querySelectorAll(".case-row")].find((row) =>
      row.textContent.includes(id),
    );
  const eventRow = (title) =>
    [...host.querySelectorAll(".case-row")].find(
      (row) => row.querySelector("strong")?.textContent === title,
    );
  const eventDetails = () =>
    host.querySelector(".procurement-module article.surface");
  const quote = {
    supplier_mandate: "Minimum viable margin",
    supplier_opening_quote: "$14 per sensor, delivered in four weeks.",
  };
  const liveAdapter = { ...adapter, sample: false };
  const disconnected = { ...supplier, negotiation_connected: false };
  const connected = { ...supplier, negotiation_connected: true };
  let verified = false;
  function renderSupplier(member) {
    root.render(
      createElement(Workplace, {
        adapter: liveAdapter,
        session,
        member,
        initialState: emptyPrivateSpace(),
        onSaveState: () => {},
        onSettingsRefresh: async () =>
          renderSupplier(verified ? connected : disconnected),
      }),
    );
  }

  try {
    await act(async () => renderSupplier(disconnected));
    const event = await createEvent("Outdoor sensor order");
    assert.equal(eventRow(event.title), undefined);
    await click(button("Refresh module"));
    assert.ok(
      eventRow(event.title),
      "The shared event appears before a negotiation starts",
    );
    await click(eventRow(event.title));
    assert.equal(
      eventDetails().querySelector("h3").textContent,
      "Negotiations",
    );
    assert.match(
      eventDetails().textContent,
      /Please quote delivery of 500 sensors/,
    );
    assert.match(eventDetails().textContent, /IP65 housing/);
    assert.match(
      eventDetails().textContent,
      /The customer has yet to start a negotiation/,
    );
    for (const label of [
      "Start supplier negotiation",
      "Repeat purchase",
      "Close event",
    ])
      assert.equal(button(label), undefined);
    assert.doesNotMatch(eventDetails().textContent, /Decision history/);

    const id = await startRequest(event);
    assert.equal(requestRow(id), undefined);
    await click(button("Refresh module"));
    assert.match(
      eventDetails().querySelector('[role="status"]').textContent,
      /verify the Supplier OAuth2 client for the active environment/,
    );
    assert.equal(button("Open negotiation"), undefined);

    verified = true;
    await click(button("Refresh module"));
    assert.equal(eventDetails().querySelector('[role="status"]'), null);
    assert.equal(
      eventDetails().querySelector(".module-session p").textContent,
      id,
      "The negotiation row shows the requisition ID",
    );
    const row = requestRow(id);
    assert.ok(row, "Refreshing Sourcing shows the buyer's new request");
    assert.match(row.textContent, /Quote requested/);

    const secondId = await sendRequest("Follow-up sensor order");
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.ok(
      requestRow(secondId),
      "Returning to Sourcing reloads new requests",
    );

    await click(button("Open negotiation"));
    assert.match(host.textContent, /Please quote delivery of 500 sensors/);
    assert.doesNotMatch(host.textContent, /Private buyer ceiling/);
    await click(button("Home"));
    const thirdId = await sendRequest("Sensor order from another session");
    await click(button("View sourcing"));
    assert.ok(
      requestRow(thirdId),
      "Opening Sourcing shows the current request list",
    );
    await click(eventRow(event.title));
    await click(button("Open negotiation"));
    await click(button("Prepare quote"));
    const form = host.querySelector("dialog form");
    const [mandate, openingQuote] = form.querySelectorAll("textarea");
    for (const [field, value] of [
      [mandate, quote.supplier_mandate],
      [openingQuote, quote.supplier_opening_quote],
    ]) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        ).set.call(field, value);
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    }
    await act(async () =>
      form.dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.match(host.textContent, /Quote submitted/);
    assert.equal(
      (await adapter.get(buyer, id)).status,
      "QUEUED_FOR_NEGOTIATION",
    );
    assert.equal(
      (await adapter.get(buyer, secondId)).status,
      "AWAITING_SUPPLIER_QUOTE",
    );

    const activeStage = () =>
      host.querySelector('.negotiation-progress [aria-current="step"]');
    const refocus = () =>
      act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.match(activeStage().textContent, /In the queue/);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    t.mock.timers.tick(1501);
    await refocus();
    assert.match(
      activeStage().textContent,
      /Negotiation in progress.*sample-run-/s,
    );
    t.mock.timers.tick(1501);
    await refocus();
    assert.match(activeStage().textContent, /Ready for the next conversation/);
  } finally {
    await act(async () => root.unmount());
  }
});

test("both roles see the current negotiation stage and its requisition or flow run ID", async (t) => {
  const {
    window,
    Workplace,
    createSampleAdapter,
    emptyPrivateSpace,
    host,
    root,
  } = await setupWorkplace(t);
  const sample = createSampleAdapter();
  const session = await sample.session();
  const requisitionId = "req-progress-fixture";
  const runId = "quick:negotiation/run-0123";

  try {
    for (const memberKey of ["acme-buyer", "pacific-supplier"]) {
      const member = session.memberships.find(({ key }) => key === memberKey);
      let record = {
        requisition_id: requisitionId,
        status:
          member.scope === "supplier" ? "SUBMITTED" : "AWAITING_SUPPLIER_QUOTE",
        buyer_org_id: "acme-electronics",
        supplier_org_id: "pacific-components",
        buyer_opening_ask: "Please quote 500 sensors.",
        updated_at: new Date().toISOString(),
      };
      const adapter = {
        ...sample,
        sample: false,
        list: async () => [{ ...record }],
        get: async (_, id) => {
          assert.equal(id, requisitionId);
          return { ...record };
        },
      };
      await act(async () =>
        root.render(
          createElement(Workplace, {
            key: memberKey,
            adapter,
            session,
            member,
            initialState: { ...emptyPrivateSpace(), selectedId: requisitionId },
            onSaveState: () => {},
          }),
        ),
      );

      const progress = host.querySelector(
        '[aria-label="Negotiation progress"]',
      );
      const stages = [...progress.children];
      const current = () => progress.querySelector('[aria-current="step"]');
      const states = () => stages.map((stage) => stage.dataset.state);
      const headings = stages.map(
        (stage) => stage.querySelector("h2").textContent,
      );
      assert.deepEqual(headings, [
        "Opening quote",
        "In the queue",
        "Negotiation in progress",
        "Ready for the next conversation",
      ]);
      assert.deepEqual(states(), [
        "active",
        "upcoming",
        "upcoming",
        "upcoming",
      ]);
      assert.equal(current().querySelector("h2").textContent, "Opening quote");
      assert.equal(
        current().querySelector("button")?.textContent,
        member.scope === "supplier" ? "Prepare quote" : undefined,
      );
      const openingAsk = host.querySelector(".detail-page .surface");
      assert.match(openingAsk.textContent, /Please quote 500 sensors/);
      assert.ok(
        openingAsk.compareDocumentPosition(progress) &
          window.Node.DOCUMENT_POSITION_FOLLOWING,
      );

      async function update(details) {
        record = { ...record, ...details };
        await act(async () => window.dispatchEvent(new window.Event("focus")));
      }

      await update({ status: "QUEUED_FOR_NEGOTIATION" });
      assert.deepEqual(states(), [
        "complete",
        "active",
        "upcoming",
        "upcoming",
      ]);
      assert.equal(current().querySelector("code").textContent, requisitionId);

      await update({
        status: "NEGOTIATING",
        run_state: "CLAIMED",
        flow_run_id: null,
      });
      assert.deepEqual(states(), [
        "complete",
        "complete",
        "active",
        "upcoming",
      ]);
      assert.match(current().textContent, /Waiting for a run ID/);

      await update({ run_state: "RUNNING", flow_run_id: runId });
      assert.equal(current().querySelector("code").textContent, runId);

      await update({ run_state: "FAILED" });
      assert.equal(current().dataset.failed, "true");
      assert.match(current().textContent, /Negotiation run failed/);
      assert.equal(current().querySelector("code").textContent, runId);
      assert.equal(stages[3].dataset.state, "upcoming");

      await update({ status: "AWAITING_HUMAN_REVIEW", run_state: "SUCCEEDED" });
      assert.deepEqual(states(), [
        "complete",
        "complete",
        "complete",
        "active",
      ]);
      assert.match(current().textContent, /Ready for the next conversation/);
      assert.equal(stages[2].querySelector("code").textContent, runId);
      assert.match(
        host.querySelector(".decision-bar").textContent,
        /Review outcome/,
      );

      await update({ status: "AGREED" });
      assert.deepEqual(states(), [
        "complete",
        "complete",
        "complete",
        "active",
      ]);
      assert.equal(
        current().querySelector("h2").textContent,
        "Agreement recorded",
      );
    }
  } finally {
    await act(async () => root.unmount());
  }
});
