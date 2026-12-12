# Negotiation MCP compatibility fixture

These source files are a snapshot of `src/mcp.js`, `src/contracts.js`, `src/errors.js` and the `src/webhooks.js` contract dependency from `Connextium/Negotiator-API-MCP-ExternalSupport`, commit `68da98f052c251efaaed6cd458b5081f5e3f7c4d`. Formatting follows this repository; behavior is unchanged.

The compatibility test starts this original stateless MCP handler with in-memory operations, then calls it through Work Companion's adapter. No production API, database or Google account is used. Update this fixture deliberately when the public MCP contract changes; it is not an independent implementation of negotiation execution.
