import { afterEach, expect, it, vi } from "vite-plus/test";
import { resolveMobileScheme } from "./src/lib/mobileBranding";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  vi.stubEnv("T3CODE_IOS_PERSONAL_TEAM", undefined);
  return (await import("./app.config.ts")).default;
}

it("rejects unknown variants before selecting production IDs", async () => {
  await expect(loadConfig("prod")).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "LumiCode", "", "lumicode"],
  ["production", "LumiCode", "", "lumicode"],
  ["development", "LumiCode Dev", ".dev", "lumicode-dev"],
  ["preview", "LumiCode Preview", ".preview", "lumicode-preview"],
])("isolates the %s build from hosted services", async (variant, name, suffix, scheme) => {
  vi.stubEnv("T3CODE_RELAY_URL", "https://relay.example.org");
  vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "untrusted");
  const config = await loadConfig(variant);
  expect(config.name).toBe(name);
  expect(config.scheme).toBe(scheme);
  expect(resolveMobileScheme(variant)).toBe(scheme);
  expect(config.version).toBe("0.2.2");
  expect(config.android?.versionCode).toBe(202);
  expect(config.plugins?.includes("./plugins/withAndroidSelfUpdate.cjs")).toBe(!suffix);
  expect(config.android?.allowBackup).toBe(false);
  expect(config.ios?.bundleIdentifier).toBe("com.lumicode.app" + suffix);
  expect(config.android?.package).toBe(config.ios?.bundleIdentifier);
  expect(config.updates?.enabled).toBe(false);
  expect(config.ios?.associatedDomains).toBeUndefined();
  expect(config.android?.intentFilters).toBeUndefined();
  expect(config.extra).toEqual({
    appVariant: variant ?? "production",
    iosPersonalTeamBuild: false,
  });
  expect(config.owner).toBeUndefined();
});
