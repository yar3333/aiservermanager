/** Every type a config file may declare. */
export const SERVICE_TYPES = [
  "generic",
  "llama-server",
  "vllm",
  "avalon",
  "strata-qwen3flash",
  "strata-dsv41",
  "strata-qwen4a3b",
  "maya",
] as const;

/** Service type: generic (arbitrary), llama-server, vllm, avalon, strata-qwen3flash, strata-dsv41, strata-qwen4a3b or maya (structured configs). */
export type ServiceType = (typeof SERVICE_TYPES)[number];

/** Valid environment variable name (POSIX / systemd rule). */
const ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Valid systemd user/group name (subset accepted by the unit file). */
export const USER_GROUP_REGEX = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;

/**
 * Account a Windows service may run as: a bare name (local account),
 * DOMAIN\name, .\name or name@domain (UPN). systemd accepts USER_GROUP_REGEX
 * only, so the platform controllers decide which forms they can pass through.
 */
export const SERVICE_ACCOUNT_REGEX =
  /^[A-Za-z0-9_.$@-]{1,128}(?:\\[A-Za-z0-9_.$-]{1,128})?$/;

/** Whether the value names an account on either platform. */
export function isServiceAccount(value: string): boolean {
  return USER_GROUP_REGEX.test(value) || SERVICE_ACCOUNT_REGEX.test(value);
}

/** Supported systemd Restart= values. */
export const RESTART_VALUES = [
  "no",
  "on-success",
  "on-failure",
  "on-abnormal",
  "on-watchdog",
  "on-abort",
  "always",
] as const;

export type ServiceRestart = (typeof RESTART_VALUES)[number];

/** Extra settings passed to ServiceController.install() when writing the unit. */
export interface InstallOptions {
  /** Environment variables for the service process. */
  environment?: Record<string, string>;
  /** Run the service as this user (systemd User= / Windows service account). */
  user?: string;
  /** Run the service as this group (systemd Group=). Ignored on Windows. */
  group?: string;
  /**
   * Password of the Windows service account. WinSW needs it to register the
   * service so the Service Control Manager can log the account on; systemd
   * does not have the concept and ignores it.
   */
  runAsPassword?: string;
  /**
   * Command that stops the service (systemd ExecStop= / WinSW <stopexecutable>).
   * Needed when the program ignores the OS stop signal — for example a .cmd
   * launcher whose real workload is a detached child process.
   */
  stopCommand?: string;
  /** Restart policy (systemd Restart=). Defaults to "no". */
  restart?: ServiceRestart;
  /** Working directory of the service process (systemd WorkingDirectory=). */
  workingDirectory?: string;
  /** Program to launch, kept separate from its arguments for non-shell hosts (WinSW). */
  executable?: string;
  /** CLI argument fragments of the service, in order. */
  args?: string[];
}

/** Build install options (environment + run-as settings) from a service config. */
export function buildInstallOptions(cfg: ServiceConfig): InstallOptions {
  return {
    environment: cfg.environment,
    user: cfg.user,
    group: cfg.group,
    runAsPassword: cfg.runAsPassword,
    stopCommand: cfg.stopCommand,
    restart: cfg.restart,
    workingDirectory: cfg.workingDirectory,
    executable: cfg.command,
    args: cfg.flags,
  };
}

/** Service config loaded from ~/.config/aiservermanager/services/<name>.conf */
export interface ServiceConfig {
  /** Full systemd service name (e.g. "llama-server", "my-ai-worker") */
  name: string;
  /** Service type. Defaults to "generic" for backward compatibility. */
  type?: ServiceType;
  /** Absolute path to the executable (e.g. /home/yar/WinProg/llama-vulkan/llama-server) */
  command: string;
  /** CLI arguments as a list of raw strings (e.g. ["--model", "/path/to/model.gguf"]) */
  flags: string[];
  /** Extra environment variables passed to the service process (KEY → value). */
  environment?: Record<string, string>;
  /** Run the service as this user (systemd User= / Windows service account). Unset → root / LocalSystem. */
  user?: string;
  /** Run the service as this group (systemd Group=). Ignored on Windows. */
  group?: string;
  /**
   * Password of the Windows service account, carried from the save request to
   * the installer only. It is never read from or written to the config file —
   * see parseConfigFile/serializeConfig — so every re-registration needs it
   * again, and the Service Control Manager keeps its own protected copy.
   */
  runAsPassword?: string;
  /** Command that stops the service (systemd ExecStop= / WinSW <stopexecutable>). */
  stopCommand?: string;
  /** Restart policy (systemd Restart=). Unset → "no" (systemd default). */
  restart?: ServiceRestart;
  /** Working directory of the service process. Unset → platform default. */
  workingDirectory?: string;
}

