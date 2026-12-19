import { Component, inject, signal, computed, OnInit, DestroyRef, ChangeDetectorRef } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule, ReactiveFormsModule, FormBuilder, Validators } from "@angular/forms";
import { MatAutocompleteModule } from "@angular/material/autocomplete";
import { MatButtonModule } from "@angular/material/button";
import { MatCheckboxModule } from "@angular/material/checkbox";
import { MatExpansionModule } from "@angular/material/expansion";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from "@angular/material/dialog";
import { MatIconModule } from "@angular/material/icon";
import { MatSelectModule } from "@angular/material/select";
import { MatTooltipModule } from "@angular/material/tooltip";
import { ServiceConfig, ServiceRestart, SERVICE_RESTART_VALUES, ServiceType } from "../../../models/service";
import { SystemService } from "../../../services/system.service";
import { GpuService } from "../../../services/gpu.service";
import { Gpu } from "../../../models/gpu";
import { buildRunAsLabels } from "../../../utils/run-as-fields";
import { syncDisabledControls } from "../../../utils/disabled-controls";
import { uniqueServiceName } from "../../../utils/service-name";
import { findFlag } from "../llama-server-dialog/flag-parsing";
import { FileAutocompleteComponent } from "../../shared/file-autocomplete/file-autocomplete.component";
import { parseContextSize, formatContextSize, CONTEXT_PRESETS } from "../../../utils/context-size";
import { of, catchError } from "rxjs";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";

export interface StrataQwen4a3bDialogData {
  /** Existing config for edit mode, or null for create. */
  config: ServiceConfig | null;
  /** All user-created configs (for command quick-select and path reuse). */
  allConfigs?: ServiceConfig[];
  /** Clone mode: prefill from an existing config but create a new service (name stays editable). */
  clone?: boolean;
}

/**
 * Every default below is the value strata-rdna3/run-qwen4a3b.sh itself documents in `--help`, so a
 * field left at its default emits nothing and the launcher keeps deciding it. The exception is
 * --vram-reserve-mib: the launcher computes it (802 at ctx >= 1M, 512 below, at least 2048 with
 * vision), so an empty field emits nothing and a typed value — including 0 — replaces the choice.
 *
 * The engine path, ROCm root and keys file have no fields on purpose: run-qwen4a3b.sh keeps their
 * defaults fixed to this launcher, and the API key is fed through the environment instead.
 */
const DEFAULT_OPTIONS = {
  // Model & pack
  model: "",
  ple: "",
  pack: "",
  tokenizer: "",
  dflash2: "",
  draftVocab: "",
  expertProfile: "",
  mmproj: "",
  // Vision
  vision: "off",
  visionDev: "3",
  // Cards & context
  gpus: "0,1,2,3",
  tp: "none",
  layerSplit: "auto",
  ctxSize: 1048576,
  prefill: 16384,
  vramReserveMib: "",
  pleIo: "ram",
  kv: "int8",
  kvGrow: false,
  // Draft
  drafting: "dflash2",
  spec: 8,
  draftConf: "0.35",
  // Server
  port: 4239,
  log: "",
  // Free-form
  extraFlags: "",
  envText: "",
};

/** --tp: the engine accepts 1|2 only, "none" is the launcher's word for no tensor-parallel. */
const TP_OPTIONS = ["none", "1", "2"];

/** --vision: the image encoder is a separate stock-build process; cpu runs it on the CPU. */
const VISION_OPTIONS = ["on", "off", "cpu"];

/** --ple-io: ram keeps the PLE table in RAM, direct reads it from disk per token. */
const PLE_IO_OPTIONS = ["ram", "direct"];

/** --kv: int8 is what upstream measured at. */
const KV_OPTIONS = ["int8", "f16"];

/** --drafting: DFlash2 is this fork's drafter; mtp is the Flash-Next one. */
const DRAFTING_OPTIONS = ["dflash2", "mtp", "off"];

/** Flags the structured fields own; anything else stays verbatim in the extra-flags field. */
const KNOWN_QWEN4A3B_FLAGS = new Set([
  "--model",
  "--ple",
  "--pack",
  "--tokenizer",
  "--dflash2",
  "--draft-vocab",
  "--expert-profile",
  "--mmproj",
  "--vision",
  "--vision-dev",
  "--gpus",
  "--tp",
  "--layer-split",
  "--ctx",
  "--prefill",
  "--vram-reserve-mib",
  "--ple-io",
  "--kv",
  "--kv-grow",
  "--drafting",
  "--spec",
  "--draft-conf",
  "--port",
  "--log",
]);

