import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests: pure and fast. Integration tests live in *.integration.test.ts
// and run through vitest.integration.config.ts instead.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/.next/**", "**/.claude/**", "**/*.integration.test.ts"],
  },
});
