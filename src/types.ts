export type Device = {
  connectionId?: string;
  source?: string;
  providerName?: string;
  stfOwner?: string | null;
  stfBusy?: boolean;
  boxOwner?: string;
  reservedByOther?: boolean;
  boxSession?: string;
  duplicateRoute?: boolean;
  lastCommand?: { type: string; state: string; at: string };
  serialHistory?: string[];
  id: string;
  hostId: string;
  serial: string;
  model: string;
  state: string;
  identityPending?: boolean;
  platform?: string;
  appleTransport?: string;
  deviceName?: string;
  systemVersion?: string;
  capabilities?: string[];
  readAt?: string;
  name?: string;
  groupId?: string | null;
  location?: string;
  note?: string;
  tags?: string[];
  battery?: number | null;
  android?: string;
  resolution?: string;
  lastSeen?: string | null;
  error?: string | null;
  ip?: string;
  storageFreeMb?: number | null;
  usbPath?: string | null;
};
export type Group = { id: string; name: string };
export type JobTarget = {
  finishedAt?: string;
  deviceId: string;
  state: string;
  evidence?: string;
  evidenceError?: string;
  evidenceInfo?: { at: string; sha256: string; deviceId: string };
  correlationId?: string;
  retryJobId?: string;
  asset?: { name: string; bytes: number; sha256: string };
  steps?: {
    command: {
      type: string;
      asset?: { name: string; bytes: number; sha256: string };
    };
    state: string;
    attempts: {
      state: string;
      id?: string;
      startedAt?: string;
      sentAt?: string;
      finishedAt?: string;
      actor?: string;
      correlationId?: string;
    }[];
  }[];
  step?: number;
  result?: string;
  error?: string;
};
export type Job = {
  id: string;
  action: { type: string; macroId?: string };
  state: string;
  createdAt: string;
  finishedAt?: string;
  targets: JobTarget[];
};
export type DeviceEvent = {
  id: string;
  deviceId: string;
  hostId: string;
  serial: string;
  from: string | null;
  to: string;
  at: string;
};
export type MacroStep = {
  type: string;
  text?: string;
  ms?: number;
  package?: string;
};
export type Macro = {
  id: string;
  name: string;
  version: number;
  retryCount?: number;
  history?: { version: number; steps: MacroStep[] }[];
  steps: MacroStep[];
};
export type Schedule = {
  id: string;
  macroId: string;
  deviceIds: string[];
  intervalMinutes: number;
  enabled: boolean;
  nextRunAt: string;
};
export type Host = {
  kind?: "stf" | "agent";
  metrics?: Record<string, unknown>;
  id: string;
  name: string;
  url?: string;
  state: string;
  error?: string | null;
  lastSeen?: string | null;
};
export type FleetProfile = {
  maxConcurrent: number;
  hostConcurrent: number;
  delayMs: number;
  timeoutMs: number;
  fps: number;
  mbps: number;
  width: number;
};
export type Settings = {
  profiles?: Record<string, FleetProfile>;
  delayMs?: number;
  timeoutMs?: number;
  sharedMode?: boolean;
  layout?: string[];
  captureFailures?: boolean;
  keys?: Record<string, string>;
  hostConcurrent?: number;
  fps?: number;
  width?: number;
  mbps?: number;
  sort?: string;
  snippets?: string;
  statusOnly?: boolean;
  language: string;
  theme: string;
  thumbnailInterval: number;
  maxConcurrent: number;
  downloadDir: string;
};
export type Snapshot = {
  audit?: {
    actor: string;
    correlationId: string;
    at: string;
    type: string;
    state: string;
    deviceId: string;
  }[];
  devices: Device[];
  groups: Group[];
  jobs: Job[];
  events: DeviceEvent[];
  macros: Macro[];
  schedules: Schedule[];
  hosts: Host[];
  tools: {
    errors?: Record<string, string>;
    adb: string | null;
    scrcpy: string | null;
  };
  settings: Settings;
  simulator: boolean;
  metrics: { memoryMb: number; uptimeSeconds: number; host: string };
};

