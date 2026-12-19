import { ComponentFixture, TestBed } from "@angular/core/testing";
import { signal, WritableSignal } from "@angular/core";
import { MatDialogRef, MAT_DIALOG_DATA } from "@angular/material/dialog";
import { of } from "rxjs";
import { StrataQwen4a3bDialogComponent, StrataQwen4a3bDialogData } from "./strata-qwen4a3b-dialog.component";
import { ServiceConfig } from "../../../models/service";
import { ServiceService } from "../../../services/service.service";
import { SystemService } from "../../../services/system.service";
import { GpuService } from "../../../services/gpu.service";
import { Gpu } from "../../../models/gpu";

const RUN_QWEN4A3B = "/home/yar/MyDocs/AiChat/strata-rdna3/run-qwen4a3b.sh";
const PACK = "/mnt/nvme2t/strata-models/qwen4/pack-trunk";
const PROFILE = "/mnt/nvme2t/strata-models/qwen4/expert-profile-q4.bin";

/** A realistic qwen4a3b service: two cards through tensor-parallel, a reduced context. */
const BASE_CONFIG: ServiceConfig = {
  name: "strata-qwen4a3b-2tp",
  type: "strata-qwen4a3b",
  command: RUN_QWEN4A3B,
  flags: ["--gpus 0,1", "--tp 2", "--layer-split 20", "--ctx 262144"],
  user: "yar",
};

const GPUS: Gpu[] = [
  { index: 0, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 0, vramTotal: 24, pciBusId: "03:00.0" },
  { index: 1, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 1, vramTotal: 24, pciBusId: "04:00.0" },
  { index: 2, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 2, vramTotal: 24, pciBusId: "05:00.0" },
  { index: 3, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 3, vramTotal: 24, pciBusId: "06:00.0" },
];

