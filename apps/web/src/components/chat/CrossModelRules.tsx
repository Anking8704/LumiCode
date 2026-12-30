import {
  USER_RULE_TEXT_LIMIT,
  type EnvironmentId,
  type ScopedThreadRef,
  type UserRuleScope,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BookmarkPlusIcon, BookmarkIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import {
  resolveActiveUserRules,
  ruleScopes,
  rulesKey,
  SavedRules,
  trimRule,
  type RuleTarget,
  type SavedRule,
} from "../../lib/crossModelRules";
import { randomUUID } from "../../lib/utils";
import { useProject, useProjects, useThreadWorkspace } from "../../state/entities";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectTrigger, SelectValue, SelectItem, SelectPopup } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

function ScopePicker({
  value,
  target,
  onChange,
}: {
  value: UserRuleScope | "all";
  target?: RuleTarget;
  onChange: (scope: UserRuleScope | "all") => void;
}) {
  const gt = useGT();
  const names = {
    directory: gt`This directory`,
    project: gt`This project`,
    global: gt`Global`,
    all: gt`All`,
  };
  const scopes = target ? ruleScopes : ["all" as const, ...ruleScopes];
  return (
    <div className="flex min-w-0 flex-wrap gap-0.5 rounded-xl bg-muted/70 p-1">
      {scopes.map((scope) => (
        <button
          type="button"
          key={scope}
          aria-pressed={value === scope}
          disabled={
            !!target &&
            ((scope === "project" && !target.projectId) || (scope === "directory" && !target.cwd))
          }
          onClick={() => onChange(scope)}
          className="min-h-7 flex-auto rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-45 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
        >
          {names[scope]}
        </button>
      ))}
    </div>
  );
}

