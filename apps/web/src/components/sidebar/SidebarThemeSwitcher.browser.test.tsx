import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import {
  readAppearanceModePreference,
  readThemeHalvesRaw,
  readThemePreference,
  refreshTheme,
} from "../../hooks/useTheme";
import {
  BUILT_IN_THEMES,
  installCustomTheme,
  removeCustomTheme,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_HALVES_STORAGE_KEY,
} from "../../themePalette";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeFooter } from "./SidebarChrome";

it("applies a single appearance immediately, replaces both halves with a full theme and opens Appearance", async () => {
  const base = BUILT_IN_THEMES[0]!;
  const custom = installCustomTheme({
    id: "night-test",
    label: "Test Night",
    appearance: "dark",
    colors: base.variants?.dark ?? base.colors,
  });
  using _cleanup = {
    [Symbol.dispose]() {
      removeCustomTheme(custom.id);
      localStorage.removeItem("t3code:theme");
      localStorage.removeItem(THEME_APPEARANCE_MODE_STORAGE_KEY);
      localStorage.removeItem(THEME_HALVES_STORAGE_KEY);
      refreshTheme();
    },
  };
  await using screen = await render(
    <SidebarProvider>
      <div className="w-52">
        <SidebarChromeFooter isElectron={false} />
      </div>
    </SidebarProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Switch theme" });
  const settings = screen.getByRole("button", { name: "Settings", exact: true });
  expect(settings.element().closest("li")?.nextElementSibling).toBe(
    trigger.element().closest("li"),
  );
  await trigger.click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  expect(readThemePreference()).toBe("frostveil");
  expect(readAppearanceModePreference(readThemePreference())).toBe("system");
  await expect.element(button("Frostveil")).toHaveAttribute("aria-pressed", "true");
  await button("Light").click();
  expect(readThemePreference()).toBe("frostveil");
  await button("Rinko Nocturne").click();
  expect(readThemePreference()).toBe("rinko-nocturne");
  expect(document.documentElement.dataset.themeBackgroundDay).toBe("true");
  await button("Cyber Terminal").click();
  expect(document.documentElement.dataset.themeBackground).toBeUndefined();
  await button("Sakura Mist").click();
  expect(readThemePreference()).toBe("sakura-mist");
  await page.getByRole("button", { name: /Test Night/ }).click();
  expect(readThemeHalvesRaw().dark).toBe(custom.id);
  expect(document.documentElement.dataset.themeId).toBe(custom.id);
  expect(readAppearanceModePreference(readThemePreference())).toBe("dark");
  await button("Light").click();
  await expect.element(button("Sakura Mist")).toHaveAttribute("aria-pressed", "true");
  await button("Frostveil").click();
  await button("Dark").click();
  expect(readThemeHalvesRaw()).toEqual({});
  expect(document.documentElement.dataset.themeId).toBe("frostveil");
  await button("System").click();
  expect(readAppearanceModePreference(readThemePreference())).toBe("system");
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveFocus();
  await trigger.click();
  await expect.element(button("Frostveil")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Appearance settings…" }).click();
  await vi.waitFor(() =>
    expect(screen.router!.state.location.pathname).toBe("/settings/appearance"),
  );
});