const NAME_REGEX = "^[a-zA-Z][a-zA-Z0-9_-]{0,127}$";

/** null/undefined and "" are the same setting here: "leave it to run-qwen4a3b.sh". */
function normalize(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Comma-separated list without whitespace ("0, 1, 2" → "0,1,2"). run-qwen4a3b.sh splits argv, so a
 * space in the list would reach the parser as a second argument and abort the launch.
 */
function collapseList(value: unknown): string {
  return normalize(value)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .join(",");
}

/** Return true when the current form value differs from the launcher default. */
function isChanged(controlName: string, formValue: unknown): boolean {
  const defaultVal = (DEFAULT_OPTIONS as Record<string, unknown>)[controlName];
  if (defaultVal === undefined) return false;
  return normalize(formValue) !== normalize(defaultVal);
}

function flagStr(flags: string[], name: string, fallback: string): string {
  const val = findFlag(flags, name);
  return val !== null && val !== "" ? val : fallback;
}

function flagNum(flags: string[], name: string, fallback: number): number {
  const val = findFlag(flags, name);
  if (val !== null) {
    const parsed = parseInt(val, 10);
    return isNaN(parsed) ? fallback : parsed;
  }
  return fallback;
}

/** Raw string of a numeric flag, so a stored `0` is not confused with an unset field. */
function flagRaw(flags: string[], name: string): string {
  return findFlag(flags, name) ?? "";
}

@Component({
  selector: "app-strata-qwen4a3b-dialog",
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatInputModule,
    MatDialogModule,
    MatIconModule,
    MatSelectModule,
    MatTooltipModule,
    FileAutocompleteComponent,
  ],
  templateUrl: "./strata-qwen4a3b-dialog.component.html",
  styleUrls: ["./strata-qwen4a3b-dialog.component.scss"],
})
export class StrataQwen4a3bDialogComponent implements OnInit {
  private fb = inject(FormBuilder);
  private dialogRef = inject(MatDialogRef<StrataQwen4a3bDialogComponent>);
  private data: StrataQwen4a3bDialogData = inject(MAT_DIALOG_DATA);
  private gpuService = inject(GpuService);
  private cdr = inject(ChangeDetectorRef);
  private destroyRef = inject(DestroyRef);

  /** Wording and the group field follow the backend OS, not the browser. */
  private system = inject(SystemService);
  readonly runAs = buildRunAsLabels(this.system.windows);

  readonly isEdit = this.data.config !== null;
  readonly isClone = this.data.clone === true;

  readonly tpOptions = TP_OPTIONS;
  readonly visionOptions = VISION_OPTIONS;
  readonly pleIoOptions = PLE_IO_OPTIONS;
  readonly kvOptions = KV_OPTIONS;
  readonly draftingOptions = DRAFTING_OPTIONS;

  /** All unique commands from other configs (excludes current in edit mode). */
  readonly allExistingCommands = computed<{ command: string; from: string }[]>(() => {
    const all = this.data.allConfigs ?? [];
    const currentName = this.data.config?.name ?? null;
    const seen = new Set<string>();
    const result: { command: string; from: string }[] = [];
    for (const cfg of all) {
      if (cfg.name === currentName) continue;
      if (!seen.has(cfg.command)) {
        seen.add(cfg.command);
        result.push({ command: cfg.command, from: cfg.name });
      }
    }
    return result;
  });

  private _commandValue = signal<string>(this.data.config?.command ?? "");
  readonly commandValue = this._commandValue.asReadonly();

  readonly filteredCommands = computed(() => {
    const query = this.commandValue()?.toLowerCase() ?? "";
    return this.allExistingCommands().filter(
      (ec) => ec.command.toLowerCase().includes(query) || ec.from.toLowerCase().includes(query),
    );
  });

  // ── Form ──

