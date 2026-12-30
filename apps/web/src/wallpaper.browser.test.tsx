import { expect, it } from "vite-plus/test";
import "./index.css";
import { render } from "../test/render";
import { useComposerStatus } from "./components/chat/ComposerSurface";
import { refreshTheme } from "./hooks/useTheme";
import { applyThemePalette } from "./themePalette";
import { applyWallpaperComposition } from "./wallpaper";

it("renders the bundled day and night wallpaper layers without a server", async () => {
  await using screen = await render(<div data-chat-canvas />);
  expect(screen.container.querySelector("[data-chat-canvas]")).not.toBeNull();
  const root = document.documentElement;
  const material = root.dataset.glassMaterial;
  const classes = root.className;
  try {
    root.dataset.glassMaterial = "liquid";
    for (const id of ["frostveil", "sakura-mist", "rinko-nocturne"]) {
      applyThemePalette(id);
      for (const [layer, suffix] of [
        ["::before", ""],
        ["::after", "-day"],
      ] as const) {
        const path = "wallpapers/" + id + suffix + ".jpg";
        expect(getComputedStyle(document.body, layer).backgroundImage).toContain(path);
        const image = new Image();
        image.src = import.meta.env.BASE_URL + path;
        await image.decode();
        expect(image.naturalWidth).toBeGreaterThanOrEqual(1280);
        expect(image.naturalHeight).toBeGreaterThanOrEqual(720);
      }
    }
    for (const dark of [false, true]) {
      root.classList.toggle("dark", dark);
      const transitions = document.body
        .getAnimations({ subtree: true })
        .filter(
          (animation) =>
            animation instanceof CSSTransition && animation.transitionProperty === "opacity",
        );
      await Promise.all(transitions.map((transition) => transition.finished));
      expect(getComputedStyle(document.body, "::after").opacity).toBe(dark ? "0" : "1");
    }
    const style = getComputedStyle(root);
    expect(style.getPropertyValue("--fv-glow").trim()).toBe("#a78bfa");
    expect(style.getPropertyValue("--glass-sheen")).toContain("linear-gradient");
    applyThemePalette("cyber-terminal");
    expect(root.hasAttribute("data-theme-background")).toBe(false);
    expect(root.hasAttribute("data-theme-background-day")).toBe(false);
    expect(style.getPropertyValue("--theme-background-image")).toBe("");
    expect(style.getPropertyValue("--theme-background-image-day")).toBe("");
  } finally {
    root.className = classes;
    if (material === undefined) delete root.dataset.glassMaterial;
    else root.dataset.glassMaterial = material;
    refreshTheme();
  }
});

it("shares the focal point and zoom across panes and hides opaque wallpaper", async () => {
  const root = document.documentElement;
  const saved = root.cloneNode(false) as HTMLElement;
  await using screen = await render(
    <>
      <div data-chat-canvas />
      <div data-chat-canvas />
    </>,
  );
  expect(screen.container.querySelectorAll("[data-chat-canvas]")).toHaveLength(2);
  try {
    root.dataset.themeId = "rinko-nocturne";
    root.dataset.themeBackground = "true";
    root.dataset.themeBackgroundDay = "true";
    root.classList.remove("dark");
    const style = (layer: string) => getComputedStyle(document.body, layer);
    for (const [wallpaperPosition, x] of [
      ["left", "20%"],
      ["center", "50%"],
      ["right", "78%"],
    ] as const) {
      applyWallpaperComposition(root, { wallpaperPosition, wallpaperScale: 135 });
      expect(root.style.getPropertyValue("--wallpaper-pos-x")).toBe(x);
      expect(root.style.getPropertyValue("--wallpaper-scale")).toBe("1.35");
    }
    expect(style("::before").position).toBe("fixed");
    expect(style("::before").backgroundPositionX).toContain("78%");
    expect(style("::before").transform).toContain("1.35");
    root.toggleAttribute("data-glass-opaque", true);
    expect(style("::before").display).toBe("none");
    expect(style("::after").display).toBe("none");
  } finally {
    for (const name of [
      "data-theme-id",
      "data-theme-background",
      "data-theme-background-day",
      "data-glass-opaque",
      "class",
      "style",
    ]) {
      const previous = saved.getAttribute(name);
      if (previous === null) root.removeAttribute(name);
      else root.setAttribute(name, previous);
    }
  }
});

function Probe({ state, threadKey = "chat" }: { state: string; threadKey?: string }) {
  const status = useComposerStatus({
    threadKey,
    runId: "turn",
    completed: state === "completed",
    working: state === "working" || state === "attention",
    attention: state === "attention",
    error: state === "error",
  });
  return (
    <div data-composer-status={status}>
      {status !== "idle" && <span className="composer-status-light" />}
    </div>
  );
}

it("animates work and attention, honors solid mode and only flashes a live completion once", async () => {
  await using screen = await render(<Probe state="completed" />);
  const status = () =>
    screen.container.querySelector<HTMLElement>("[data-composer-status]")?.dataset.composerStatus;
  expect(status()).toBe("idle");
  expect(screen.container.querySelector(".composer-status-light")).toBeNull();
  await screen.rerender(<Probe state="working" />);
  const light = screen.container.querySelector(".composer-status-light")!;
  expect(getComputedStyle(light, "::before").animationName).toBe("composer-flow");
  await screen.rerender(<Probe state="attention" />);
  expect(status()).toBe("attention");
  expect(getComputedStyle(light).animationName).toBe("composer-breathe");
  const root = document.documentElement;
  const saved = root.dataset.glassMaterial;
  try {
    root.dataset.glassMaterial = "solid";
    expect(getComputedStyle(light).animationName).toBe("none");
    expect(getComputedStyle(light).boxShadow).not.toBe("none");
  } finally {
    if (saved === undefined) delete root.dataset.glassMaterial;
    else root.dataset.glassMaterial = saved;
  }
  await screen.rerender(<Probe state="completed" />);
  expect(status()).toBe("completed");
  expect(getComputedStyle(light).animationName).toBe("composer-confirm");
  await expect.poll(status, { timeout: 2500 }).toBe("idle");
  await screen.rerender(<Probe state="error" />);
  expect(status()).toBe("error");
  expect(
    getComputedStyle(screen.container.querySelector(".composer-status-light")!).animationName,
  ).toBe("none");
  await screen.rerender(<Probe state="completed" threadKey="other" />);
  expect(status()).toBe("idle");
});
