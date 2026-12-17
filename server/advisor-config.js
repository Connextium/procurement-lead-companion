import { safeOrigin } from "./contracts.js";

export function advisorConfiguration(env) {
  const provider = env.ADVISOR_PROVIDER || "openai-compatible";
  if (!["openai-compatible", "gemini"].includes(provider))
    throw new Error("ADVISOR_PROVIDER must be openai-compatible or gemini.");

  const gemini = provider === "gemini";
  const apiKey = gemini ? env.GEMINI_API_KEY : env.ADVISOR_API_KEY;
  const model = gemini
    ? env.GEMINI_MODEL || "gemini-4-hydrogen"
    : env.ADVISOR_MODEL;
  const rawOrigin = gemini
    ? "https://generativelanguage.googleapis.com/v1beta/openai"
    : env.ADVISOR_API_ORIGIN;
  let origin = "";
  if (rawOrigin) {
    const base = new URL(rawOrigin);
    safeOrigin(base.origin);
    if (base.search || base.hash || base.username || base.password)
      throw new Error("Invalid Advisor endpoint.");
    origin = base.origin + base.pathname.replace(/\/+$/, "");
  }
  const maxCompletionTokens = env.ADVISOR_MAX_COMPLETION_TOKENS
    ? Number(env.ADVISOR_MAX_COMPLETION_TOKENS)
    : gemini
      ? 8192
      : 900;
  if (
    !Number.isInteger(maxCompletionTokens) ||
    maxCompletionTokens < 256 ||
    maxCompletionTokens > 32768
  )
    throw new Error(
      "ADVISOR_MAX_COMPLETION_TOKENS must be an integer from 256 to 32768.",
    );
  return {
    provider,
    apiKey,
    model,
    origin,
    maxCompletionTokens,
    enabled: !!(apiKey && model && origin),
  };
}