  form = this.fb.group({
    name: [
      this.data.config?.name ?? "",
      {
        validators: [
          Validators.required,
          Validators.pattern(NAME_REGEX),
          uniqueServiceName(this.data.allConfigs ?? [], this.data.config?.name ?? null),
        ],
      },
    ],
    command: [this.data.config?.command ?? "", Validators.required],
    // Model & pack
    model: [DEFAULT_OPTIONS.model],
    ple: [DEFAULT_OPTIONS.ple],
    pack: [DEFAULT_OPTIONS.pack],
    tokenizer: [DEFAULT_OPTIONS.tokenizer],
    dflash2: [DEFAULT_OPTIONS.dflash2],
    draftVocab: [DEFAULT_OPTIONS.draftVocab],
    expertProfile: [DEFAULT_OPTIONS.expertProfile],
    mmproj: [DEFAULT_OPTIONS.mmproj],
    // Vision
    vision: [DEFAULT_OPTIONS.vision],
    visionDev: [DEFAULT_OPTIONS.visionDev],
    // Cards & context
    gpus: [DEFAULT_OPTIONS.gpus],
    tp: [DEFAULT_OPTIONS.tp],
    layerSplit: [DEFAULT_OPTIONS.layerSplit],
    ctxSize: [formatContextSize(DEFAULT_OPTIONS.ctxSize, 1)],
    prefill: [DEFAULT_OPTIONS.prefill as number | string],
    vramReserveMib: [DEFAULT_OPTIONS.vramReserveMib],
    pleIo: [DEFAULT_OPTIONS.pleIo],
    kv: [DEFAULT_OPTIONS.kv],
    kvGrow: [DEFAULT_OPTIONS.kvGrow],
    // Draft
    drafting: [DEFAULT_OPTIONS.drafting],
    spec: [DEFAULT_OPTIONS.spec],
    draftConf: [DEFAULT_OPTIONS.draftConf],
    // Server
    port: [DEFAULT_OPTIONS.port],
    log: [DEFAULT_OPTIONS.log],
    // Free-form
    extraFlags: [DEFAULT_OPTIONS.extraFlags],
    envText: [DEFAULT_OPTIONS.envText],
    // Service unit (systemd run-as + restart policy)
    user: [this.data.config?.user ?? ""],
    group: [this.data.config?.group ?? ""],
    restart: [this.data.config?.restart ?? "no"],
  });

  /** Options for the Restart= select. */
  readonly restartOptions = SERVICE_RESTART_VALUES;

  // ── GPU cards of this host (the launcher numbers them the way HIP does) ──

  readonly availableGpus = toSignal(this.gpuService.fetchGpus().pipe(catchError(() => of<Gpu[]>([]))), {
    initialValue: [],
  });

  /** "0 — RX 7900 XTX, 1 — …" for the tooltip of the card field. */
  readonly gpuSummary = computed<string>(() =>
    this.availableGpus()
      .map((g) => `${g.gpuIndex} — ${g.name}`)
      .join(", "),
  );

  /** Names the numbers the field expects, so nobody types a ROCmN label by habit. */
  readonly gpuTooltip = computed<string>(() =>
    this.gpuSummary()
      ? `Physical cards the engine may use (--gpus): runtime device numbers separated by commas. This host: ${this.gpuSummary()}`
      : "Physical cards the engine may use (--gpus): runtime device numbers separated by commas. Default: 0,1,2,3",
  );

  /** Preset context sizes (raw token counts; strata has no per-slot multiplier). */
  readonly ctxPresets = computed<{ label: string }[]>(() =>
    CONTEXT_PRESETS.map((p) => ({ label: formatContextSize(p, 1) })),
  );

  // ── Paths reused from other configs ──

  readonly existingPackPaths = computed<string[]>(() => this.existingFlagValues("--pack"));
  readonly existingProfilePaths = computed<string[]>(() => this.existingFlagValues("--expert-profile"));

  /** Values one flag already has in the other configs. */
  private existingFlagValues(flagName: string): string[] {
    const all = this.data.allConfigs ?? [];
    const currentName = this.data.config?.name ?? null;
    const seen = new Set<string>();
    const result: string[] = [];
    for (const cfg of all) {
      if (cfg.name === currentName) continue;
      const val = findFlag(cfg.flags ?? [], flagName);
      if (val && !seen.has(val)) {
        seen.add(val);
        result.push(val);
      }
    }
    return result;
  }

  /** Normalize free-form ctxSize input on blur / Enter (parse → re-format for consistent display). */
  onCtxSizeInput(): void {
    const parsed = parseContextSize((this.form.get("ctxSize")?.value as string) ?? "");
    this.form.get("ctxSize")?.setValue(formatContextSize(parsed, 1), { emitEvent: false });
  }

