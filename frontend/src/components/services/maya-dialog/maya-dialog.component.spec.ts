import { ComponentFixture, TestBed } from "@angular/core/testing";
import { signal, WritableSignal } from "@angular/core";
import { MatDialogRef, MAT_DIALOG_DATA } from "@angular/material/dialog";
import { of } from "rxjs";
import { MayaDialogComponent, MayaDialogData } from "./maya-dialog.component";
import { ServiceConfig } from "../../../models/service";
import { ServiceService } from "../../../services/service.service";
import { SystemService } from "../../../services/system.service";
import { GpuService } from "../../../services/gpu.service";
import { Gpu } from "../../../models/gpu";

const RUN_MAYA = "/home/yar/MyDocs/AiChat/maya/run.sh";
const CONFIG_JSON = "/home/yar/MyDocs/AiChat/maya/maya-exl3-4.05bpw-hip.json";

/** The live service: four cards, half a megabyte of context, KV streamed with a 20 GiB window. */
const BASE_CONFIG: ServiceConfig = {
  name: "maya-glm5_3_flash-exl3-4gpu-512k",
  type: "maya",
  command: RUN_MAYA,
  flags: [
    "--port 4239",
    "--gpus 0,1,2,3",
    "--vram-reserve-mib 1024",
    "--ctx 524288",
    "--kv-streaming on",
    "--kv-resident 20480",
  ],
  environment: { ROCM_PATH: "/opt/rocm-7.2.2" },
  user: "yar",
};

const GPUS: Gpu[] = [
  { index: 0, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 0, vramTotal: 24, pciBusId: "03:00.0" },
  { index: 1, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 1, vramTotal: 24, pciBusId: "04:00.0" },
  { index: 2, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 2, vramTotal: 24, pciBusId: "05:00.0" },
  { index: 3, vendor: "AMD", brand: "MSI", name: "Radeon RX 7900 XTX", gpuIndex: 3, vramTotal: 24, pciBusId: "06:00.0" },
];

