import { weekdayShortLabel } from "@t3tools/client-runtime/weekday-label";
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import {
  normalizePerkSchedule,
  type CustomProviderPerkInput,
  type ProviderPerkCycleKind,
  type ProviderPerkSchedule,
} from "@t3tools/shared/providerPerks";
import { T, useGT, useLocale } from "gt-react";
import {
  ArrowLeftIcon,
  EyeIcon,
  EyeOffIcon,
  FolderOpenIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState, type RefObject } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { ProviderPerkAutomation } from "./ProviderPerkAutomation";
import {
  createPerkDraft,
  deleteCustomPerk,
  formatPerkOffset,
  perkText,
  previewPerkDraft,
  savePerkDraft,
  updatePerkStatus,
  validatePerkDraft,
  type PerkDraft,
  type PerkFilter,
  type ProviderPerksState,
} from "./providerPerks.logic";
import { closeProviderPerksDialog } from "./providerPerksDialog";

interface EditorProps {
  readonly id: string;
  readonly adding: boolean;
  readonly focusClient: boolean;
  readonly state: ProviderPerksState;
  readonly nowMs: number;
  readonly detectedPath: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly preferredProject: ScopedProjectRef | null;
  readonly save: (change: (latest: ProviderPerksState) => ProviderPerksState) => boolean;
  readonly onBack: (filter?: PerkFilter) => void;
}

interface FieldProps {
  readonly draft: PerkDraft;
  readonly update: (patch: Partial<PerkDraft>) => void;
  readonly errors: ReturnType<typeof validatePerkDraft>;
}