  /** Check whether a form control value differs from the launcher default. */
  isControlChanged(controlName: string): boolean {
    const val = this.form.get(controlName)?.value;
    // ctxSize is stored as a formatted string; compare the parsed number with the default.
    if (controlName === "ctxSize") {
      return +parseContextSize(val as string) !== DEFAULT_OPTIONS.ctxSize;
    }
    return isChanged(controlName, val);
  }

  /** Check whether any of the given controls differs from default (for panel-level highlighting). */
  isSectionChanged(...controlNames: string[]): boolean {
    return controlNames.some((name) => this.isControlChanged(name));
  }

  // ── Conditional signals ──

  /**
   * Snapshot of the whole form. `computed()` only re-evaluates on a signal read, so the
   * value signals below derive from this rather than `form.get(...).value` to update live.
   */
  private readonly formValue = toSignal(this.form.valueChanges, { initialValue: this.form.value });

  readonly visionValue = computed(() => (this.formValue()?.vision as string) ?? DEFAULT_OPTIONS.vision);
  readonly draftingValue = computed(() => (this.formValue()?.drafting as string) ?? DEFAULT_OPTIONS.drafting);
  readonly tpValue = computed(() => (this.formValue()?.tp as string) ?? DEFAULT_OPTIONS.tp);
  readonly gpusValue = computed(() => (this.formValue()?.gpus as string) ?? DEFAULT_OPTIONS.gpus);

  readonly isVisionOn = computed(() => this.visionValue() === "on");
  readonly isVisionCpu = computed(() => this.visionValue() === "cpu");

  /** How many cards the --gpus list names (the launcher counts them the same way). */
  readonly gpuCount = computed(() => collapseList(this.gpusValue()).split(",").filter(Boolean).length);

  /**
   * The engine takes DFlash2 only together with --tp 2; on a layer split over more than one card
   * the launcher prints a message and turns the drafter off itself. Warn before saving into that.
   */
  readonly isDflash2AutoOff = computed(
    () => this.draftingValue() === "dflash2" && this.tpValue() === "none" && this.gpuCount() > 1,
  );

  /** --spec / --draft-conf only reach the engine through the DFlash2 user_args. */
  readonly isDraftingNotDflash2 = computed(() => this.draftingValue() !== "dflash2");

  /**
   * Which fields are locked, put on the controls because Angular ignores a `disabled`
   * binding on an element carrying `formControlName`. The name stays editable: saving
   * under a new name renames the service, `uniqueServiceName` rejects a name in use.
   */
  private readonly lockedFields = syncDisabledControls(this.form, () => ({
    group: this.runAs.isGroupDisabled(),
    // --vision-dev only names the GPU encoder's card; cpu encodes without a card.
    visionDev: !this.isVisionOn(),
  }));