describe("MayaDialogComponent", () => {
  let fixture: ComponentFixture<MayaDialogComponent>;
  let component: MayaDialogComponent;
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
    const data: MayaDialogData = { config, allConfigs, clone };
    TestBed.configureTestingModule({
      imports: [MayaDialogComponent],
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
    fixture = TestBed.createComponent(MayaDialogComponent);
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
    component.form.controls.name.setValue("maya-test");
    component.form.controls.command.setValue(RUN_MAYA);
    expect(component.form.valid).toBe(true);
  });

  it("populates the fields an existing config sets and leaves the rest to the installed config", () => {
    create(BASE_CONFIG);
    const f = component.form.controls;
    expect(f.gpus.value).toBe("0,1,2,3");
    expect(f.ctxSize.value).toBe("512K");
    expect(f.kvStreaming.value).toBe("on");
    expect(f.kvResident.value).toBe("20480");
    expect(f.vramReserveMib.value).toBe("1024");
    expect(f.port.value).toBe(4239);
    // untouched: run.sh reads these from maya-exl3-4.05bpw-hip.json
    expect(f.config.value).toBe("");
    expect(f.prefill.value).toBe("");
    expect(f.expertCache.value).toBe("");
    expect(f.parallel.value).toBe("");
    expect(f.engineEnv.value).toBe("");
    expect(f.vision.value).toBe("");
    expect(f.ablation.value).toBe("");
    expect(f.reasoningEffort.value).toBe("");
    expect(f.host.value).toBe("127.0.0.1");
    expect(f.log.value).toBe("");
    expect(f.envText.value).toBe("ROCM_PATH=/opt/rocm-7.2.2\n");
    expect(f.user.value).toBe("yar");
  });

  it("round-trips the config flag for flag, in the order the launcher help lists them", () => {
    create(BASE_CONFIG);
    component.save();
    expect(saved().type).toBe("maya");
    expect(saved().command).toBe(RUN_MAYA);
    // --port 4239 is run.sh's own default, so it is not written back.
    expect(saved().flags).toEqual([
      "--gpus 0,1,2,3",
      "--ctx 524288",
      "--kv-streaming on",
      "--kv-resident 20480",
      "--vram-reserve-mib 1024",
    ]);
    expect(saved().environment).toEqual({ ROCM_PATH: "/opt/rocm-7.2.2" });
    expect(saved().user).toBe("yar");
  });

  it("emits nothing but the command for an untouched new service", () => {
    create(null);
    component.form.controls.name.setValue("maya-new");
    component.form.controls.command.setValue(RUN_MAYA);
    component.save();
    expect(saved().flags).toEqual([]);
    expect(saved().environment).toBeUndefined();
  });

  it("emits a switch only when it is picked, not while it stays on the config's value", () => {
    create(null);
    component.form.controls.name.setValue("maya-new");
    component.form.controls.command.setValue(RUN_MAYA);
    component.save();
    expect(saved().flags).toEqual([]);

    component.form.controls.vision.setValue("off");
    component.form.controls.ablation.setValue("on");
    component.form.controls.reasoningEffort.setValue("low");
    component.form.controls.kvStreaming.setValue("off");
    component.save();
    expect(lastSaved().flags).toEqual([
      "--kv-streaming off",
      "--vision off",
      "--ablation on",
      "--reasoning-effort low",
    ]);
  });

  it("writes each engine setting back as its own --env flag", () => {
    create({
      name: "maya-tuned",
      type: "maya",
      command: RUN_MAYA,
      flags: ["--env MAYA_GLM_RESERVE_MB=3072", "--env MAYA_GLM_RAM_HEADROOM_GB=16", "--ctx 131072"],
    });
    expect(component.form.controls.engineEnv.value).toBe(
      "MAYA_GLM_RESERVE_MB=3072\nMAYA_GLM_RAM_HEADROOM_GB=16",
    );

    component.form.controls.engineEnv.setValue("MAYA_GLM_RESERVE_MB=4096\n# tuned later\nKEYWITHOUTVALUE\n");
    component.save();
    expect(lastSaved().flags).toEqual(["--ctx 131072", "--env MAYA_GLM_RESERVE_MB=4096"]);
  });

  it("keeps launcher arguments it has no field for, verbatim", () => {
    create({
      name: "a",
      type: "maya",
      command: RUN_MAYA,
      flags: [
        "--gpus 0,1",
        "--python /home/yar/MyDocs/AiChat/maya/.venv/bin/python",
        "--keys-ini ../llama/keys.ini",
        "--some-future-flag 3",
      ],
    });
    expect(component.form.controls.gpus.value).toBe("0,1");
    expect(component.form.controls.extraFlags.value).toBe(
      "--python /home/yar/MyDocs/AiChat/maya/.venv/bin/python\n--keys-ini ../llama/keys.ini\n--some-future-flag 3",
    );
    component.save();
    expect(saved().flags).toEqual([
      "--gpus 0,1",
      "--python /home/yar/MyDocs/AiChat/maya/.venv/bin/python",
      "--keys-ini ../llama/keys.ini",
      "--some-future-flag 3",
    ]);
  });

  it("collapses the spaces typed into a card list before they reach argv", () => {
    create(null);
    component.form.controls.name.setValue("maya-new");
    component.form.controls.command.setValue(RUN_MAYA);
    component.form.controls.gpus.setValue("0, 1 , 2");
    component.save();
    expect(saved().flags).toEqual(["--gpus 0,1,2"]);
  });

  it("formats the context and emits the raw token count", () => {
    create(BASE_CONFIG);
    expect(component.form.controls.ctxSize.value).toBe("512K");
    component.form.controls.ctxSize.setValue("128K");
    component.save();
    expect(saved().flags).toContain("--ctx 131072");

    // A cleared field means the installed config's value — run.sh would reject 0.
    component.form.controls.ctxSize.setValue("");
    component.save();
    expect(lastSaved().flags).not.toContain("--ctx 131072");
    expect(lastSaved().flags).not.toContain("--ctx 0");
  });

  it("emits a 0 for the fields whose launcher default lives in the config", () => {
    create(BASE_CONFIG);
    component.form.controls.kvResident.setValue("0");
    component.form.controls.parallel.setValue("1");
    component.save();
    expect(saved().flags).toContain("--kv-resident 0");
    expect(saved().flags).toContain("--parallel 1");
  });

  it("warns when the bind address leaves loopback and when vision is dropped", () => {
    create(BASE_CONFIG);
    expect(component.isPublicHost()).toBe(false);
    expect(component.isVisionOff()).toBe(false);

    component.form.controls.host.setValue("0.0.0.0");
    expect(component.isPublicHost()).toBe(true);

    component.form.controls.host.setValue("localhost");
    expect(component.isPublicHost()).toBe(false);

    component.form.controls.vision.setValue("off");
    expect(component.isVisionOff()).toBe(true);

    component.form.controls.kvStreaming.setValue("off");
    expect(component.isKvStreamingOff()).toBe(true);
  });

  it("hands the API key and friends to the environment textarea, apart from --env", () => {
    create({
      name: "a",
      type: "maya",
      command: RUN_MAYA,
      flags: ["--env MAYA_GLM_RESERVE_MB=3072"],
      environment: { API_KEY: "sk-x", ROCM_PATH: "/opt/rocm-7.2.2" },
    });
    expect(component.form.controls.envText.value).toBe("API_KEY=sk-x\nROCM_PATH=/opt/rocm-7.2.2\n");
    component.form.controls.envText.setValue("API_KEY=sk-y\n# note\nBROKEN\n");
    component.save();
    expect(saved().environment).toEqual({ API_KEY: "sk-y" });
    // The engine settings are a separate field and survive the save.
    expect(saved().flags).toEqual(["--env MAYA_GLM_RESERVE_MB=3072"]);
  });

  it("offers the runtime card numbers of this host and the configs other services use", () => {
    create(
      null,
      [
        BASE_CONFIG,
        { name: "maya-other", type: "maya", command: RUN_MAYA, flags: [`--config ${CONFIG_JSON}`] },
      ],
    );
    expect(component.gpuSummary()).toContain("0 — Radeon RX 7900 XTX");
    expect(component.existingConfigPaths()).toEqual([CONFIG_JSON]);
  });

  it("preserves workingDirectory and stopCommand, which have no field here", () => {
    create({ ...BASE_CONFIG, workingDirectory: "/home/yar/MyDocs/AiChat/maya", stopCommand: "/bin/true" });
    component.save();
    expect(saved().workingDirectory).toBe("/home/yar/MyDocs/AiChat/maya");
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
    expect(component.isControlChanged("port")).toBe(false);
    expect(component.isControlChanged("host")).toBe(false);
    expect(component.isControlChanged("kvStreaming")).toBe(true);
    expect(component.isSectionChanged("port", "host")).toBe(false);
    expect(component.isSectionChanged("port", "gpus")).toBe(true);
  });

  it("renders the fields wired to their controls and the warnings on demand", () => {
    create(BASE_CONFIG);
    const el = fixture.nativeElement as HTMLElement;

    const gpusInput = el.querySelector('input[formcontrolname="gpus"]') as HTMLInputElement;
    expect(gpusInput).not.toBeNull();
    expect(gpusInput.value).toBe("0,1,2,3");
    expect(el.querySelectorAll(".hint-warning")).toHaveLength(0);

    component.form.controls.host.setValue("0.0.0.0");
    fixture.detectChanges();
    expect(el.querySelector(".hint-warning")?.textContent).toContain("puts the model on the network");
  });

  it("renames the service and refuses a name another config already holds", () => {
    create(BASE_CONFIG, [
      BASE_CONFIG,
      { name: "vllm-qwen", type: "vllm", command: "/bin/vllm", flags: [] },
    ]);
    const name = component.form.controls.name;

    expect(name.disabled).toBe(false);
    expect(name.valid).toBe(true);

    name.setValue("maya-renamed");
    expect(name.valid).toBe(true);
    component.save();
    expect(lastSaved().name).toBe("maya-renamed");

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
