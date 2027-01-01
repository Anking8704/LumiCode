import { useGT } from "gt-react";
import { cn } from "~/lib/utils";

type UpdateTone = "available" | "downloading" | "downloaded" | "error" | "everything";

export function desktopUpdateSurface(status: UpdateTone) {
  return cn(
    "surface-glass rounded-xl border border-(--notice-accent)/60 bg-linear-to-br! from-(--notice-accent)/20 to-(--notice-accent)/4 text-foreground shadow-md shadow-(color:--notice-accent)/20 inset-shadow-2xs inset-shadow-(color:--glass-edge)",
    status === "downloaded"
      ? "[--notice-accent:var(--success)] [--notice-ink:var(--success-foreground)] [--notice-contrast:var(--background)]"
      : status === "error"
        ? "[--notice-accent:var(--warning)] [--notice-ink:var(--warning-foreground)] [--notice-contrast:var(--background)]"
        : "[--notice-accent:var(--fv-glow,var(--primary))] [--notice-ink:var(--fv-start,var(--primary))] [--notice-contrast:var(--fv-ink,var(--primary-foreground))]",
  );
}

export function DesktopUpdateProgress({ percent }: { readonly percent: number | null }) {
  const gt = useGT();
  return (
    <span
      role="progressbar"
      aria-label={gt`Downloading update`}
      aria-valuenow={percent ?? undefined}
      className="block h-1.5 w-full overflow-hidden rounded-full bg-(--notice-ink)/15"
    >
      <span
        className={cn(
          "block h-full origin-left rounded-full bg-(--notice-ink) motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out",
          percent === null &&
            "bg-(--notice-ink)/40 motion-safe:animate-pulse [animation-iteration-count:2]!",
        )}
        style={percent === null ? undefined : { transform: `scaleX(${percent / 100})` }}
      />
    </span>
  );
}
