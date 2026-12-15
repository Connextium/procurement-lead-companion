export function activeIntegrationEnvironment(env) {
  return (
    env.INTEGRATION_ENVIRONMENT ??
    (env.VERCEL_ENV === "preview" ? "staging" : "production")
  );
}
