import { expect, it, vi } from "vite-plus/test";
import "../index.css";
import { trackWindowMotion } from "./visibleAnimation";

it("pauses recurring motion on blur without blocking a dialog exit", () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const release = trackWindowMotion(window);
  const pulse = document.createElement("span");
  pulse.className = "motion-safe:animate-status-pulse";
  const dialog = document.createElement("div");
  dialog.style.animation = "fade-out 150ms linear";
  document.body.append(pulse, dialog);
  try {
    const state = () => getComputedStyle(pulse).animationPlayState;
    expect(state()).toBe("running");
    focus.mockReturnValue(false);
    window.dispatchEvent(new Event("blur"));
    expect(state()).toBe("paused");
    expect(getComputedStyle(dialog).animationPlayState).toBe("running");
    focus.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    expect(state()).toBe("running");
  } finally {
    release();
    focus.mockRestore();
    pulse.remove();
    dialog.remove();
  }
});
