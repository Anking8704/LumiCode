import type { RightPanelSurface } from "../rightPanelStore";

export type SplitMode = "single" | "columns" | "rows";
export type SplitAxis = Exclude<SplitMode, "single">;
export const SPLIT_DIVIDER_PX = 8;

export interface SplitPair {
  readonly scope: string | null;
  readonly activeId: string;
  readonly partnerId: string;
  readonly activeSlot: 0 | 1;
}

export function splitBounds(axis: SplitAxis, width: number, height: number) {
  const columns = axis === "columns";
  const available = (columns ? width : height) - SPLIT_DIVIDER_PX;
  const minimum = columns ? 244 : 168;
  if (width < 340 || height < 200 || available < 2 * minimum) return null;
  const min = Math.max(0.2, minimum / available);
  return { min, max: 1 - min };
}

export function clampSplitRatio(value: number, bounds = { min: 0.2, max: 0.8 }) {
  return Number.isFinite(value) ? Math.max(bounds.min, Math.min(bounds.max, value)) : 0.5;
}

// Chat editors own a single composer and the browser action bus targets one preview per window.
function canDock(surface: RightPanelSurface) {
  return surface.kind !== "thread" && surface.kind !== "linked-thread" && surface.kind !== "workflow-run";
}

// One-click splits only open an existing read-only view. Opening a terminal or a
// browser session remains an explicit action in the add menu.
export function singleTabCompanion(
  surfaces: readonly RightPanelSurface[],
  available: { diffAvailable: boolean; filesAvailable: boolean },
): "diff" | "files" | null {
  const only = surfaces[0];
  if (surfaces.length !== 1 || !only || !canDock(only)) return null;
  if (only.kind !== "diff" && available.diffAvailable) return "diff";
  if (only.kind !== "files" && available.filesAvailable) return "files";
  return null;
}

export function resolveSplitPair(
  surfaces: readonly RightPanelSurface[],
  active: RightPanelSurface | undefined,
  scope: string | null,
  previous: SplitPair | null,
): SplitPair | null {
  if (!active || !canDock(active)) return null;
  const compatible = (surface: RightPanelSurface) =>
    surface.id !== active.id && canDock(surface) &&
    !(surface.kind === active.kind && (surface.kind === "preview" || surface.kind === "terminal"));
  const retained = previous?.scope === scope ? previous : null;
  const switched = retained !== null && retained.partnerId === active.id;
  const partnerId = switched ? retained.activeId : retained?.partnerId;
  const partner =
    surfaces.find((surface) => surface.id === partnerId && compatible(surface)) ??
    surfaces.find((surface) => surface.kind === "diff" && compatible(surface)) ??
    surfaces.find((surface) => surface.kind === "preview" && compatible(surface)) ??
    surfaces.find(compatible);
  if (!partner) return null;
  if (retained && retained.activeId === active.id && retained.partnerId === partner.id) return retained;
  return {
    scope,
    activeId: active.id,
    partnerId: partner.id,
    activeSlot: switched ? (retained.activeSlot === 0 ? 1 : 0) : retained?.activeSlot ?? 0,
  };
}
