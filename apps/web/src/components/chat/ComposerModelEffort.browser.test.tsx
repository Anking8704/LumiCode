import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { PortalContainerContext } from "../ui/portal-container";
import { ComposerModelOptions, describeComposerEffort } from "./ComposerModelEffort";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { markOpenToEffort, markOpenToPermissions } from "./composerEventScope";
import type { TraitsSelectionInput } from "./TraitsPicker";
import { useRestingComposerControlsLayout } from "./useRestingComposerControlsLayout";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Basket({ traits, show = true }: { traits: TraitsSelectionInput; show?: boolean }) {
  const effort = describeComposerEffort(traits, "label", "sm", undefined, show);
  const id = ProviderInstanceId.make("devin");
  return (
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={id}
      model="fusion"
      lockedProvider={null}
      instanceEntries={[]}
      modelOptionsByInstance={new Map([[id, models]])}
      triggerClassName="min-w-14"
      isComposerOwned
      triggerSuffix={effort.suffix}
      triggerDetail={effort.detail}
      effortPanel={effort.panel}
      footer={
        <>
          <ComposerModelOptions traits={traits} />
          <button
            type="button"
            data-composer-permissions-trigger
            onClick={(event) => event.currentTarget.focus()}
          >
            Permissions
          </button>
        </>
      }
      onInstanceModelChange={() => {}}
    />
  );
}

function ModelControls({
  trigger = false,
  persistent = false,
  speed,
}: {
  trigger?: boolean;
  persistent?: boolean;
  speed?: ProviderOptionDescriptor | undefined;
}) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  if (speed || persistent) {
    const model = models[0]!;
    traits.models = [
      {
        ...model,
        capabilities: createModelCapabilities({
          optionDescriptors: [
            ...(model.capabilities?.optionDescriptors ?? []).map((control) =>
              control.type === "select" && control.role === "reasoning" && persistent
                ? {
                    ...control,
                    options: [...control.options, { id: "persistent", label: "Persistent" }],
                  }
                : control,
            ),
            ...(speed ? [speed] : []),
          ],
        }),
      },
    ];
  }
  return (
    <>
      {trigger ? <Basket traits={traits} /> : null}
      {!trigger && <ComposerModelOptions traits={traits} />}
      {!trigger && <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>}
    </>
  );
}

