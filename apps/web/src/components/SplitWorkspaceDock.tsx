import { useGT } from "gt-react";
import { ArrowLeftRightIcon, ArrowUpDownIcon, Columns2Icon, Rows2Icon, SquareIcon } from "lucide-react";
import {
  cloneElement,
  isValidElement,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../rightPanelLayout";
import type { RightPanelSurface } from "../rightPanelStore";
import type { RightPanelSurfaceContent } from "./chat/RightPanelSurfaceContent";
import {
  clampSplitRatio,
  resolveSplitPair,
  singleTabCompanion,
  splitBounds,
  SPLIT_DIVIDER_PX,
  type SplitAxis,
  type SplitPair,
} from "./splitWorkspace.logic";
import { useSplitLayout } from "./splitWorkspaceStore";
import { Button } from "./ui/button";

type SurfaceProps = ComponentProps<typeof RightPanelSurfaceContent>;

// The issue and PR list pages also use the tab strip, with unrelated children.
function surfaceElement(children: ReactNode) {
  return isValidElement<SurfaceProps>(children) && typeof children.type !== "string" &&
    "surface" in children.props && "threadRef" in children.props &&
    "activeSurfaceId" in children.props && "visible" in children.props
    ? children
    : null;
}

export function useSplitWorkspace(
  children: ReactNode,
  surfaces: readonly RightPanelSurface[],
  active: RightPanelSurface | undefined,
  scope: string | null,
  inline: boolean,
  openers: {
    diffAvailable: boolean;
    filesAvailable: boolean;
    onAddDiff: () => void;
    onAddFiles: () => void;
  },
) {
  const layout = useSplitLayout();
  const element = surfaceElement(children);
  const [size, setSize] = useState({ width: 0, height: 0, narrow: true });
  const [retained, setRetained] = useState<SplitPair | null>(null);
  const measure = (node: HTMLDivElement | null) => {
    if (!node) return;
    const narrowViewport = node.ownerDocument.defaultView?.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
    const update = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      const narrow = narrowViewport?.matches ?? true;
      setSize((old) => old.width === width && old.height === height && old.narrow === narrow
        ? old : { width, height, narrow });
    };
    update();
    const stop = observeResize(node, update);
    narrowViewport?.addEventListener("change", update);
    return () => {
      stop();
      narrowViewport?.removeEventListener("change", update);
    };
  };
  const candidate = inline && element ? resolveSplitPair(surfaces, active, scope, retained) : null;
  const companion = inline && element && active ? singleTabCompanion(surfaces, openers) : null;
  const pair = layout.mode !== "single" ? candidate : null;
  if (pair !== retained) setRetained(pair);
  const columns = splitBounds("columns", size.width, size.height);
  const rows = splitBounds("rows", size.width, size.height);
  const axis = !size.narrow && pair && layout.mode !== "single" && (layout.mode === "columns" ? columns : rows)
    ? layout.mode : null;
  const partner = axis ? surfaces.find((surface) => surface.id === pair?.partnerId) : undefined;
  const split = (mode: SplitAxis) => {
    if (companion && active) {
      // Opening the new tab also activates it. Keep the original pane in its mounted slot.
      setRetained({ scope, activeId: companion, partnerId: active.id, activeSlot: 1 });
      if (companion === "diff") openers.onAddDiff();
      else openers.onAddFiles();
    }
    layout.update({ mode });
  };
  return {
    measure, element, layout, axis, columns, rows, partner, companion, split,
    showControls: !size.narrow && (candidate !== null || companion !== null) && (columns !== null || rows !== null),
    activeSlot: pair?.activeSlot ?? 0,
  };
}

type Workspace = ReturnType<typeof useSplitWorkspace>;