  ngOnInit(): void {
    void this.system.detectWindows();
    this.form.controls.command.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((v) => this._commandValue.set(v!));

    if (this.data.config) {
      this.populateForm(this.data.config);
    }

    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.cdr.markForCheck();
    });
  }

  private populateForm(cfg: ServiceConfig): void {
    const f = this.form.controls;
    const flags = cfg.flags ?? [];

    // Model & pack
    f.model.setValue(flagStr(flags, "--model", DEFAULT_OPTIONS.model));
    f.ple.setValue(flagStr(flags, "--ple", DEFAULT_OPTIONS.ple));
    f.pack.setValue(flagStr(flags, "--pack", DEFAULT_OPTIONS.pack));
    f.tokenizer.setValue(flagStr(flags, "--tokenizer", DEFAULT_OPTIONS.tokenizer));
    f.dflash2.setValue(flagStr(flags, "--dflash2", DEFAULT_OPTIONS.dflash2));
    f.draftVocab.setValue(flagStr(flags, "--draft-vocab", DEFAULT_OPTIONS.draftVocab));
    f.expertProfile.setValue(flagStr(flags, "--expert-profile", DEFAULT_OPTIONS.expertProfile));
    f.mmproj.setValue(flagStr(flags, "--mmproj", DEFAULT_OPTIONS.mmproj));

    // Vision
    f.vision.setValue(flagStr(flags, "--vision", DEFAULT_OPTIONS.vision));
    f.visionDev.setValue(flagStr(flags, "--vision-dev", DEFAULT_OPTIONS.visionDev));

    // Cards & context
    f.gpus.setValue(flagStr(flags, "--gpus", DEFAULT_OPTIONS.gpus));
    f.tp.setValue(flagStr(flags, "--tp", DEFAULT_OPTIONS.tp));
    f.layerSplit.setValue(flagStr(flags, "--layer-split", DEFAULT_OPTIONS.layerSplit));
    f.ctxSize.setValue(formatContextSize(flagNum(flags, "--ctx", DEFAULT_OPTIONS.ctxSize), 1));
    f.prefill.setValue(flagNum(flags, "--prefill", DEFAULT_OPTIONS.prefill));
    f.vramReserveMib.setValue(flagRaw(flags, "--vram-reserve-mib"));
    f.pleIo.setValue(flagStr(flags, "--ple-io", DEFAULT_OPTIONS.pleIo));
    f.kv.setValue(flagStr(flags, "--kv", DEFAULT_OPTIONS.kv));
    f.kvGrow.setValue(flags.some((e) => e.split(/\s|=/)[0] === "--kv-grow"));

    // Draft
    f.drafting.setValue(flagStr(flags, "--drafting", DEFAULT_OPTIONS.drafting));
    f.spec.setValue(flagNum(flags, "--spec", DEFAULT_OPTIONS.spec));
    f.draftConf.setValue(flagStr(flags, "--draft-conf", DEFAULT_OPTIONS.draftConf));

    // Server
    f.port.setValue(flagNum(flags, "--port", DEFAULT_OPTIONS.port));
    f.log.setValue(flagStr(flags, "--log", DEFAULT_OPTIONS.log));

    // Flags no field covers stay verbatim.
    f.extraFlags.setValue(this.extractExtraFlags(flags).join("\n"));

    if (cfg.environment) {
      const envLines = Object.entries(cfg.environment)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n");
      if (envLines) f.envText.setValue(envLines + "\n");
    }

    // Service unit (systemd run-as + restart policy)
    f.user.setValue(cfg.user ?? "");
    f.group.setValue(cfg.group ?? "");
    f.restart.setValue(cfg.restart ?? "no");
  }

  /** Flag lines not covered by structured fields (kept verbatim, one per line). */
  private extractExtraFlags(flags: string[]): string[] {
    const result: string[] = [];
    for (const entry of flags) {
      const key = entry.split(/\s|=/)[0];
      if (entry.startsWith("--") && !KNOWN_QWEN4A3B_FLAGS.has(key)) {
        result.push(entry);
      }
    }
    return result;
  }

  /** Free-form KEY=VALUE lines from the textarea. */
  parseEnvironment(text: string): Record<string, string> {
    const environment: Record<string, string> = {};
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      environment[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1);
    }
    return environment;
  }

  /** Add `--flag value` only when the field differs from the launcher default. */
  private addIf(flags: string[], flag: string, value: unknown, defaultVal: string | number): void {
    const raw = normalize(value).trim();
    if (raw && raw !== normalize(defaultVal)) flags.push(`${flag} ${raw}`);
  }

  /**
   * Add a flag whose run-qwen4a3b.sh default is computed by the launcher (the VRAM reserve:
   * 802 at ctx >= 1M, 512 below, at least 2048 with vision). Here 0 is a real value, so only an
   * empty field emits nothing.
   */
  private addWhenSet(flags: string[], flag: string, value: unknown): void {
    const raw = normalize(value).trim();
    if (raw) flags.push(`${flag} ${raw}`);
  }

  /**
   * Argument order mirrors run-qwen4a3b.sh `--help` (model & pack → cards & context → draft →
   * server), so re-saving an existing config shuffles nothing.
   */
  buildFlags(): string[] {
    const flags: string[] = [];
    const c = this.form.controls;

    // Model & pack
    this.addIf(flags, "--model", c.model.value, DEFAULT_OPTIONS.model);
    this.addIf(flags, "--ple", c.ple.value, DEFAULT_OPTIONS.ple);
    this.addIf(flags, "--pack", c.pack.value, DEFAULT_OPTIONS.pack);
    this.addIf(flags, "--tokenizer", c.tokenizer.value, DEFAULT_OPTIONS.tokenizer);
    this.addIf(flags, "--dflash2", c.dflash2.value, DEFAULT_OPTIONS.dflash2);
    this.addIf(flags, "--draft-vocab", c.draftVocab.value, DEFAULT_OPTIONS.draftVocab);
    this.addIf(flags, "--expert-profile", c.expertProfile.value, DEFAULT_OPTIONS.expertProfile);
    this.addIf(flags, "--mmproj", c.mmproj.value, DEFAULT_OPTIONS.mmproj);

    // Vision. --vision-dev names the GPU encoder's card, so it is emitted only with vision on.
    this.addIf(flags, "--vision", c.vision.value, DEFAULT_OPTIONS.vision);
    if (this.isVisionOn()) {
      this.addIf(flags, "--vision-dev", c.visionDev.value, DEFAULT_OPTIONS.visionDev);
    }

    // Cards & context
    this.addIf(flags, "--gpus", collapseList(c.gpus.value), DEFAULT_OPTIONS.gpus);
    this.addIf(flags, "--tp", c.tp.value, DEFAULT_OPTIONS.tp);
    this.addIf(flags, "--layer-split", c.layerSplit.value, DEFAULT_OPTIONS.layerSplit);
    // A cleared context field parses to 0, which run-qwen4a3b.sh would reject — emit nothing then.
    const ctxTokens = +parseContextSize(c.ctxSize.value ?? "");
    if (ctxTokens > 0) this.addIf(flags, "--ctx", ctxTokens, DEFAULT_OPTIONS.ctxSize);
    // A cleared prefill field parses to 0, which run-qwen4a3b.sh would reject — emit nothing then.
    const prefill = Number(c.prefill.value);
    if (prefill > 0) this.addIf(flags, "--prefill", prefill, DEFAULT_OPTIONS.prefill);
    this.addWhenSet(flags, "--vram-reserve-mib", c.vramReserveMib.value);
    this.addIf(flags, "--ple-io", c.pleIo.value, DEFAULT_OPTIONS.pleIo);
    this.addIf(flags, "--kv", c.kv.value, DEFAULT_OPTIONS.kv);
    // --kv-grow takes no value: the launcher sets KV_GROW=1 when it sees it.
    if (c.kvGrow.value) flags.push("--kv-grow");

    // Draft
    this.addIf(flags, "--drafting", c.drafting.value, DEFAULT_OPTIONS.drafting);
    const spec = Number(c.spec.value);
    if (spec > 0) this.addIf(flags, "--spec", spec, DEFAULT_OPTIONS.spec);
    this.addIf(flags, "--draft-conf", c.draftConf.value, DEFAULT_OPTIONS.draftConf);

    // Server
    this.addIf(flags, "--port", c.port.value, DEFAULT_OPTIONS.port);
    this.addIf(flags, "--log", c.log.value, DEFAULT_OPTIONS.log);

    // Free-form arguments, verbatim
    for (const line of (c.extraFlags.value as string).split("\n")) {
      const trimmed = line.trim();
      if (trimmed && trimmed.startsWith("--")) flags.push(trimmed);
    }

    return flags;
  }

  save(): void {
    if (this.form.invalid) return;

    const environment = this.parseEnvironment(this.form.controls.envText.value as string);
    const cfg: ServiceConfig = {
      name: this.form.controls.name.value!.trim(),
      type: "strata-qwen4a3b" as ServiceType,
      command: this.form.controls.command.value!.trim(),
      flags: this.buildFlags(),
      ...(Object.keys(environment).length ? { environment } : {}),
    };

    // Service unit run-as + restart policy (systemd User=/Group=/Restart=)
    const user = ((this.form.controls.user.value as string) ?? "").trim();
    const group = ((this.form.controls.group.value as string) ?? "").trim();
    const restart = this.form.controls.restart.value as ServiceRestart;
    if (user) cfg.user = user;
    if (group) cfg.group = group;
    if (restart && restart !== "no") cfg.restart = restart;

    // Conf keys without a field in this dialog must survive a save.
    if (this.data.config?.workingDirectory) cfg.workingDirectory = this.data.config.workingDirectory;
    if (this.data.config?.stopCommand) cfg.stopCommand = this.data.config.stopCommand;

    this.dialogRef.close(cfg);
  }

  cancel(): void {
    this.dialogRef.close();
  }
}