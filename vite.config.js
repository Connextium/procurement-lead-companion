import { defineConfig, loadEnv } from "vite";
import { activeIntegrationEnvironment } from "./shared/integration-environment.js";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), [
    "INTEGRATION_ENVIRONMENT",
    "VERCEL_ENV",
    "VITE_SAMPLE_MODE",
  ]);
  const sampleMode =
    env.VITE_SAMPLE_MODE === "true" &&
    activeIntegrationEnvironment(env) === "staging";
  return {
    define: {
      "import.meta.env.VITE_SAMPLE_MODE": JSON.stringify(String(sampleMode)),
    },
    server: { host: "0.0.0.0", proxy: { "/api": "http://127.0.0.1:3100" } },
    build: { outDir: "dist" },
  };
});
