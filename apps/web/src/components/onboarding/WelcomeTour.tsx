import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  BookmarkPlusIcon,
  ChevronRightIcon,
  ClipboardPasteIcon,
  MonitorIcon,
  NetworkIcon,
  PanelTopCloseIcon,
  QrCodeIcon,
  ScanSearchIcon,
  SmartphoneIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Kbd, KbdGroup } from "../ui/kbd";

function Feature({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex min-w-0 flex-col rounded-2xl bg-card/65 p-4 ring-1 ring-foreground/8 @2xl:p-5">
      <div className="mb-3 flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-primary [&_svg]:shrink-0">
        {children}
      </div>
      <h2 className="text-base font-semibold text-balance">{title}</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-pretty text-foreground/80">{description}</p>
    </li>
  );
}

export function WelcomeTour() {
  const gt = useGT();
  return (
    <section className="motion-safe:animate-step-in">
      <h1 className="text-2xl font-semibold tracking-tight text-balance">{gt`LumiCode in 15 seconds`}</h1>
      <ul className="mt-5 grid gap-3 wrap-anywhere @xl:grid-cols-2 @2xl:gap-4">
        <Feature
          title={gt`An 84 px window for approvals`}
          description={gt`Pin a slim bar above other windows. The amber badge gathers requests from all threads. Work through them and the bar folds back up.`}
        >
          <KbdGroup aria-label="Ctrl+Shift+M">
            {["Ctrl", "Shift", "M"].map((key) => (
              <Kbd variant="outline" key={key}>
                {key}
              </Kbd>
            ))}
          </KbdGroup>
          <ArrowRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-surface px-2.5 py-1 text-warning-foreground ring-1 ring-warning/20">
            <PanelTopCloseIcon aria-hidden className="size-3.5" />
            {gt`${{ count: 2 }} waiting for you`}
          </span>
        </Feature>
        <Feature
          title={gt`A second model checks the work`}
          description={gt`Split the work by specialty. When it’s done, ask another provider’s model for a read-only review, then bring the findings back to the original thread for fixes.`}
        >
          <NetworkIcon aria-hidden className="size-4" />
          {gt`Team`}
          <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <ScanSearchIcon aria-hidden className="size-4" />
          {gt`Independent review`}
        </Feature>
        <Feature
          title={gt`Paste to act, save rules across models`}
          description={gt`Paste an error, screenshot, diff or PR link for suggested actions. Hover over a message and save it as a rule that applies even when you switch models.`}
        >
          <ClipboardPasteIcon aria-hidden className="size-4" />
          <span className="rounded-full bg-primary/10 px-2.5 py-1">{gt`Find the cause`}</span>
          <span aria-hidden className="mx-1 h-3 w-px bg-foreground/20" />
          <BookmarkPlusIcon aria-hidden className="size-4" />
          {gt`Save as rule`}
        </Feature>
        <Feature
          title={gt`Connect Android and update in the app`}
          description={gt`Scan the QR code on the same LAN or Tailscale network to track progress, approve requests and view diffs. The desktop app verifies updates before installing them.`}
        >
          <MonitorIcon aria-hidden className="size-4" />
          {gt`Sharing & access`}
          <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <SmartphoneIcon aria-hidden className="size-4" />
          {gt`Pair phone`}
          <QrCodeIcon aria-hidden className="size-4" />
        </Feature>
      </ul>
    </section>
  );
}