export function SplitWorkspaceControls({ workspace }: { workspace: Workspace }) {
  const gt = useGT();
  const { layout, axis } = workspace;
  if (!workspace.showControls) return null;
  const panel = workspace.companion === "diff" ? gt`Diff` : workspace.companion === "files" ? gt`Files` : null;
  const actions = [
    { mode: "columns", label: panel ? gt`Split side by side with ${{ panel }}` : gt`Split side by side`, icon: Columns2Icon },
    { mode: "rows", label: panel ? gt`Split top and bottom with ${{ panel }}` : gt`Split top and bottom`, icon: Rows2Icon },
  ] as const;
  return (
    <div role="group" aria-label={gt`Split workspace`} className="flex shrink-0 items-center gap-0.5 border-s border-border/70 ps-1 [-webkit-app-region:no-drag]">
      {actions.map(({ mode, label, icon: Icon }) => (
        <Button
          key={mode}
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          disabled={!workspace[mode]}
          aria-label={label}
          title={label}
          aria-pressed={axis === mode}
          data-pressed={axis === mode ? "" : undefined}
          onClick={() => workspace.split(mode)}
        >
          <Icon aria-hidden />
        </Button>
      ))}
      {axis ? (
        <Button type="button" size="icon-xs" variant="ghost-muted"
          aria-label={gt`Swap panes`} title={gt`Swap panes`}
          onClick={() => layout.update({ swapped: !layout.swapped })}>
          {axis === "columns" ? <ArrowLeftRightIcon aria-hidden /> : <ArrowUpDownIcon aria-hidden />}
        </Button>
      ) : null}
      {layout.mode !== "single" ? (
        <Button type="button" size="icon-xs" variant="ghost-muted"
          aria-label={gt`Exit split view`} title={gt`Exit split view`}
          onClick={() => layout.update({ mode: "single", swapped: false })}>
          <SquareIcon aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

function releaseSplitDrag(node: HTMLDivElement | null) {
  const host = node?.parentElement;
  if (!host) return;
  // Changing axis or falling back to one tab can remove the separator before pointerup.
  return () => {
    host.style.removeProperty("--split-drag");
  };
}

function SplitDivider({ axis, ratio, bounds, onCommit }: {
  axis: SplitAxis;
  ratio: number;
  bounds: { min: number; max: number };
  onCommit: (value: number) => void;
}) {
  const gt = useGT();
  const columns = axis === "columns";
  const drag = useRef<{ id: number; origin: number; size: number; start: number; value: number } | null>(null);
  const finish = (node: HTMLDivElement, pointerId: number, commit: boolean) => {
    const current = drag.current;
    if (!current || current.id !== pointerId) return;
    drag.current = null;
    node.parentElement?.style.removeProperty("--split-drag");
    node.setAttribute("aria-valuenow", String(Math.round((commit ? current.value : ratio) * 100)));
    if (node.hasPointerCapture(pointerId)) node.releasePointerCapture(pointerId);
    if (commit && current.value !== current.start) onCommit(current.value);
  };
  return (
    <div
      ref={releaseSplitDrag}
      role="separator"
      tabIndex={0}
      aria-label={gt`Resize panes`}
      title={gt`Drag to resize. Double-click to split equally.`}
      aria-orientation={columns ? "vertical" : "horizontal"}
      aria-valuemin={Math.round(bounds.min * 100)}
      aria-valuemax={Math.round(bounds.max * 100)}
      aria-valuenow={Math.round(ratio * 100)}
      className={cn(
        "group/divider relative z-10 order-1 flex shrink-0 touch-none items-center justify-center bg-border/35 select-none hover:bg-primary/15 focus-visible:bg-primary/20 focus-visible:outline-none active:bg-primary/20",
        columns ? "cursor-col-resize" : "cursor-row-resize",
      )}
      style={{ flexBasis: SPLIT_DIVIDER_PX }}
      onDoubleClick={() => onCommit(0.5)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          event.stopPropagation();
          finish(event.currentTarget, drag.current.id, false);
          return;
        }
        const back = columns ? "ArrowLeft" : "ArrowUp";
        const forward = columns ? "ArrowRight" : "ArrowDown";
        const step = event.shiftKey ? 0.1 : 0.02;
        const value = event.key === back ? ratio - step : event.key === forward ? ratio + step
          : event.key === "Home" ? bounds.min : event.key === "End" ? bounds.max
          : event.key === "Enter" ? 0.5 : null;
        if (value === null) return;
        event.preventDefault();
        event.stopPropagation();
        onCommit(clampSplitRatio(value, bounds));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        const node = event.currentTarget;
        const rect = node.parentElement?.getBoundingClientRect();
        if (!rect) return;
        event.preventDefault();
        node.focus({ preventScroll: true });
        node.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          origin: columns ? event.clientX : event.clientY,
          size: (columns ? rect.width : rect.height) - SPLIT_DIVIDER_PX,
          start: ratio,
          value: ratio,
        };
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.id !== event.pointerId) return;
        const delta = (columns ? event.clientX : event.clientY) - current.origin;
        current.value = clampSplitRatio(current.start + delta / current.size, bounds);
        const node = event.currentTarget;
        node.parentElement?.style.setProperty("--split-drag", String(current.value));
        node.setAttribute("aria-valuenow", String(Math.round(current.value * 100)));
      }}
      onPointerUp={(event) => finish(event.currentTarget, event.pointerId, true)}
      onPointerCancel={(event) => finish(event.currentTarget, event.pointerId, false)}
      onLostPointerCapture={(event) => finish(event.currentTarget, event.pointerId, false)}
    >
      <span aria-hidden className={cn(
        "rounded-full bg-muted-foreground/45 group-hover/divider:bg-primary group-focus-visible/divider:bg-primary",
        columns ? "h-8 w-0.5" : "h-0.5 w-8",
      )} />
    </div>
  );
}

