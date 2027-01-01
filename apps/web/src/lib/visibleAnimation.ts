import { getDocumentActivity, subscribeDocumentActivity } from "./documentActivity";

export function trackWindowMotion(view: Window) {
  const root = view.document.documentElement;
  const update = () => {
    const { visible, focused } = getDocumentActivity(view);
    root.toggleAttribute("data-render-paused", !visible || !focused);
  };
  const release = subscribeDocumentActivity(update, view);
  update();
  return () => {
    release();
    root.removeAttribute("data-render-paused");
  };
}

interface ObservedAnimation {
  element: HTMLElement | SVGElement;
  intersecting: boolean;
}

const observers = new WeakMap<Window, ReturnType<typeof createObserver>>();

function createObserver(view: Window & typeof globalThis) {
  const animations = new Map<Element, ObservedAnimation>();
  const reducedMotion = view.matchMedia("(prefers-reduced-motion: reduce)");
  const updateAnimation = (animation: ObservedAnimation) => {
    const { visible, focused } = getDocumentActivity(view);
    const running = animation.intersecting && visible && focused && !reducedMotion.matches;
    animation.element.style.setProperty(
      "--visible-animation-state",
      running ? "running" : "paused",
    );
    animation.element.style.setProperty(
      "--visible-animation-will-change",
      running ? "transform" : "auto",
    );
  };
  const updateAnimations = () => {
    for (const animation of animations.values()) updateAnimation(animation);
  };
  reducedMotion.addEventListener("change", updateAnimations);
  const release = subscribeDocumentActivity(updateAnimations, view);
  const observer = new view.IntersectionObserver((entries) => {
    for (const entry of entries) {
      const animation = animations.get(entry.target);
      if (!animation) continue;
      animation.intersecting = entry.isIntersecting;
      updateAnimation(animation);
    }
  });
  return {
    animations,
    observer,
    close() {
      observer.disconnect();
      reducedMotion.removeEventListener("change", updateAnimations);
      release();
      observers.delete(view);
    },
  };
}

export function observeVisibleAnimation(element: HTMLElement | SVGElement | null) {
  if (element === null) return;
  element.style.setProperty("--visible-animation-state", "paused");
  element.style.setProperty("--visible-animation-will-change", "auto");
  const view = element.ownerDocument.defaultView;
  if (!view || !view.IntersectionObserver) return;
  let owner = observers.get(view);
  if (!owner) observers.set(view, (owner = createObserver(view)));
  const { animations, observer, close } = owner;
  const animation = { element, intersecting: false };
  animations.set(element, animation);
  observer.observe(element);

  return () => {
    if (animations.get(element) !== animation) return;
    animations.delete(element);
    observer.unobserve(element);
    element.style.setProperty("--visible-animation-state", "paused");
    element.style.setProperty("--visible-animation-will-change", "auto");
    if (animations.size === 0) close();
  };
}
