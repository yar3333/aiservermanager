import { Component, signal, computed, inject, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { HttpErrorResponse } from "@angular/common/http";
import { MatButtonModule } from "@angular/material/button";
import { MatChipsModule } from "@angular/material/chips";
import { MatDialog, MatDialogRef } from "@angular/material/dialog";
import { MatMenuModule } from "@angular/material/menu";
import { MatSnackBar } from "@angular/material/snack-bar";
import { firstValueFrom } from "rxjs";
import { ServiceService } from "../../services/service.service";
import { SelectedServiceService } from "../../services/selected-service.service";
import { ServiceListService } from "../../services/service-list.service";
import { SystemService } from "../../services/system.service";
import { ServerIdentityInfo } from "../../models/gpu";
import { ServiceAction, ServiceConfig, ServiceType } from "../../models/service";
import { ServiceDialogComponent, ServiceDialogData } from "./service-dialog/service-dialog.component";
import { ManagedServicesDialogComponent } from "./managed-services-dialog/managed-services-dialog.component";
import { ArchiveDialogComponent } from "./archive-dialog/archive-dialog.component";
import { AccountPasswordService } from "../../services/account-password.service";
import { LlamaServerDialogComponent, LlamaServerDialogData } from "./llama-server-dialog/llama-server-dialog.component";
import { VllmDialogComponent, VllmDialogData } from "./vllm-dialog/vllm-dialog.component";
import { AvalonDialogComponent, AvalonDialogData } from "./avalon-dialog/avalon-dialog.component";
import { StrataQwen3flashDialogComponent, StrataQwen3flashDialogData } from "./strata-qwen3flash-dialog/strata-qwen3flash-dialog.component";
import { StrataDsv41DialogComponent, StrataDsv41DialogData } from "./strata-dsv41-dialog/strata-dsv41-dialog.component";
import { StrataQwen4a3bDialogComponent, StrataQwen4a3bDialogData } from "./strata-qwen4a3b-dialog/strata-qwen4a3b-dialog.component";
import { MayaDialogComponent, MayaDialogData } from "./maya-dialog/maya-dialog.component";
import { MatIconModule } from "@angular/material/icon";

/** Merged service status + optional config for custom services. */
export interface ServiceWithConfig {
  name: string;
  running: boolean;
  enabled: boolean;
  /** Whether the service unit is registered in the OS. */
  installed: boolean;
  pid?: number;
  error?: string;
  /** Config for custom services, null for managed. */
  config: ServiceConfig | null;
  /** True if this is a custom service (has config). */
  hasConfig: boolean;
}

@Component({
  selector: "app-services",
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatChipsModule, MatMenuModule, MatIconModule],
  templateUrl: "./services.component.html",
  styleUrls: ["./services.component.scss"],
})
export class ServicesComponent implements OnInit {
  private serviceService = inject(ServiceService);
  private serviceList = inject(ServiceListService);
  private systemService = inject(SystemService);
  private accountPassword = inject(AccountPasswordService);
  protected selectedServiceService = inject(SelectedServiceService);
  private dialog = inject(MatDialog);
  private snackBar = inject(MatSnackBar);

  /** Managed services — shared store, refreshed here so the journal dropdown stays in sync. */
  readonly services = this.serviceList.services;
  readonly configs = signal<ServiceConfig[]>([]);
  readonly loading = signal(true);
  /**
   * Backend process answering these requests. An unelevated one is refused by
   * the OS, which otherwise surfaces as a bare "Access is denied" per action.
   */
  readonly serverIdentity = signal<ServerIdentityInfo | null>(null);
  /** Name + action currently being processed — prevents double-click. */
  readonly busy = signal<{ name: string; action: ServiceAction | "install" } | null>(null);

  /** Merged list: custom services + managed services with config. */
  readonly unified = computed<ServiceWithConfig[]>(() => {
    const svcList = this.services();
    const cfgList = this.configs();
    const cfgMap = new Map<string, ServiceConfig>();
    for (const c of cfgList) cfgMap.set(c.name, c);

    const customServices: ServiceWithConfig[] = svcList
      .filter((s) => cfgMap.has(s.name))
      .map((s) => {
        const config = cfgMap.get(s.name) ?? null;
        return {
          name: s.name,
          running: s.running,
          enabled: s.enabled,
          installed: s.installed,
          pid: s.pid,
          error: s.error,
          config,
          hasConfig: true,
        };
      });

    const managedServices: ServiceWithConfig[] = svcList
      .filter((s) => !cfgMap.has(s.name))
      .map((s): ServiceWithConfig => ({ ...s, config: null, hasConfig: false }));

    return [...customServices, ...managedServices];
  });

