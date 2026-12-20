import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [path] : [];
  });
}

describe("environment", () => {
  it(".env.example lists exactly the spec's variable names, with no values", () => {
    const lines = readFileSync(join(root, ".env.example"), "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));

    expect(lines.map((l) => l.split("=")[0]).sort()).toEqual([
      "MOCKGATEWAY_API_KEY",
      "MOCKGATEWAY_API_SECRET",
      "MOCKGATEWAY_BASE_URL",
      "MOCKGATEWAY_ENABLED",
      "MOCKGATEWAY_SLUG",
      "MOCKGATEWAY_WEBHOOK_SECRET",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "NEXT_PUBLIC_SUPABASE_URL",
      "SUPABASE_DB_PASSWORD",
      "SUPABASE_DB_URL",
      "SUPABASE_SECRET_KEY",
    ]);
    for (const line of lines) expect(line).toMatch(/^[A-Z_]+=$/);
  });

  it("app code never reads the secret key", () => {
    const appFiles = [
      ...sourceFiles(join(root, "app")),
      ...sourceFiles(join(root, "lib")),
      join(root, "proxy.ts"),
    ];
    for (const file of appFiles) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/SUPABASE_SECRET_KEY|service_role/);
    }
  });

  it("the secret key never gets a browser-exposed name", () => {
    const files = [join(root, ".env.example"), ...sourceFiles(join(root, "app")), ...sourceFiles(join(root, "lib"))];
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /NEXT_PUBLIC_SUPABASE_SECRET|NEXT_PUBLIC_SUPABASE_SERVICE/,
      );
    }
  });

  it("only the server-only payment adapter reads the MockGateway credentials", () => {
    const adapter = join(root, "lib", "payments", "mockgateway");
    const files = [...sourceFiles(join(root, "app")), ...sourceFiles(join(root, "lib")), ...sourceFiles(join(root, "components")), join(root, "proxy.ts")];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/NEXT_PUBLIC_MOCKGATEWAY/);
      if (!file.startsWith(adapter)) expect(text, file).not.toMatch(/MOCKGATEWAY_(API_KEY|API_SECRET|WEBHOOK_SECRET)/);
    }
    expect(readFileSync(join(adapter, "index.ts"), "utf8")).toMatch(/^import "server-only";/);
  });
});
