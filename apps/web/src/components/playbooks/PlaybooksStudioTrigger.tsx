import { BookOpenIcon } from "lucide-react";
import { T } from "gt-react";
import { Button } from "../ui/button";
import { openPlaybooksStudioDialog, type PlaybooksStudioOptions } from "./playbooksStore";

export function PlaybooksStudioTrigger(props: PlaybooksStudioOptions & { disabled?: boolean }) {
  const { disabled, ...options } = props;
  return (
    <Button size="sm-multiline" variant="outline" disabled={disabled}
      onClick={() => openPlaybooksStudioDialog(options)}>
      <BookOpenIcon />
      {options.schedule ? <T>Schedule from a playbook</T> : <T>Open SOP playbooks</T>}
    </Button>
  );
}