  /** Quick filter by service name (case-insensitive substring). */
  readonly filter = signal("");
  readonly filtered = computed(() => {
    const q = this.filter().trim().toLowerCase();
    const list = this.unified();
    return q ? list.filter((s) => s.name.toLowerCase().includes(q)) : list;
  });

  onFilterInput(event: Event): void {
    this.filter.set((event.target as HTMLInputElement).value);
  }

  ngOnInit(): void {
    this.load();
    this.loadServerIdentity();
  }

  /** One-shot — elevation of a running backend process cannot change. */
  private loadServerIdentity(): void {
    this.systemService
      .getSystemInfo()
      .then((info) => this.serverIdentity.set(info.server ?? null))
      .catch(() => this.serverIdentity.set(null));
  }

  /** The answering backend is known not to be able to control OS services. */
  readonly backendUnprivileged = computed(() => {
    const identity = this.serverIdentity();
    return identity !== null && !identity.privileged;
  });

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      await this.serviceList.refresh();
      this.configs.set(await firstValueFrom(this.serviceService.fetchConfigs()));
    } catch (err) {
      console.error("[ServicesComponent] load error:", err);
    } finally {
      this.loading.set(false);
    }
  }

  async control(name: string, action: ServiceAction): Promise<void> {
    const current = this.busy();
    if (current && current.name === name && current.action === action) return;
    this.selectedServiceService.select(name);
    this.busy.set({ name, action });
    try {
      const result = await firstValueFrom(this.serviceService.control(name, action));
      if (result.error) {
        this.showError(`${name}: ${result.error}`);
      }
      await this.load();
    } catch (err) {
      this.showError(`${name}: ${this.errorText(err)}`);
    } finally {
      this.busy.set(null);
    }
  }

  /** Install the systemd unit for a custom service that has a config but no unit yet. */
  async installService(name: string): Promise<void> {
    const current = this.busy();
    if (current && current.name === name && current.action === "install") return;

    const password = await this.accountPassword.askFor(this.configOf(name));
    if (password === null) return;

    this.selectedServiceService.select(name);
    this.busy.set({ name, action: "install" });
    try {
      const result = await firstValueFrom(this.serviceService.installService(name, password ?? undefined));
      if (result.error) {
        this.showError(`${name}: ${result.error}`);
      }
      await this.load();
    } catch (err) {
      this.showError(`Install "${name}": ${this.errorText(err)}`);
    } finally {
      this.busy.set(null);
    }
  }

  private configOf(name: string): ServiceConfig | undefined {
    return this.configs().find((c) => c.name === name);
  }

  /**
   * Re-create the OS service from its current config. Needed after editing a
   * config, and re-registration stops a running instance — hence the confirm,
   * but only for a running service: a stopped one has nothing to lose.
   */
  async reinstallService(svc: ServiceWithConfig): Promise<void> {
    if (svc.running && !confirm(`Reinstall running service "${svc.name}" from its current config? It will be stopped.`)) return;
    await this.installService(svc.name);
  }

  private showError(message: string): void {
    this.snackBar.open(message, "Dismiss", {
      duration: 8000,
      horizontalPosition: "center",
      verticalPosition: "top",
    });
  }

  /** Extract a human-readable message — the backend sends { error: string } on failures. */
  private errorText(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error as { error?: string } | null;
      return body?.error ?? err.message;
    }
    return String(err);
  }

  manageServices(): void {
    const ref = this.dialog.open(ManagedServicesDialogComponent, { maxWidth: "600px" });
    ref.afterClosed().subscribe((result) => {
      if (result) {
        this.load();
      }
    });
  }

  archiveServices(): void {
    const ref = this.dialog.open(ArchiveDialogComponent, { minWidth: "560px" });
    ref.afterClosed().subscribe((result) => {
      if (result) {
        this.load();
      }
    });
  }

  addService(type: ServiceType): void {
    this.openDialog(null, type);
  }

  editService(svc: ServiceWithConfig): void {
    this.selectedServiceService.select(svc.name);
    this.openDialog(svc.config, svc.config?.type);
  }

  cloneService(svc: ServiceWithConfig): void {
    if (!svc.config) return;
    const cloneConfig: ServiceConfig = { ...svc.config, name: this.uniqueCloneName(svc.name) };
    this.openDialog(cloneConfig, cloneConfig.type, true);
  }

  /** Suggest a name for the clone that doesn't collide with existing configs. */
  private uniqueCloneName(name: string): string {
    const existing = new Set(this.configs().map((c) => c.name));
    if (!existing.has(`${name}-copy`)) return `${name}-copy`;
    let i = 2;
    while (existing.has(`${name}-copy-${i}`)) i++;
    return `${name}-copy-${i}`;
  }

  async deleteService(name: string): Promise<void> {
    if (!confirm(`Delete service "${name}"? Its systemd unit will be uninstalled and the config removed.`)) return;
    this.selectedServiceService.select(name);
    try {
      await firstValueFrom(this.serviceService.deleteConfig(name));
      await this.load();
    } catch (err) {
      this.showError(`Delete "${name}": ${this.errorText(err)}`);
    }
  }

  /** Move a custom service to the archive: stop, uninstall the unit, shelve its config. */
  async archiveService(svc: ServiceWithConfig): Promise<void> {
    const name = svc.name;
    // A running service keeps running until archived, so only it needs a warning.
    if (svc.running && !confirm(`Move running service "${name}" to the archive? It will be stopped, uninstalled, and its config shelved. You can restore it from the archive.`)) return;
    this.selectedServiceService.select(name);
    try {
      await firstValueFrom(this.serviceService.archiveService(name));
      await this.load();
    } catch (err) {
      this.showError(`Archive "${name}": ${this.errorText(err)}`);
    }
  }

  hasFlags(cfg: ServiceConfig): boolean {
    return cfg.flags.length > 0;
  }

  private openDialog(config: ServiceConfig | null, forceType?: ServiceType, clone = false): void {
    const type = forceType ?? config?.type ?? "generic";

    if (type === "llama-server") {
      const data: LlamaServerDialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(LlamaServerDialogComponent, { data, minWidth: "800px" });
      this.handleDialogResult(ref, config, clone);
    } else if (type === "vllm") {
      const data: VllmDialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(VllmDialogComponent, { data, minWidth: "800px" });
      this.handleDialogResult(ref, config, clone);
    } else if (type === "avalon") {
      const data: AvalonDialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(AvalonDialogComponent, { data, minWidth: "800px" });
      this.handleDialogResult(ref, config, clone);
    } else if (type === "strata-qwen3flash") {
      const data: StrataQwen3flashDialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(StrataQwen3flashDialogComponent, { data, minWidth: "800px" });
      this.handleDialogResult(ref, config, clone);
    } else if (type === "strata-dsv41") {
      const data: StrataDsv41DialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(StrataDsv41DialogComponent, { data, minWidth: "800px" });
      this.handleDialogResult(ref, config, clone);
    } else if (type === "strata-qwen4a3b") {
      const data: StrataQwen4a3bDialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(StrataQwen4a3bDialogComponent, { data, minWidth: "800px" });
      this.handleDialogResult(ref, config, clone);
    } else if (type === "maya") {
      const data: MayaDialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(MayaDialogComponent, { data, minWidth: "800px" });
      this.handleDialogResult(ref, config, clone);
    } else {
      const data: ServiceDialogData = { config, allConfigs: this.configs(), clone };
      const ref = this.dialog.open(ServiceDialogComponent, { data, minWidth: "1000px" });
      this.handleDialogResult(ref, config, clone);
    }
  }

  private handleDialogResult(
    ref: MatDialogRef<
      | LlamaServerDialogComponent
      | ServiceDialogComponent
      | VllmDialogComponent
      | AvalonDialogComponent
      | StrataQwen3flashDialogComponent
      | StrataDsv41DialogComponent
      | StrataQwen4a3bDialogComponent
      | MayaDialogComponent
    >,
    config: ServiceConfig | null,
    clone = false,
  ): void {
    ref.afterClosed().subscribe(async (result: ServiceConfig | undefined) => {
      if (!result) return;

      // Saving re-registers the service, so an account change needs its password now.
      const password = await this.accountPassword.askFor(result);
      if (password === null) return;
      const payload: ServiceConfig = password ? { ...result, runAsPassword: password } : result;

      try {
        if (clone) {
          // Clone: create a new service, keep the original untouched.
          await firstValueFrom(this.serviceService.saveConfig(payload));
        } else {
          const oldName = config?.name ?? null;
          const isNameChange = oldName !== null && oldName !== result.name;

          if (isNameChange) {
            // Capture old service state before destruction
            const oldService = this.unified().find((s) => s.name === oldName);
            const wasRunning = oldService?.running ?? false;
            const wasEnabled = oldService?.enabled ?? false;

            // Delete old service (stops + uninstalls + removes config)
            await firstValueFrom(this.serviceService.deleteConfig(oldName!));

            // Create new service with new name
            await firstValueFrom(this.serviceService.saveConfig(payload));

            // Restore enabled state
            if (wasEnabled) {
              await firstValueFrom(this.serviceService.control(result.name, "enable"));
            }

            // Restore running state
            if (wasRunning) {
              await firstValueFrom(this.serviceService.control(result.name, "start"));
            }
          } else {
            // Create or update (no name change)
            await firstValueFrom(this.serviceService.saveConfig(payload));
          }
        }
      } catch (err) {
        this.showError(`Save: ${this.errorText(err)}`);
      } finally {
        await this.load();
      }
    });
  }
}