it("draws an agent's reasoning as bars and keeps its mode out of the levels", async () => {
  await using screen = await render(<ModelControls />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  await expect.element(screen.getByRole("radio")).not.toBeInTheDocument();
  await userEvent.tab();
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }))
    .toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  const speed = screen.getByRole("button", { name: "Speed: Standard" });
  await expect.element(speed).toHaveFocus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

  await userEvent.click(screen.getByText("Auto-approve tools"));
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("moves between non-reasoning options with arrow keys in a thread pop-out", async () => {
  const popoutWindow = window.open("about:blank", "", "popup,width=480,height=320");
  if (popoutWindow === null) throw new Error("expected pop-out window to open");
  using _popout = { [Symbol.dispose]: () => popoutWindow.close() };
  await using _screen = await render(
    createPortal(
      <OwnerWindowContext value={popoutWindow}>
        <PortalContainerContext value={popoutWindow.document.body}>
          <ModelControls />
        </PortalContainerContext>
      </OwnerWindowContext>,
      popoutWindow.document.body,
    ),
    { router: false },
  );

  const mode = popoutWindow.document.querySelector<HTMLButtonElement>("[data-model-option]");
  if (!mode) throw new Error("expected model option");
  mode.focus();
  expect(popoutWindow.document.activeElement).toBe(mode);

  const press = (key: string) =>
    act(async () => {
      const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
      popoutWindow.document.activeElement?.dispatchEvent(
        new PopoutKeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });

  await press("ArrowDown");
  expect(popoutWindow.document.activeElement?.textContent).toContain("Speed");
  await press("ArrowUp");
  expect(popoutWindow.document.activeElement).toBe(mode);
});

const serviceTier = {
  type: "select",
  id: "serviceTier",
  label: "Speed",
  currentValue: "default",
  options: [
    { id: "default", label: "Standard" },
    { id: "priority", label: "Fast" },
    { id: "ultrafast", label: "Ultrafast" },
  ],
} as const;

it.each([
  { speed: serviceTier, ultra: true },
  { speed: { ...serviceTier, options: serviceTier.options.slice(0, 2) }, ultra: false },
  {
    speed: { type: "boolean", id: "fastMode", label: "Fast mode", currentValue: false } as const,
    ultra: false,
  },
])(
  "cycles $speed.id (ultra=$ultra) without closing or changing effort",
  async ({ speed, ultra }) => {
    await using screen = await render(<ModelControls trigger speed={speed} />, { router: false });
    await userEvent.click(screen.getByRole("button", { name: /Fusion.*Bypass Permissions/ }));
    const slider = page.getByRole("slider");
    await expect.element(slider).toHaveFocus();
    await userEvent.keyboard("{End}");
    const bolt = page.getByRole("button", { name: /^Speed: .*Switch to/ });
    await expect.element(bolt).toHaveAccessibleName("Speed: Standard. Switch to Fast");
    await expect.element(bolt).toHaveAttribute("aria-pressed", "false");
    if (ultra) {
      await userEvent.hover(bolt);
      await expect
        .element(page.getByText("Speed: Standard. Switch to Fast", { exact: true }))
        .toBeVisible();
    }
    await userEvent.click(bolt);
    await expect
      .element(bolt)
      .toHaveAccessibleName(
        ultra ? "Speed: Fast. Switch to Ultrafast" : "Speed: Fast. Switch to Standard",
      );
    await expect.element(bolt).toHaveAttribute("aria-pressed", "true");
    await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
    const icon = bolt.element().querySelector("svg")!;
    expect(getComputedStyle(icon).fill).toBe(getComputedStyle(icon).color);
    if (ultra) {
      await expect
        .element(page.getByText("Speed: Fast. Switch to Ultrafast", { exact: true }))
        .toBeVisible();
      await userEvent.click(bolt);
      await expect.element(bolt).toHaveAccessibleName("Speed: Ultrafast. Switch to Standard");
      await expect.element(bolt).toHaveAttribute("aria-pressed", "true");
      await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
    }
    await userEvent.click(bolt);
    await expect.element(bolt).toHaveAccessibleName("Speed: Standard. Switch to Fast");
    await expect.element(bolt).toHaveAttribute("aria-pressed", "false");
    await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  },
);

it.each([
  { speed: undefined },
  { speed: { ...serviceTier, promptInjectedValues: ["priority", "ultrafast"] } },
])(
  "centers effort without a speed button when no tiers can be switched ($#)",
  async ({ speed }) => {
    await using screen = await render(<ModelControls trigger speed={speed} />, { router: false });
    await userEvent.click(screen.getByRole("button", { name: /Fusion.*Bypass Permissions/ }));
    const reset = page.getByRole("button", { name: "Reset to model default" });
    await expect.element(reset).toBeVisible();
    const popup = reset.element().closest("[data-effort-popup]")!;
    expect(popup.querySelectorAll("button")).toHaveLength(2);
    await expect.element(page.getByRole("button", { name: /Switch to/ })).not.toBeInTheDocument();
    const center = (element: Element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.x + bounds.width / 2;
    };
    expect(
      Math.abs(center(popup.querySelector("[data-effort-heading]")!) - center(popup)),
    ).toBeLessThan(1);
  },
);

it("previews a captured drag, commits once on release and syncs with the picker", async () => {
  await using screen = await render(<ModelControls trigger />, { router: false });
  const trigger = screen.getByRole("button", { name: /Fusion.*Bypass Permissions/ });
  expect(trigger.element().querySelector("[data-effort-tier]")?.textContent).toBe("Medium");
  expect(trigger.element().querySelector("[data-composer-effort-glyph]")).toBeNull();
  await userEvent.click(trigger);
  const slider = page.getByRole("slider", { name: "Thinking" });
  await expect.element(slider).toHaveFocus();
  const width = slider.element().getBoundingClientRect().width;
  await userEvent.hover(slider, { position: { x: 5, y: 15 } });
  await commands.pointerDown();
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await userEvent.hover(slider, { position: { x: width - 4, y: 15 } });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  expect(slider.element().closest("[data-effort-popup]")?.getAttribute("data-effort-tier")).toBe(
    "high",
  );
  expect(
    trigger.element().querySelector("[data-effort-tier]")?.getAttribute("data-effort-tier"),
  ).toBe("medium");
  expect(trigger.element().querySelector("[data-effort-tier]")?.textContent).toBe("Medium");
  await commands.pointerUp();
  await expect.element(slider).not.toBeInTheDocument();
  expect(trigger.element().querySelector("[data-effort-tier]")?.textContent).toBe("High");
  await userEvent.click(trigger);
  await userEvent.click(page.getByRole("button", { name: "Reset to model default" }));
  expect(trigger.element().querySelector("[data-effort-tier]")?.textContent).toBe("Medium");
});

it("supports keyboard adjustment, Escape and clicking anywhere on the rail", async () => {
  await using screen = await render(<ModelControls trigger />, { router: false });
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  const slider = page.getByRole("slider");
  await expect.element(slider).toHaveFocus();
  await userEvent.keyboard("{End}{ArrowLeft}{Home}{ArrowRight}{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.keyboard("{Escape}");
  await expect.element(slider).not.toBeInTheDocument();
  const high = screen.getByRole("button", { name: /Fusion.*Bypass Permissions/ });
  await userEvent.click(high);
  await userEvent.click(slider, { position: { x: 3, y: 16 } });
  await expect.element(slider).not.toBeInTheDocument();
  expect(
    screen
      .getByRole("button", { name: /Fusion.*Bypass Permissions/ })
      .element()
      .querySelector("[data-effort-tier]")?.textContent,
  ).toBe("Low");
});

function MeasuredControls() {
  const { attachControls, showEffort } = useRestingComposerControlsLayout(null, true);
  const traits = traitsInput([], () => {});
  return (
    <div
      ref={attachControls}
      className="relative flex min-w-0 items-center gap-0.5"
      style={{ width: 720 }}
    >
      <Basket traits={traits} show={showEffort} />
    </div>
  );
}

it("drops the suffix in narrow controls and restores it without a second trigger", async () => {
  await using screen = await render(<MeasuredControls />, { router: false });
  const picker = screen.getByRole("button", { name: /Fusion.*Bypass Permissions/ }).element();
  const controls = picker.parentElement!;
  const suffix = picker.querySelector<HTMLElement>("[data-composer-model-traits]")!;
  for (const width of [720, 70, 720]) {
    controls.style.width = width + "px";
    await expect
      .poll(() => getComputedStyle(suffix).visibility)
      .toBe(width === 70 ? "hidden" : "visible");
    expect(controls.scrollWidth).toBeLessThanOrEqual(controls.clientWidth);
    expect(controls.querySelectorAll("button")).toHaveLength(1);
  }
});

it("keeps Persistent off the rail and routes both shortcuts inside one popover", async () => {
  await using screen = await render(<ModelControls trigger persistent />);
  const trigger = screen.getByRole("button", { name: /Fusion.*Bypass Permissions/ });
  await trigger.click();
  const slider = page.getByRole("slider");
  await expect.element(slider).toHaveAttribute("aria-valuemax", "2");
  expect(slider.element().querySelectorAll("[data-effort-tick]")).toHaveLength(3);
  const infinity = page.getByRole("button", { name: "Persistent", exact: true });
  await infinity.click();
  await expect.element(infinity).toHaveAttribute("aria-pressed", "true");
  expect(trigger.element().querySelector("[data-effort-tier]")?.textContent).toBe("Persistent");
  await infinity.click();
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  const popup = slider.element().closest('[data-slot="popover-popup"]')!;
  await userEvent.click(popup.querySelector<HTMLButtonElement>("button[data-effort-model]")!);
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toHaveFocus();
  expect(popup.contains(search.element())).toBe(true);
  expect(popup.getBoundingClientRect().width).toBeLessThanOrEqual(320);
  expect(popup.querySelector("[data-model-picker-effort], [role=radio], [role=slider]")).toBeNull();
  await expect
    .element(page.getByRole("button", { name: "Session Mode: Bypass Permissions" }))
    .toBeVisible();
  await page.getByRole("button", { name: "Back to reasoning effort" }).click();
  await expect.element(slider).toHaveFocus();
  const button = trigger.element() as HTMLButtonElement;
  await act(() => {
    markOpenToPermissions(button);
    button.click();
  });
  await expect
    .element(page.getByRole("button", { name: "Permissions", exact: true }))
    .toHaveFocus();
  await act(() => {
    markOpenToEffort(button);
    button.click();
  });
  await expect.element(slider).toHaveFocus();
});
