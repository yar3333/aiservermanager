import { ComponentFixture, TestBed } from "@angular/core/testing";
import { signal, WritableSignal } from "@angular/core";
import { MatDialogRef, MAT_DIALOG_DATA } from "@angular/material/dialog";
import { of } from "rxjs";
import { StrataDsv41DialogComponent, StrataDsv41DialogData } from "./strata-dsv41-dialog.component";
import { ServiceConfig } from "../../../models/service";
import { ServiceService } from "../../../services/service.service";
import { SystemService } from "../../../services/system.service";
import { GpuService } from "../../../services/gpu.service";
import { Gpu } from "../../../models/gpu";

const RUN_DSV41 = "/home/yar/MyDocs/AiChat/strata-rdna3/run-dsv41.sh";
const PACK = "/mnt/ssd2t/lmstudio/packs/deepseek-v4.1-flash-ist-das-2.00bpw";
const PROFILE = "/mnt/ssd2t/lmstudio/packs/deepseek-v4.1-flash-ist-das-2.00bpw/hot-experts.bin";

/** A realistic dsv41 service: pack, a bigger context, an explicit reserve, drafter left on auto. */
const BASE_CONFIG: ServiceConfig = {
  name: "strata-dsv41-flash",
  type: "strata-dsv41",
  command: RUN_DSV41,
  flags: [`--pack ${PACK}`, "--ctx 32768", "--reserve-mib 2048", "--dspark auto"],
  user: "yar",
};

const GPUS: Gpu[] = [
  { index: 0, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 0, vramTotal: 24, pciBusId: "03:00.0" },
  { index: 1, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 1, vramTotal: 24, pciBusId: "04:00.0" },
  { index: 2, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 2, vramTotal: 24, pciBusId: "05:00.0" },
  { index: 3, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 3, vramTotal: 24, pciBusId: "06:00.0" },
];