export function SplitWorkspaceDock({ workspace, active, onActivate, title, children }: {
  workspace: Workspace;
  active: RightPanelSurface | undefined;
  onActivate: (surface: RightPanelSurface) => void;
  title: (surface: RightPanelSurface) => string;
  children: ReactNode;
}) {
  const { element, layout, partner, axis, activeSlot } = workspace;
  const bounds = axis ? workspace[axis] : null;
  const ratio = axis && bounds ? clampSplitRatio(layout[axis], bounds) : 0.5;
  if (!active || !element) {
    return <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-right-panel-surface-content>{children}</div>;
  }
  const panes = activeSlot === 1 ? [partner, active] : [active, partner];
  return (
    <div
      ref={workspace.measure}
      data-split-workspace={axis ?? "single"}
      className={cn("flex min-h-0 min-w-0 flex-1", axis !== "columns" && "flex-col")}
      style={{ "--split-ratio": ratio } as CSSProperties}
    >
      {panes.map((surface, slot) => {
        if (!surface) return null;
        const focused = surface.id === active.id;
        const first = slot === (layout.swapped ? 1 : 0);
        const file = surface.kind === "file" || surface.kind === "files";
        const activate = () => {
          if (!focused && element.props.visible) onActivate(surface);
        };
        return (
          <div
            key={slot}
            data-right-panel-surface-content={focused ? "" : undefined}
            data-split-pane={axis ? surface.id : undefined}
            role={axis ? "region" : undefined}
            aria-label={axis ? title(surface) : undefined}
            className={cn(
              "relative flex min-h-0 min-w-0 flex-col",
              axis && first ? "order-0 shrink-0" : "order-2 flex-1",
              axis && "overflow-clip",
              axis && focused && "after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:z-10 after:h-px after:bg-ring/60",
            )}
            style={axis && first ? { flexBasis: `calc((100% - ${SPLIT_DIVIDER_PX}px) * var(--split-drag, var(--split-ratio)))` } : undefined}
            onPointerDownCapture={focused ? undefined : activate}
            onFocusCapture={focused ? undefined : activate}
          >
            {focused ? element : cloneElement(element, { surface, visible: element.props.visible && !file })}
          </div>
        );
      })}
      {axis && bounds ? (
        <SplitDivider
          key={axis}
          axis={axis}
          bounds={bounds}
          ratio={ratio}
          onCommit={(value) => layout.update(axis === "columns" ? { columns: value } : { rows: value })}
        />
      ) : null}
    </div>
  );
}