describe("StrataQwen4a3bDialogComponent", () => {
  let fixture: ComponentFixture<StrataQwen4a3bDialogComponent>;
  let component: StrataQwen4a3bDialogComponent;
  let dialogRef: { close: jest.Mock };
  let backendWindows: WritableSignal<boolean>;

  function create(
    config: ServiceConfig | null,
    allConfigs: ServiceConfig[] = [],
    clone = false,
    gpus: Gpu[] = GPUS,
    windows = false,
  ) {
    dialogRef = { close: jest.fn() };
    backendWindows = signal(false);
    const data: StrataQwen4a3bDialogData = { config, allConfigs, clone };
    TestBed.configureTestingModule({
      imports: [StrataQwen4a3bDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: ServiceService, useValue: { getLlamaAutocomplete: jest.fn().mockReturnValue(of([])) } },
        { provide: GpuService, useValue: { fetchGpus: jest.fn().mockReturnValue(of(gpus)) } },
        {
          provide: SystemService,
          useValue: {
            windows: backendWindows.asReadonly(),
            detectWindows: jest.fn().mockImplementation(async () => {
              backendWindows.set(windows);
              return windows;
            }),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(StrataQwen4a3bDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  function saved(): ServiceConfig {
    return dialogRef.close.mock.calls[0][0] as ServiceConfig;
  }

  /** Result of the most recent save — a test may save more than once. */
  function lastSaved(): ServiceConfig {
    const calls = dialogRef.close.mock.calls;
    return calls[calls.length - 1][0] as ServiceConfig;
  }

  it("requires a name and a command", () => {
    create(null);
    expect(component.form.valid).toBe(false);
    component.form.controls.name.setValue("strata-qwen4a3b-test");
    component.form.controls.command.setValue(RUN_QWEN4A3B);
    expect(component.form.valid).toBe(true);
  });

  it("populates the fields an existing config sets and leaves the rest on launcher defaults", () => {
    create(BASE_CONFIG);
    const f = component.form.controls;
    expect(f.gpus.value).toBe("0,1");
    expect(f.tp.value).toBe("2");
    expect(f.layerSplit.value).toBe("20");
    expect(f.ctxSize.value).toBe("256K");
    // untouched: run-qwen4a3b.sh defaults
    expect(f.model.value).toBe("");
    expect(f.ple.value).toBe("");
    expect(f.pack.value).toBe("");
    expect(f.tokenizer.value).toBe("");
    expect(f.dflash2.value).toBe("");
    expect(f.draftVocab.value).toBe("");
    expect(f.expertProfile.value).toBe("");
    expect(f.mmproj.value).toBe("");
    expect(f.vision.value).toBe("off");
    expect(f.visionDev.value).toBe("3");
    expect(f.prefill.value).toBe(16384);
    expect(f.vramReserveMib.value).toBe("");
    expect(f.pleIo.value).toBe("ram");
    expect(f.kv.value).toBe("int8");
    expect(f.kvGrow.value).toBe(false);
    expect(f.drafting.value).toBe("dflash2");
    expect(f.spec.value).toBe(8);
    expect(f.draftConf.value).toBe("0.35");
    expect(f.port.value).toBe(4239);
    expect(f.log.value).toBe("");
    expect(f.envText.value).toBe("");
    expect(f.user.value).toBe("yar");
  });

  it("round-trips the config flag for flag, in the order the launcher help lists them", () => {
    create(BASE_CONFIG);
    component.save();
    expect(saved().type).toBe("strata-qwen4a3b");
    expect(saved().command).toBe(RUN_QWEN4A3B);
    expect(saved().flags).toEqual(BASE_CONFIG.flags);
    expect(saved().user).toBe("yar");
  });

  it("emits nothing but the command for an untouched new service", () => {
    create(null);
    component.form.controls.name.setValue("strata-qwen4a3b-new");
    component.form.controls.command.setValue(RUN_QWEN4A3B);
    component.save();
    expect(saved().flags).toEqual([]);
    expect(saved().environment).toBeUndefined();
  });

  it("emits --tp, --vision, --ple-io and --kv only when they leave their defaults", () => {
    create(null);
    component.form.controls.name.setValue("strata-qwen4a3b-new");
    component.form.controls.command.setValue(RUN_QWEN4A3B);
    component.save();
    expect(saved().flags).toEqual([]);

    component.form.controls.tp.setValue("2");
    component.form.controls.vision.setValue("on");
    component.form.controls.pleIo.setValue("direct");
    component.form.controls.kv.setValue("f16");
    component.save();
    // Vision belongs to the model & pack group, so it is emitted before the card flags.
    expect(lastSaved().flags).toEqual(["--vision on", "--tp 2", "--ple-io direct", "--kv f16"]);

    // Back to the launcher's own values — nothing is emitted for them again.
    component.form.controls.tp.setValue("none");
    component.form.controls.vision.setValue("off");
    component.form.controls.pleIo.setValue("ram");
    component.form.controls.kv.setValue("int8");
    component.save();
    expect(lastSaved().flags).toEqual([]);
  });

  it("emits the valueless --kv-grow only when checked", () => {
    create(null);
    component.form.controls.name.setValue("strata-qwen4a3b-new");
    component.form.controls.command.setValue(RUN_QWEN4A3B);
    component.save();
    expect(saved().flags).toEqual([]);

    component.form.controls.kvGrow.setValue(true);
    component.save();
    expect(lastSaved().flags).toEqual(["--kv-grow"]);

    component.form.controls.kvGrow.setValue(false);
    component.save();
    expect(lastSaved().flags).toEqual([]);
  });

  it("reads a stored bare --kv-grow back as a checked box and keeps it on save", () => {
    create({
      name: "strata-qwen4a3b-grow",
      type: "strata-qwen4a3b",
      command: RUN_QWEN4A3B,
      flags: ["--kv f16", "--kv-grow"],
    });
    expect(component.form.controls.kv.value).toBe("f16");
    expect(component.form.controls.kvGrow.value).toBe(true);
    // The flag is covered by a field, so it must not leak into the extra-flags textarea.
    expect(component.form.controls.extraFlags.value).toBe("");
    component.save();
    expect(saved().flags).toEqual(["--kv f16", "--kv-grow"]);

    component.form.controls.kvGrow.setValue(false);
    component.save();
    expect(lastSaved().flags).toEqual(["--kv f16"]);
  });

  it("emits a typed 0 for --vram-reserve-mib, whose launcher default is computed", () => {
    create(BASE_CONFIG);
    component.form.controls.vramReserveMib.setValue("0");
    component.save();
    expect(saved().flags).toContain("--vram-reserve-mib 0");

    component.form.controls.vramReserveMib.setValue("");
    component.save();
    expect(lastSaved().flags).not.toContain("--vram-reserve-mib 0");
  });

  it("formats the context and emits the raw token count", () => {
    create(BASE_CONFIG);
    expect(component.form.controls.ctxSize.value).toBe("256K");
    component.form.controls.ctxSize.setValue("512K");
    component.save();
    expect(saved().flags).toContain("--ctx 524288");

    // Back to the launcher default (1M) — the flag is not emitted for it.
    component.form.controls.ctxSize.setValue("1M");
    component.save();
    expect(lastSaved().flags).not.toContain("--ctx 1048576");

    // A cleared field parses to 0, which run-qwen4a3b.sh would reject — emit nothing.
    component.form.controls.ctxSize.setValue("");
    component.save();
    expect(lastSaved().flags).not.toContain("--ctx 1048576");
    expect(lastSaved().flags).not.toContain("--ctx 0");

    // A cleared prefill field must not reach the launcher as 0 either.
    component.form.controls.prefill.setValue("");
    component.save();
    expect(lastSaved().flags).not.toContain("--prefill 0");
  });

  it("reads the model & pack paths back from a stored config", () => {
    create({
      name: "strata-qwen4a3b-custom",
      type: "strata-qwen4a3b",
      command: RUN_QWEN4A3B,
      flags: [
        "--model /data/qwen4-trunk-00001-of-00002.gguf",
        "--ple /data/qwen4-trunk-00002-of-00002.gguf",
        `--pack ${PACK}`,
        `--expert-profile ${PROFILE}`,
        "--dflash2 /data/dflash2.pack",
        "--draft-vocab /data/draft_vocab_full.bin",
      ],
    });
    const f = component.form.controls;
    expect(f.model.value).toBe("/data/qwen4-trunk-00001-of-00002.gguf");
    expect(f.ple.value).toBe("/data/qwen4-trunk-00002-of-00002.gguf");
    expect(f.pack.value).toBe(PACK);
    expect(f.expertProfile.value).toBe(PROFILE);
    expect(f.dflash2.value).toBe("/data/dflash2.pack");
    expect(f.draftVocab.value).toBe("/data/draft_vocab_full.bin");

    component.save();
    // buildFlags emits in launcher-help order, so the pack paths come back sorted that way.
    expect(saved().flags).toEqual([
      "--model /data/qwen4-trunk-00001-of-00002.gguf",
      "--ple /data/qwen4-trunk-00002-of-00002.gguf",
      `--pack ${PACK}`,
      "--dflash2 /data/dflash2.pack",
      "--draft-vocab /data/draft_vocab_full.bin",
      `--expert-profile ${PROFILE}`,
    ]);
  });

  it("keeps launcher arguments it has no field for, verbatim", () => {
    create({
      name: "a",
      type: "strata-qwen4a3b",
      command: RUN_QWEN4A3B,
      flags: ["--pack", PACK, "--rocm /opt/rocm-7.2.2", "--keys-ini ../llama/keys.ini", "--some-future-flag 3"],
    });
    expect(component.form.controls.pack.value).toBe(PACK);
    expect(component.form.controls.extraFlags.value).toBe(
      "--rocm /opt/rocm-7.2.2\n--keys-ini ../llama/keys.ini\n--some-future-flag 3",
    );
    component.save();
    expect(saved().flags).toEqual([
      `--pack ${PACK}`,
      "--rocm /opt/rocm-7.2.2",
      "--keys-ini ../llama/keys.ini",
      "--some-future-flag 3",
    ]);
  });

  it("collapses the spaces typed into a card list before they reach argv", () => {
    create(null);
    component.form.controls.name.setValue("strata-qwen4a3b-new");
    component.form.controls.command.setValue(RUN_QWEN4A3B);
    component.form.controls.gpus.setValue("0, 1 , 2");
    component.save();
    expect(saved().flags).toEqual(["--gpus 0,1,2"]);
  });

  it("warns that DFlash2 dies on a layer split and stays quiet on --tp 2", () => {
    create(null);
    component.form.controls.name.setValue("strata-qwen4a3b-new");
    component.form.controls.command.setValue(RUN_QWEN4A3B);
    // Default: dflash2 over four cards, no tensor-parallel — the launcher would disable it.
    expect(component.isDflash2AutoOff()).toBe(true);

    component.form.controls.tp.setValue("2");
    expect(component.isDflash2AutoOff()).toBe(false);

    component.form.controls.tp.setValue("none");
    component.form.controls.gpus.setValue("0");
    expect(component.isDflash2AutoOff()).toBe(false);

    component.form.controls.gpus.setValue("0,1");
    component.form.controls.drafting.setValue("off");
    expect(component.isDflash2AutoOff()).toBe(false);
  });

  it("notes that --spec and --draft-conf only apply to DFlash2", () => {
    create(BASE_CONFIG);
    expect(component.isDraftingNotDflash2()).toBe(false);
    component.form.controls.drafting.setValue("mtp");
    expect(component.isDraftingNotDflash2()).toBe(true);
    component.save();
    expect(saved().flags).toContain("--drafting mtp");
  });

  it("warns about the reserve floor while vision is on", () => {
    create(BASE_CONFIG);
    expect(component.isVisionOn()).toBe(false);
    component.form.controls.vision.setValue("on");
    expect(component.isVisionOn()).toBe(true);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll(".hint-warning").length).toBeGreaterThan(0);
  });

  it("emits --vision cpu without --vision-dev and locks the encoder card", () => {
    create(BASE_CONFIG);
    component.form.controls.vision.setValue("cpu");
    component.form.controls.visionDev.setValue("2");
    fixture.detectChanges();
    expect(component.isVisionCpu()).toBe(true);
    expect(component.form.controls.visionDev.disabled).toBe(true);
    // The CPU encoder needs no card, so the reserve floor does not apply.
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll(".hint-warning").length).toBe(0);
    component.save();
    expect(lastSaved().flags).toContain("--vision cpu");
    expect(lastSaved().flags).not.toContain("--vision-dev 2");
  });

  it("hands the API key and friends to the environment textarea", () => {
    create({
      name: "a",
      type: "strata-qwen4a3b",
      command: RUN_QWEN4A3B,
      flags: [],
      environment: { API_KEY: "sk-x", PATH: "/opt/rocm-7.2.2/bin" },
    });
    expect(component.form.controls.envText.value).toBe("API_KEY=sk-x\nPATH=/opt/rocm-7.2.2/bin\n");
    component.form.controls.envText.setValue("API_KEY=sk-y\n# note\nBROKEN\n");
    component.save();
    expect(saved().environment).toEqual({ API_KEY: "sk-y" });
  });

  it("offers the runtime card numbers of this host and the paths other configs use", () => {
    create(
      null,
      [
        BASE_CONFIG,
        {
          name: "strata-qwen4a3b-profiled",
          type: "strata-qwen4a3b",
          command: RUN_QWEN4A3B,
          flags: [`--pack ${PACK}`, `--expert-profile ${PROFILE}`],
        },
      ],
    );
    expect(component.gpuSummary()).toContain("0 — Radeon RX 7900 XTX");
    expect(component.existingPackPaths()).toEqual([PACK]);
    expect(component.existingProfilePaths()).toEqual([PROFILE]);
  });

  it("preserves workingDirectory and stopCommand, which have no field here", () => {
    create({ ...BASE_CONFIG, workingDirectory: "/home/yar/MyDocs/AiChat/strata-rdna3", stopCommand: "/bin/true" });
    component.save();
    expect(saved().workingDirectory).toBe("/home/yar/MyDocs/AiChat/strata-rdna3");
    expect(saved().stopCommand).toBe("/bin/true");
  });

  it("prefills and saves run-as + restart policy, omitting the empty ones", () => {
    create({ ...BASE_CONFIG, user: "yar", group: "ai", restart: "always" });
    expect(component.form.controls.group.value).toBe("ai");
    expect(component.form.controls.restart.value).toBe("always");
    component.save();
    expect(saved().user).toBe("yar");
    expect(saved().group).toBe("ai");
    expect(saved().restart).toBe("always");

    component.form.controls.user.setValue("");
    component.form.controls.group.setValue("");
    component.form.controls.restart.setValue("no");
    component.save();
    expect(lastSaved().user).toBeUndefined();
    expect(lastSaved().group).toBeUndefined();
    expect(lastSaved().restart).toBeUndefined();
  });

  it("locks the group field and says LocalSystem on a Windows backend", async () => {
    create({ ...BASE_CONFIG, user: "yar", group: "ai" }, [], false, GPUS, true);
    await fixture.whenStable();

    expect(component.runAs.userHint()).toBe("empty → LocalSystem");
    expect(component.runAs.groupHint()).toBe("not used on Windows");
    expect(component.form.controls.group.disabled).toBe(true);
  });

  it("marks changed fields against the launcher defaults", () => {
    create(BASE_CONFIG);
    expect(component.isControlChanged("gpus")).toBe(true);
    expect(component.isControlChanged("ctxSize")).toBe(true);
    expect(component.isControlChanged("pack")).toBe(false);
    expect(component.isControlChanged("vramReserveMib")).toBe(false);
    expect(component.isControlChanged("pleIo")).toBe(false);
    expect(component.isSectionChanged("gpus", "pleIo")).toBe(true);
    expect(component.isSectionChanged("pack", "tokenizer")).toBe(false);
  });

  it("renders the card fields wired to their controls", () => {
    create(BASE_CONFIG);
    const el = fixture.nativeElement as HTMLElement;

    const gpusInput = el.querySelector('input[formcontrolname="gpus"]') as HTMLInputElement;
    expect(gpusInput).not.toBeNull();
    expect(gpusInput.value).toBe("0,1");
  });

  it("renames the service and refuses a name another config already holds", () => {
    create(BASE_CONFIG, [
      BASE_CONFIG,
      { name: "vllm-qwen", type: "vllm", command: "/bin/vllm", flags: [] },
    ]);
    const name = component.form.controls.name;

    expect(name.disabled).toBe(false);
    expect(name.valid).toBe(true);

    name.setValue("strata-qwen4a3b-renamed");
    expect(name.valid).toBe(true);
    component.save();
    expect(lastSaved().name).toBe("strata-qwen4a3b-renamed");

    name.setValue("vllm-qwen");
    expect(name.hasError("nameTaken")).toBe(true);
    expect(component.form.valid).toBe(false);
  });

  it("cancel closes the dialog without a result", () => {
    create(null);
    component.cancel();
    expect(dialogRef.close).toHaveBeenCalledWith();
  });
});