function RuleEditor({
  target,
  initialText,
  rule,
  onDone,
}: {
  target: RuleTarget;
  initialText?: string;
  rule?: SavedRule;
  onDone: () => void;
}) {
  const gt = useGT();
  const [, save] = useLocalStorage(rulesKey(target.environmentId), [], SavedRules);
  const [text, setText] = useState(rule?.text ?? trimRule(initialText ?? ""));
  const [scope, setScope] = useState<UserRuleScope>(
    rule?.scope ?? (target.projectId ? "project" : "global"),
  );
  const projectId = rule?.projectId ?? target.projectId ?? null;
  const cwd = rule?.cwd ?? target.cwd ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-rule-editor="">
      <ScopePicker
        value={scope}
        target={{ ...target, projectId, cwd }}
        onChange={(value) => {
          if (value !== "all") setScope(value);
        }}
      />
      <Textarea
        aria-label={gt`Rule`}
        rows={3}
        maxLength={USER_RULE_TEXT_LIMIT}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
      />
      {scope === "directory" && (
        <div className="wrap-anywhere text-xs text-muted-foreground">{cwd}</div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <span className="me-auto text-xs tabular-nums text-muted-foreground">
          {text.length}/{USER_RULE_TEXT_LIMIT}
        </span>
        <Button type="button" size="xs" variant="ghost" onClick={onDone}>{gt`Cancel`}</Button>
        <Button
          type="button"
          size="xs"
          disabled={!text.trim()}
          onClick={() => {
            const item: SavedRule = {
              id: rule?.id ?? randomUUID(),
              scope,
              text: trimRule(text),
              createdAt: rule?.createdAt ?? new Date().toISOString(),
              enabled: rule?.enabled ?? true,
              ...(scope === "project" && projectId ? { projectId } : {}),
              ...(scope === "directory" && cwd ? { cwd } : {}),
            };
            save((list) =>
              rule
                ? list.map((existing) => (existing.id === item.id ? item : existing))
                : [item, ...list],
            );
            onDone();
          }}
        >{gt`Save`}</Button>
      </div>
    </div>
  );
}

function MessageRuleEditor({
  threadRef,
  text,
  onDone,
}: {
  threadRef: ScopedThreadRef;
  text: string;
  onDone: () => void;
}) {
  const workspace = useThreadWorkspace(threadRef);
  const project = useProject(
    workspace ? { environmentId: threadRef.environmentId, projectId: workspace.projectId } : null,
  );
  return (
    <RuleEditor
      target={{
        environmentId: threadRef.environmentId,
        projectId: workspace?.projectId ?? null,
        cwd: workspace?.worktreePath ?? project?.workspaceRoot ?? null,
      }}
      initialText={text}
      onDone={onDone}
    />
  );
}

export function RememberRule({ threadRef, text }: { threadRef: ScopedThreadRef; text: string }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const title = gt`Save as rule`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button type="button" size="icon-xs" variant="ghost-muted" aria-label={title} />}
      >
        <BookmarkPlusIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" side="top" width="md" padding="compact">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <BookmarkIcon className="size-4 text-primary" />
          {title}
        </div>
        <MessageRuleEditor threadRef={threadRef} text={text} onDone={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

export function CrossModelRules({
  environmentId,
  projectId,
  cwd,
  settings = false,
}: {
  environmentId: EnvironmentId;
  projectId?: string | null;
  cwd?: string | null;
  settings?: boolean;
}) {
  const gt = useGT();
  const [rules, save] = useLocalStorage(rulesKey(environmentId), [], SavedRules);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const [selected, setSelected] = useState<string | null>(null);
  const project =
    projects.find((project) => project.id === (selected ?? projectId)) ??
    (settings ? projects[0] : undefined);
  const target = {
    environmentId,
    projectId: project?.id ?? projectId ?? null,
    cwd: cwd ?? project?.workspaceRoot ?? null,
  };
  const [filter, setFilter] = useState<UserRuleScope | "all">("all");
  const [editing, setEditing] = useState<string | null>(null);
  const count = resolveActiveUserRules({ ...target, rules }).length;
  const list = rules.filter((rule) => filter === "all" || filter === rule.scope);
  const labels = { project: gt`Project`, directory: gt`Directory`, global: gt`Global` };
  return (
    <section className="flex min-w-0 flex-col gap-3" data-cross-model-rules="">
      <div className="flex flex-wrap items-center gap-2">
        {!settings && (
          <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
            <BookmarkIcon className="size-4 shrink-0 text-primary" />
            {gt`Cross-model rules`}
          </h3>
        )}
        <span className="me-auto text-xs tabular-nums text-muted-foreground">{gt`${{ count }} active`}</span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => {
            setFilter("all");
            setEditing("new");
          }}
        >
          <PlusIcon />
          {gt`Add rule`}
        </Button>
      </div>
      {settings && project && (
        <Select
          value={project.id as string}
          onValueChange={(value) => {
            setSelected(value);
            setEditing(null);
          }}
        >
          <SelectTrigger aria-label={gt`Project`} size="sm">
            <SelectValue>{project.title}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
      {editing === "new" && <RuleEditor target={target} onDone={() => setEditing(null)} />}
      {!!rules.length && (
        <ScopePicker
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setEditing(null);
          }}
        />
      )}
      {!list.length && !editing && (
        <p className="text-xs text-muted-foreground">{gt`No rules yet`}</p>
      )}
      {!!list.length && (
        <ul className="max-h-72 divide-y overflow-y-auto overscroll-contain">
          {list.map((rule) => {
            const location =
              rule.cwd ?? projects.find((p) => p.id === rule.projectId)?.title ?? rule.projectId;
            return (
              <li key={rule.id} className="py-2.5">
                {editing === rule.id ? (
                  <RuleEditor target={target} rule={rule} onDone={() => setEditing(null)} />
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-24 flex-1">
                      <div className="wrap-anywhere text-xs text-muted-foreground">
                        {labels[rule.scope]}
                        {location && " · " + location}
                      </div>
                      <p
                        className="mt-0.5 text-sm whitespace-pre-wrap wrap-anywhere data-[enabled=false]:text-muted-foreground"
                        data-enabled={rule.enabled}
                      >
                        {rule.text}
                      </p>
                    </div>
                    <div className="ms-auto flex items-center gap-1">
                      <Switch
                        checked={rule.enabled}
                        aria-label={rule.text}
                        onCheckedChange={(enabled) =>
                          save((list) =>
                            list.map((r) => (r.id === rule.id ? { ...r, enabled } : r)),
                          )
                        }
                      />
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`Edit`}
                        onClick={() => setEditing(rule.id)}
                      >
                        <PencilIcon />
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost-destructive"
                        aria-label={gt`Delete`}
                        onClick={() => save((list) => list.filter((r) => r.id !== rule.id))}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
