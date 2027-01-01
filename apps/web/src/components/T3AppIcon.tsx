import { cn } from "../lib/utils";

export function T3AppIcon(props: { readonly className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block shrink-0 bg-contain bg-center bg-no-repeat", props.className)}
      style={{ backgroundImage: "var(--app-brand-icon, url('/brand/frostveil.svg'))" }}
    />
  );
}

export function LumiBrandMark() {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm leading-none tracking-tight">
      <T3AppIcon className="size-5" />
      <span className="font-semibold">
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
        {"Lumi"}
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
        <span className="font-medium opacity-80">Code</span>
      </span>
    </span>
  );
}