declare global {
  interface Window {
    boxPhone: {
      linkRoutes(ids: string[], primary: string): Promise<void>;
      selectRoute(id: string, independent?: boolean): Promise<void>;
      testStf(input: {
        name: string;
        url: string;
        token: string;
      }): Promise<{ count: number }>;
      loginStf(id: string): Promise<void>;
      confirmNew(id: string): Promise<void>;
      reconcile(oldId: string, newId: string): Promise<void>;
      captureMany(ids: string[]): Promise<string[] | false>;
      reserve(id: string, minutes: number): Promise<void>;
      preview(input: Record<string, unknown>): Promise<
        {
          id: string;
          name: string;
          route?: string;
          source?: string;
          hostId?: string;
          providerName?: string;
          boxOwner?: string;
          stfOwner?: string;
          steps: {
            type: string;
            supported: boolean;
            text?: string;
            reason?: string;
          }[];
        }[]
      >;
      session(): Promise<{ required: boolean; role: string | null }>;
      login(token: string): Promise<{ role: string }>;
      logout(): Promise<void>;
      onLocked(cb: () => void): () => void;
      wireless(input: Record<string, unknown>): Promise<boolean>;
      helperInstall(id: string): Promise<unknown>;
      saveFolder(): Promise<void>;
      videoFile(input: Record<string, unknown>): Promise<string | null>;
      media(input: Record<string, unknown>): Promise<{
        handle: string;
        sequence: number;
        networkDelayed?: boolean;
        time: number;
        image: string | null;
      }>;
      snapshot(): Promise<Snapshot>;
      refresh(): Promise<Snapshot>;
      detail(id: string): Promise<Device>;
      action(input: {
        boxSession?: string;
        connectionId?: string;
        deviceId: string;
        action: Record<string, unknown>;
      }): Promise<unknown>;
      batch(input: {
        deviceIds: string[];
        action: Record<string, unknown>;
        timeoutMs?: number;
        values?: Record<string, string>;
        concurrency?: number;
        delayMs?: number;
      }): Promise<{ id: string }>;
      cancelJob(id: string): Promise<void>;
      retryFailed(
        id:
          | string
          | {
              id: string;
              ids: string[];
              confirmUnknown: boolean;
              step?: number;
              restart?: boolean;
            },
      ): Promise<{ id: string }>;
      setDevice(input: Record<string, unknown>): Promise<unknown>;
      setGroup(input: Record<string, unknown>): Promise<unknown>;
      deleteGroup(id: string): Promise<void>;
      screenshot(id: string): Promise<string>;
      saveScreenshot(id: string): Promise<boolean>;
      openMirror(id: string): Promise<unknown>;
      stopMirror(id: string): Promise<unknown>;
      startRecording(id: string): Promise<unknown>;
      stopRecording(id: string): Promise<unknown>;
      chooseFile(): Promise<string | null>;
      saveMacro(input: {
        id?: string;
        name: string;
        retryCount?: number;
        steps: MacroStep[];
      }): Promise<unknown>;
      runMacro(input: {
        macroId: string;
        deviceIds: string[];
      }): Promise<{ id: string }>;
      deleteMacro(id: string): Promise<void>;
      setSchedule(input: {
        id?: string;
        macroId: string;
        deviceIds: string[];
        intervalMinutes: number;
        enabled: boolean;
      }): Promise<unknown>;
      deleteSchedule(id: string): Promise<void>;
      addHost(input: {
        kind?: "stf" | "agent";
        name: string;
        url: string;
        token: string;
      }): Promise<unknown>;
      reauthHost(input: { hostId: string; token: string }): Promise<unknown>;
      removeHost(id: string): Promise<void>;
      setSettings(input: Partial<Settings>): Promise<unknown>;
      restorePrevious(): Promise<void>;
      exportData(): Promise<boolean>;
      importData(): Promise<boolean>;
      diagnostics(): Promise<boolean>;
      onUpdate(callback: (snapshot: Snapshot) => void): () => void;
    };
  }
}