describe("StrataDsv41DialogComponent", () => {
  let fixture: ComponentFixture<StrataDsv41DialogComponent>;
  let component: StrataDsv41DialogComponent;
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
    const data: StrataDsv41DialogData = { config, allConfigs, clone };
    TestBed.configureTestingModule({
      imports: [StrataDsv41DialogComponent],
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
    fixture = TestBed.createComponent(StrataDsv41DialogComponent);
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
    component.form.controls.name.setValue("strata-dsv41-test");
    component.form.controls.command.setValue(RUN_DSV41);
    expect(component.form.valid).toBe(true);
  });

  it("populates the fields an existing config sets and leaves the rest on launcher defaults", () => {
    create(BASE_CONFIG);
    const f = component.form.controls;
    expect(f.pack.value).toBe(PACK);
    expect(f.ctxSize.value).toBe("32K");
    expect(f.reserveMib.value).toBe("2048");
    expect(f.dspark.value).toBe("auto");
    // untouched: run-dsv41.sh defaults
    expect(f.modelName.value).toBe("");
    expect(f.gpus.value).toBe("0,1,2,3");
    expect(f.tp.value).toBe("");
    expect(f.cpuThreads.value).toBe("");
    expect(f.ssdCache.value).toBe("");
    expect(f.mmapExperts.value).toBe("auto");
    expect(f.prefillChunk.value).toBe(4096);
    expect(f.expertProfile.value).toBe("");
    expect(f.dsparkConf.value).toBe("0.65");
    expect(f.port.value).toBe(4239);
    expect(f.log.value).toBe("");
    expect(f.readyS.value).toBe(3600);
    expect(f.envText.value).toBe("");
    expect(f.user.value).toBe("yar");
  });

  it("round-trips the config flag for flag, in the order the launcher help lists them", () => {
    create(BASE_CONFIG);
    component.save();
    expect(saved().type).toBe("strata-dsv41");
    expect(saved().command).toBe(RUN_DSV41);
    expect(saved().flags).toEqual(BASE_CONFIG.flags);
    expect(saved().user).toBe("yar");
  });

  it("emits nothing but the command for an untouched new service", () => {
    create(null);
    component.form.controls.name.setValue("strata-dsv41-new");
    component.form.controls.command.setValue(RUN_DSV41);
    component.save();
    expect(saved().flags).toEqual([]);
    expect(saved().environment).toBeUndefined();
  });

  it("omits --dspark while it sits on the launcher default (on) and emits it when switched", () => {
    create(null);
    component.form.controls.name.setValue("strata-dsv41-new");
    component.form.controls.command.setValue(RUN_DSV41);
    expect(component.form.controls.dspark.value).toBe("on");
    expect(component.isControlChanged("dspark")).toBe(false);
    component.form.controls.dspark.setValue("auto");
    component.save();
    expect(saved().flags).toEqual(["--dspark auto"]);
  });

  it("emits a 0 for the fields whose launcher default means the engine decides", () => {
    create(BASE_CONFIG);
    component.form.controls.cpuThreads.setValue("0");
    component.form.controls.ssdCache.setValue("0");
    component.save();
    expect(saved().flags).toContain("--cpu-threads 0");
    expect(saved().flags).toContain("--ssd-cache 0");

    component.form.controls.cpuThreads.setValue("");
    component.form.controls.ssdCache.setValue("");
    component.save();
    expect(lastSaved().flags).not.toContain("--cpu-threads 0");
    expect(lastSaved().flags).not.toContain("--ssd-cache 0");
  });

  it("emits --tp, --mmap-experts and --prefill-chunk only when they leave their defaults", () => {
    create(null);
    component.form.controls.name.setValue("strata-dsv41-new");
    component.form.controls.command.setValue(RUN_DSV41);
    component.save();
    expect(saved().flags).toEqual([]);

    component.form.controls.tp.setValue("1");
    component.form.controls.mmapExperts.setValue("off");
    component.form.controls.prefillChunk.setValue(8192);
    component.save();
    expect(lastSaved().flags).toEqual(["--tp 1", "--mmap-experts off", "--prefill-chunk 8192"]);

    // Back to the launcher's own values — nothing is emitted for them again.
    component.form.controls.tp.setValue("");
    component.form.controls.mmapExperts.setValue("auto");
    component.form.controls.prefillChunk.setValue(4096);
    component.save();
    expect(lastSaved().flags).toEqual([]);

    // A cleared chunk field must not reach run-dsv41.sh as 0.
    component.form.controls.prefillChunk.setValue("");
    component.save();
    expect(lastSaved().flags).toEqual([]);
  });

  it("reads the new placement flags back from a stored config", () => {
    create({
      name: "strata-dsv41-q4",
      type: "strata-dsv41",
      command: RUN_DSV41,
      flags: ["--tp 1", "--ssd-cache 0", "--mmap-experts off", "--prefill-chunk 4096"],
    });
    const f = component.form.controls;
    expect(f.tp.value).toBe("1");
    expect(f.ssdCache.value).toBe("0");
    expect(f.mmapExperts.value).toBe("off");
    expect(f.prefillChunk.value).toBe(4096);

    component.save();
    expect(saved().flags).toEqual(["--tp 1", "--ssd-cache 0", "--mmap-experts off"]);
  });

  it("formats the context and emits the raw token count", () => {
    create(BASE_CONFIG);
    expect(component.form.controls.ctxSize.value).toBe("32K");
    component.form.controls.ctxSize.setValue("128K");
    component.save();
    expect(saved().flags).toContain("--ctx 131072");

    // A cleared field parses to 0, which run-dsv41.sh would reject — emit nothing.
    component.form.controls.ctxSize.setValue("");
    component.save();
    expect(lastSaved().flags).not.toContain("--ctx 131072");
    expect(lastSaved().flags).not.toContain("--ctx 0");
  });

  it("keeps launcher arguments it has no field for, verbatim", () => {
    create({
      name: "a",
      type: "strata-dsv41",
      command: RUN_DSV41,
      flags: ["--pack", PACK, "--some-future-flag 3", "--dry-run"],
    });
    expect(component.form.controls.pack.value).toBe(PACK);
    expect(component.form.controls.extraFlags.value).toBe("--some-future-flag 3\n--dry-run");
    component.save();
    expect(saved().flags).toEqual([`--pack ${PACK}`, "--some-future-flag 3", "--dry-run"]);
  });

  it("keeps --engine, --rocm and --keys-ini verbatim now that they have no field", () => {
    create({
      name: "a",
      type: "strata-dsv41",
      command: RUN_DSV41,
      flags: [
        `--pack ${PACK}`,
        "--engine /opt/strata/build-dsv41-hip/strata-dsv41",
        "--rocm /opt/rocm-7.2.2",
        "--keys-ini ../llama/keys.ini",
      ],
    });
    // They are no longer structured fields, so they belong to the verbatim textarea…
    expect(component.form.controls.extraFlags.value).toBe(
      "--engine /opt/strata/build-dsv41-hip/strata-dsv41\n--rocm /opt/rocm-7.2.2\n--keys-ini ../llama/keys.ini",
    );
    // …and survive a save rather than being dropped.
    component.save();
    expect(saved().flags).toEqual([
      `--pack ${PACK}`,
      "--engine /opt/strata/build-dsv41-hip/strata-dsv41",
      "--rocm /opt/rocm-7.2.2",
      "--keys-ini ../llama/keys.ini",
    ]);
  });

  it("collapses the spaces typed into a card list before they reach argv", () => {
    create(null);
    component.form.controls.name.setValue("strata-dsv41-new");
    component.form.controls.command.setValue(RUN_DSV41);
    component.form.controls.gpus.setValue("0, 1 , 2");
    component.save();
    expect(saved().flags).toEqual(["--gpus 0,1,2"]);
  });

  it("warns that turning the drafter off does not free VRAM", () => {
    create(BASE_CONFIG);
    expect(component.isDsparkOff()).toBe(false);
    component.form.controls.dspark.setValue("off");
    expect(component.isDsparkOff()).toBe(true);
    component.save();
    expect(saved().flags).toContain("--dspark off");
  });

  it("hands the API key and friends to the environment textarea", () => {
    create({
      name: "a",
      type: "strata-dsv41",
      command: RUN_DSV41,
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
          name: "strata-dsv41-profiled",
          type: "strata-dsv41",
          command: RUN_DSV41,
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
    expect(component.isControlChanged("pack")).toBe(true);
    expect(component.isControlChanged("ctxSize")).toBe(true);
    expect(component.isControlChanged("gpus")).toBe(false);
    expect(component.isControlChanged("reserveMib")).toBe(true);
    expect(component.isControlChanged("cpuThreads")).toBe(false);
    expect(component.isSectionChanged("gpus", "cpuThreads")).toBe(false);
    expect(component.isSectionChanged("gpus", "pack")).toBe(true);
  });

  it("renders the card fields and the drafter warning wired to their controls", () => {
    create(BASE_CONFIG);
    const el = fixture.nativeElement as HTMLElement;

    const gpusInput = el.querySelector('input[formcontrolname="gpus"]') as HTMLInputElement;
    expect(gpusInput).not.toBeNull();
    expect(el.querySelector(".hint-warning")).toBeNull();

    component.form.controls.dspark.setValue("off");
    fixture.detectChanges();
    expect(el.querySelector(".hint-warning")?.textContent).toContain("does not free VRAM");
  });

  it("renames the service and refuses a name another config already holds", () => {
    create(BASE_CONFIG, [
      BASE_CONFIG,
      { name: "vllm-qwen", type: "vllm", command: "/bin/vllm", flags: [] },
    ]);
    const name = component.form.controls.name;

    expect(name.disabled).toBe(false);
    expect(name.valid).toBe(true);

    name.setValue("strata-dsv41-renamed");
    expect(name.valid).toBe(true);
    component.save();
    expect(lastSaved().name).toBe("strata-dsv41-renamed");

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