export function ProviderPerkEditor({
  id,
  adding,
  focusClient,
  state,
  nowMs,
  detectedPath,
  environmentId,
  preferredProject,
  save,
  onBack,
}: EditorProps) {
  const gt = useGT();
  const language = useLocale().startsWith("zh") ? "zh" : "en";
  const [draft, setDraft] = useState(() => createPerkDraft(state, id));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const clientInput = useRef<HTMLInputElement>(null);
  const errors = validatePerkDraft(draft);
  const perk = previewPerkDraft(draft, detectedPath, nowMs);
  const name = perkText(perk.definition, language).name;
  const hidden = state.configs[id]?.hidden === true;
  const savedCustom = state.customPerks.find((item) => item.id === id);
  const isNew = adding && !savedCustom;
  const canSave = errors.valid && !busy;

  function update(patch: Partial<PerkDraft>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setDirty(true);
  }

  function savePerk() {
    if (!canSave || !save((latest) => savePerkDraft(latest, draft))) return false;
    setDirty(false);
    return true;
  }

  function finish() {
    if (!savePerk()) return;
    onBack(adding ? "custom" : undefined);
    toastManager.add({ type: "success", title: gt`Perk saved` });
  }

  async function leave(close: boolean) {
    if (busy) return;
    if (dirty) {
      const message = gt`Discard unsaved changes to this perk?`;
      const confirmed =
        (await requestConfirmDialog(message, { variant: "destructive" })) ??
        window.confirm(message);
      if (!confirmed) return;
    }
    if (close) closeProviderPerksDialog();
    else onBack(adding && savedCustom ? "custom" : undefined);
  }

  async function remove() {
    if (!savedCustom || busy) return;
    const message = gt`Delete “${{ name: savedCustom.name }}” and its reminder? Saved playbooks and scheduled tasks will remain.`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (confirmed && save((latest) => deleteCustomPerk(latest, id))) {
      onBack("all");
      toastManager.add({ type: "success", title: gt`Custom perk deleted` });
    }
  }

  function toggleVisibility() {
    if (busy || (dirty && !errors.valid)) return;
    if (
      save((latest) =>
        updatePerkStatus(dirty ? savePerkDraft(latest, draft) : latest, id, { hidden: !hidden }),
      )
    ) {
      onBack("all");
      toastManager.add({ type: "success", title: hidden ? gt`Perk restored` : gt`Perk hidden` });
    }
  }

  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) void leave(true);
      }}
    >
      <DialogPopup
        className="h-[min(86dvh,52rem)] max-w-3xl max-sm:h-full"
        showCloseButton={!busy}
        {...(focusClient
          ? { initialFocus: clientInput }
          : isNew
            ? { initialFocus: nameInput }
            : {})}
      >
        <DialogHeader>
          <div className="flex items-start gap-3 pe-7">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={gt`Back to perks`}
              disabled={busy}
              onClick={() => void leave(false)}
            >
              <ArrowLeftIcon />
            </Button>
            <div className="min-w-0 space-y-1">
              <DialogTitle>
                {isNew ? gt`Add custom perk` : gt`Perk settings & automation`}
              </DialogTitle>
              <DialogDescription>
                <span className="block truncate" title={name}>
                  {isNew
                    ? gt`Choose how to claim it and when it refreshes.`
                    : name || savedCustom?.name}
                </span>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogPanel>
          <div className="min-w-0 divide-y divide-border/75 [&>section]:py-5 [&>section:first-child]:pt-2">
            {draft.custom && (
              <CustomFields draft={draft} update={update} errors={errors} nameInput={nameInput} />
            )}
            <CycleFields
              draft={draft}
              errors={errors}
              update={update}
              defaultSchedule={draft.custom ? null : perk.definition.defaultSchedule}
            />
            <ClaimFields
              draft={draft}
              errors={errors}
              update={update}
              defaultUrl={draft.custom ? null : perk.definition.webUrl}
              detectedPath={detectedPath}
              clientInput={clientInput}
              busy={busy}
              setBusy={setBusy}
            />
            <ProviderPerkAutomation
              perk={perk}
              draft={draft}
              environmentId={environmentId}
              preferredProject={preferredProject}
              update={update}
              valid={errors.valid}
              busy={busy}
              setBusy={setBusy}
              savePerk={savePerk}
            />
            {!isNew && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-4">
                {draft.custom ? (
                  <Button
                    size="sm-multiline"
                    variant="ghost-destructive"
                    disabled={busy}
                    onClick={() => void remove()}
                  >
                    <Trash2Icon />
                    <T>Delete custom perk</T>
                  </Button>
                ) : (
                  <Button
                    size="sm-multiline"
                    variant="ghost-muted"
                    disabled={busy || (dirty && !errors.valid)}
                    onClick={toggleVisibility}
                  >
                    {hidden ? <EyeIcon /> : <EyeOffIcon />}
                    {dirty
                      ? hidden
                        ? gt`Save and show perk`
                        : gt`Save and hide perk`
                      : hidden
                        ? gt`Show perk`
                        : gt`Hide perk`}
                  </Button>
                )}
                <span className="text-xs text-muted-foreground">
                  <T>Existing scheduled tasks stay unchanged.</T>
                </span>
              </div>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          {!errors.valid && (dirty || !isNew) && (
            <span role="status" className="me-auto self-center text-sm text-destructive-foreground">
              {errors.missingName
                ? gt`Enter a name.`
                : errors.invalidUrl
                  ? gt`Enter a valid HTTPS URL.`
                  : gt`Check the reset time and day.`}
            </span>
          )}
          <Button variant="ghost-muted" disabled={busy} onClick={() => void leave(false)}>
            <T>Cancel</T>
          </Button>
          <Button disabled={!canSave} onClick={finish}>
            {isNew ? gt`Add perk` : gt`Save changes`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function CustomFields({
  draft,
  update,
  errors,
  nameInput,
}: FieldProps & {
  readonly nameInput: RefObject<HTMLInputElement | null>;
}) {
  const gt = useGT();
  const { custom } = draft;
  if (!custom) return null;
  const modes = {
    web: gt`Website`,
    "desktop-client": gt`Desktop client`,
    hybrid: gt`Client + web`,
  };
  return (
    <section aria-labelledby="perk-details" className="min-w-0 space-y-4">
      <h3 className="text-base font-semibold" id="perk-details">
        <T>Perk details</T>
      </h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="perk-name">
            <T>Perk name</T>
          </Label>
          <Input
            id="perk-name"
            ref={nameInput}
            required
            value={custom.name}
            aria-invalid={errors.missingName && custom.name !== ""}
            onChange={(event) => update({ custom: { ...custom, name: event.target.value } })}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="perk-vendor">
            <T>Provider or note</T>
          </Label>
          <Input
            id="perk-vendor"
            value={custom.vendor}
            onChange={(event) => update({ custom: { ...custom, vendor: event.target.value } })}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="perk-mode">
            <T>Claim method</T>
          </Label>
          <Select<CustomProviderPerkInput["mode"]>
            value={custom.mode}
            onValueChange={(mode) => {
              if (mode)
                update({
                  custom: { ...custom, mode },
                  closeClientAfterClaim:
                    mode !== "web" && (custom.mode === "web" || draft.closeClientAfterClaim),
                });
            }}
          >
            <SelectTrigger id="perk-mode">
              <SelectValue>{modes[custom.mode]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {Object.entries(modes).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="perk-reward">
            <T>Reward</T>
          </Label>
          <Input
            id="perk-reward"
            value={custom.rewardSummary}
            onChange={(event) =>
              update({ custom: { ...custom, rewardSummary: event.target.value } })
            }
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="perk-guide">
          <T>Claim steps</T>
        </Label>
        <Textarea
          id="perk-guide"
          rows={2}
          value={custom.claimGuide}
          onChange={(event) => update({ custom: { ...custom, claimGuide: event.target.value } })}
        />
      </div>
    </section>
  );
}

function CycleFields({
  draft,
  update,
  errors,
  defaultSchedule,
}: FieldProps & {
  readonly defaultSchedule: ProviderPerkSchedule | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { schedule } = draft;
  const manual = schedule.kind === "manual";
  const cycles = {
    daily: gt`Daily`,
    weekly: gt`Weekly`,
    monthly: gt`Monthly`,
    manual: gt`Manual only`,
  };
  const time = errors.invalidTime
    ? ""
    : [schedule.resetHour, schedule.resetMinute]
        .map((value) => String(value).padStart(2, "0"))
        .join(":");
  const zone =
    schedule.timezoneOffsetMinutes === undefined
      ? gt`Local time`
      : formatPerkOffset(schedule.timezoneOffsetMinutes);
  return (
    <section aria-labelledby="perk-cycle" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="perk-cycle" className="text-base font-semibold">{gt`Reminders & resets`}</h3>
        {defaultSchedule && (
          <Button
            size="xs-multiline"
            variant="ghost-muted"
            onClick={() => update({ schedule: defaultSchedule })}
          >
            <RotateCcwIcon />
            <T>Restore reset schedule</T>
          </Button>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1">
          <Label htmlFor="perk-reminder">
            <T>Remind me when a claim is due</T>
          </Label>
          <p id="perk-reminder-help" className="text-sm text-muted-foreground">
            {manual
              ? gt`Choose a recurring reset to enable reminders.`
              : gt`Unclaimed perks appear in the due count on Usage and Providers.`}
          </p>
        </div>
        <Switch
          id="perk-reminder"
          aria-describedby="perk-reminder-help"
          disabled={manual}
          checked={!manual && draft.reminderEnabled}
          onCheckedChange={(checked) => update({ reminderEnabled: checked })}
        />
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="perk-repeat">
            <T>Reset cycle</T>
          </Label>
          <Select<ProviderPerkCycleKind>
            value={schedule.kind}
            onValueChange={(kind) => {
              if (kind) update({ schedule: normalizePerkSchedule({ ...schedule, kind }) });
            }}
          >
            <SelectTrigger id="perk-repeat">
              <SelectValue>{cycles[schedule.kind]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {Object.entries(cycles).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        {!manual && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="perk-time">
              <T>Reset time</T>
            </Label>
            <Input
              id="perk-time"
              type="time"
              required
              aria-invalid={errors.invalidTime}
              aria-describedby="perk-zone"
              value={time}
              onChange={(event) => {
                const [hour, minute] = event.target.value.split(":");
                update({
                  schedule: { ...schedule, resetHour: Number(hour), resetMinute: Number(minute) },
                });
              }}
            />
            <p className="text-xs text-muted-foreground" id="perk-zone">
              {zone}
            </p>
          </div>
        )}
        {schedule.kind === "weekly" && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="perk-weekday">
              <T>Weekday</T>
            </Label>
            <Select
              value={String(schedule.resetWeekday ?? 1)}
              onValueChange={(value) => {
                if (value !== null)
                  update({ schedule: { ...schedule, resetWeekday: Number(value) } });
              }}
            >
              <SelectTrigger id="perk-weekday">
                <SelectValue>{weekdayShortLabel(schedule.resetWeekday ?? 1, locale)}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                  <SelectItem key={day} value={String(day)}>
                    {weekdayShortLabel(day, locale)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        {schedule.kind === "monthly" && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="perk-monthday">
              <T>Day of month</T>
            </Label>
            <Input
              id="perk-monthday"
              type="number"
              min={1}
              max={28}
              step={1}
              required
              aria-invalid={errors.invalidDay}
              aria-describedby="perk-day-help"
              value={schedule.resetDayOfMonth || ""}
              onChange={(event) =>
                update({ schedule: { ...schedule, resetDayOfMonth: Number(event.target.value) } })
              }
            />
            <p className="text-xs text-muted-foreground" id="perk-day-help">
              <T>Choose a day from 1 to 28.</T>
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function ClaimFields({
  draft,
  update,
  errors,
  defaultUrl,
  detectedPath,
  clientInput,
  busy,
  setBusy,
}: FieldProps & {
  readonly defaultUrl: string | null;
  readonly detectedPath: string | null;
  readonly clientInput: RefObject<HTMLInputElement | null>;
  readonly busy: boolean;
  readonly setBusy: (value: boolean) => void;
}) {
  const gt = useGT();
  const bridge = window.desktopBridge?.providerPerks;

  async function browse() {
    if (!bridge || busy) return;
    setBusy(true);
    try {
      const path = await bridge.pickClientExecutable(
        draft.clientPath.trim() || detectedPath || undefined,
      );
      if (path) update({ clientPath: path });
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Couldn’t open the program picker. Enter the path manually.`,
      });
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="perk-destinations" className="min-w-0 space-y-4">
      <h3 className="text-base font-semibold" id="perk-destinations">
        <T>Where to claim</T>
      </h3>
      {draft.custom?.mode !== "desktop-client" && (
        <div className="space-y-1.5">
          <Label htmlFor="perk-portal">
            <T>HTTPS portal URL</T>
          </Label>
          <Input
            id="perk-portal"
            type="url"
            required={Boolean(draft.custom)}
            value={draft.webUrl}
            placeholder={defaultUrl ?? "https://"}
            aria-invalid={errors.invalidUrl && draft.webUrl !== ""}
            aria-describedby="perk-portal-help"
            spellCheck={false}
            onChange={(event) => update({ webUrl: event.target.value })}
          />
          <p id="perk-portal-help" className="text-xs text-muted-foreground wrap-anywhere">
            {errors.invalidUrl && draft.webUrl ? (
              <span role="alert" className="text-destructive-foreground">
                <T>Use a valid HTTPS address without an embedded username or password.</T>
              </span>
            ) : defaultUrl ? (
              gt`Leave blank to use ${{ url: defaultUrl }}`
            ) : (
              gt`Use a trusted HTTPS page without credentials.`
            )}
          </p>
        </div>
      )}
      {draft.custom?.mode !== "web" && (
        <div className="min-w-0 space-y-2">
          <Label htmlFor="perk-client">
            <T>Client program path</T>
          </Label>
          <Input
            id="perk-client"
            ref={clientInput}
            value={draft.clientPath}
            font="mono"
            spellCheck={false}
            placeholder={detectedPath ?? gt`Full path to the desktop client`}
            aria-describedby="perk-client-help"
            onChange={(event) => update({ clientPath: event.target.value })}
          />
          <p id="perk-client-help" className="text-xs text-muted-foreground wrap-anywhere">
            {!bridge
              ? gt`Only LumiCode desktop can browse for and launch local programs.`
              : detectedPath
                ? gt`Detected ${{ path: detectedPath }}`
                : gt`Select a trusted program or enter its full path.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {bridge && (
              <Button
                size="sm-multiline"
                variant="outline"
                disabled={busy}
                onClick={() => void browse()}
              >
                <FolderOpenIcon />
                <T>Browse for program…</T>
              </Button>
            )}
            <Button
              size="sm-multiline"
              variant="ghost-muted"
              disabled={!draft.clientPath || busy}
              onClick={() => update({ clientPath: "" })}
            >
              <RotateCcwIcon />
              {draft.custom ? gt`Clear path` : gt`Restore auto-detection`}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