/**
 * Parse a config file into a ServiceConfig. Lines with "type=", "command=",
 * "unit.user=", "unit.group=", "unit.password=", "unit.stop=", "unit.restart=",
 * "unit.cwd=" or "env.KEY=" are metadata; every other non-empty line is a raw
 * CLI argument.
 */
export function parseConfigFile(name: string, raw: string): ServiceConfig {
  const flags: string[] = [];
  const environment: Record<string, string> = {};
  let command = "";
  let type: ServiceType | undefined;
  let user: string | undefined;
  let group: string | undefined;
  let stopCommand: string | undefined;
  let restart: ServiceRestart | undefined;
  let workingDirectory: string | undefined;

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("type=")) {
      const val = trimmed.slice("type=".length).trim();
      if ((SERVICE_TYPES as readonly string[]).includes(val)) {
        type = val as ServiceType;
      }
    } else if (trimmed.startsWith("command=")) {
      command = trimmed.slice("command=".length).trim();
    } else if (trimmed.startsWith("unit.user=")) {
      const val = trimmed.slice("unit.user=".length).trim();
      if (isServiceAccount(val)) user = val;
    } else if (trimmed.startsWith("unit.group=")) {
      const val = trimmed.slice("unit.group=".length).trim();
      if (USER_GROUP_REGEX.test(val)) group = val;
    } else if (trimmed.startsWith("unit.password=")) {
      // Deliberately dropped: the account password is never kept on disk, it
      // arrives with the save request and is handed to WinSW once. Reading the
      // key here only stops such a line from becoming a CLI argument.
    } else if (trimmed.startsWith("unit.stop=")) {
      const val = trimmed.slice("unit.stop=".length).trim();
      if (val) stopCommand = val;
    } else if (trimmed.startsWith("unit.restart=")) {
      const val = trimmed.slice("unit.restart=".length).trim();
      if ((RESTART_VALUES as readonly string[]).includes(val)) {
        restart = val as ServiceRestart;
      }
    } else if (trimmed.startsWith("unit.cwd=")) {
      const val = trimmed.slice("unit.cwd=".length).trim();
      if (val) workingDirectory = val;
    } else if (trimmed.startsWith("env.")) {
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx > 0) {
        const key = trimmed.slice("env.".length, eqIdx).trim();
        if (ENV_KEY_REGEX.test(key)) {
          environment[key] = trimmed.slice(eqIdx + 1);
        }
      }
    } else {
      flags.push(trimmed);
    }
  }

  const envKeys = Object.keys(environment);
  return {
    name,
    type,
    command,
    flags,
    environment: envKeys.length ? environment : undefined,
    user,
    group,
    stopCommand,
    restart,
    workingDirectory,
  };
}

/**
 * Serialize a ServiceConfig back to a config file string.
 *
 * The account password is intentionally not written: it is only ever sent with
 * a save request and handed to WinSW during registration, so nothing readable
 * is left behind. Re-registering the service therefore asks for it again.
 */
export function serializeConfig(cfg: ServiceConfig): string {
  const lines: string[] = [];
  if (cfg.type) {
    lines.push(`type=${cfg.type}`);
  }
  lines.push(`command=${cfg.command}`);
  if (cfg.user && isServiceAccount(cfg.user)) {
    lines.push(`unit.user=${cfg.user}`);
  }
  if (cfg.group && USER_GROUP_REGEX.test(cfg.group)) {
    lines.push(`unit.group=${cfg.group}`);
  }
  if (cfg.restart && (RESTART_VALUES as readonly string[]).includes(cfg.restart)) {
    lines.push(`unit.restart=${cfg.restart}`);
  }
  if (cfg.workingDirectory) {
    lines.push(`unit.cwd=${cfg.workingDirectory}`);
  }
  if (cfg.stopCommand && !/[\r\n]/.test(cfg.stopCommand)) {
    lines.push(`unit.stop=${cfg.stopCommand}`);
  }
  if (cfg.environment) {
    for (const [key, value] of Object.entries(cfg.environment)) {
      if (ENV_KEY_REGEX.test(key) && !/[\r\n]/.test(value)) {
        lines.push(`env.${key}=${value}`);
      }
    }
  }
  for (const flag of cfg.flags) {
    lines.push(flag);
  }
  return lines.join("\n") + "\n";
}

/**
 * Build systemd `Environment=` unit lines for the given variables.
 * Values are double-quoted with backslash/quote escaping; `%` is doubled
 * because systemd expands % specifiers even inside Environment= values.
 */
export function buildEnvironmentLines(environment: Record<string, string>): string[] {
  return Object.entries(environment)
    .filter(([key]) => ENV_KEY_REGEX.test(key))
    .map(([key, value]) => {
      const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%");
      return `Environment=${key}="${escaped}"`;
    });
}

/** Build the full ExecStart command from a service config. */
export function buildExecStart(cfg: ServiceConfig): string {
  return cfg.flags.length ? `${cfg.command} ${cfg.flags.join(" ")}` : cfg.command;
}
