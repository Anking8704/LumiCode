import { useGT } from "gt-react";
import { ListOrderedIcon, PanelTopCloseIcon, PanelTopOpenIcon } from "lucide-react";
import { Popover, PopoverTrigger, PopoverPopup, PopoverClose } from "../ui/popover";
import type { TimelineMinimapItem } from "./timelineMinimapItems";
import { companionButton } from "./MiniCompanion";

export function ThreadOutline({
  items,
  compact,
  onToggle,
  onSelect,
}: {
  items: readonly TimelineMinimapItem[];
  compact: boolean;
  onToggle: () => void;
  onSelect: (item: TimelineMinimapItem) => void;
}) {
  const gt = useGT();
  const outline = gt`Question outline`;
  const toggle = compact ? gt`Show tool activity` : gt`Compact answers`;
  return (
    <div className="absolute top-1.5 right-[calc(var(--chat-lane-inset-end,0px)+1.25rem)] z-10 flex gap-0.5 rounded-xl border border-border/60 bg-background/80 p-0.5 shadow-sm backdrop-blur-lg">
      {items.length > 0 && (
        <Popover>
          <PopoverTrigger
            render={<button type="button" className={companionButton} />}
            aria-label={outline}
          >
            <ListOrderedIcon />
          </PopoverTrigger>
          <PopoverPopup align="end" padding="none" width="md">
            <div className="max-h-[min(50vh,var(--available-height))] overflow-y-auto p-1">
              {items.map((item, index) => (
                <PopoverClose
                  key={item.id}
                  onClick={() => onSelect(item)}
                  render={
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-accent"
                    />
                  }
                >
                  <span className="min-w-5 text-right text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <span className="truncate">{item.userText?.trim() || gt`Attachment`}</span>
                </PopoverClose>
              ))}
            </div>
          </PopoverPopup>
        </Popover>
      )}
      <button
        type="button"
        aria-label={toggle}
        aria-pressed={compact}
        className={companionButton}
        onClick={onToggle}
      >
        {compact ? <PanelTopOpenIcon /> : <PanelTopCloseIcon />}
      </button>
    </div>
  );
}
