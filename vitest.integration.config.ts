import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests against the hosted Supabase project.
// Files run one at a time, and tests inside a file run in order.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["**/*.integration.test.ts"],
    exclude: ["**/node_modules/**", "**/.next/**", "**/.claude/**"],
    setupFiles: ["./tests/load-env.ts"],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 30_000,
    hookTimeout: 60_000,
    passWithNoTests: true,
  },
});
