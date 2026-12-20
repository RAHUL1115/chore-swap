import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Live checks against third-party sandboxes (MockGateway). Never run in CI:
// `npm run smoke:mockgateway` only, by hand, with real .env.local settings.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/live/**/*.smoke.ts"],
    setupFiles: ["./tests/load-env.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
