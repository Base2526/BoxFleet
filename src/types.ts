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
  slot?: number | null;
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
      destination?: string;
    };
    state: string;
    result?: string;
    error?: string;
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
  paused?: boolean;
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
  minMs?: number;
  maxMs?: number;
  times?: number;
  steps?: MacroStep[];
  package?: string;
};
export type Macro = {
  id: string;
  name: string;
  version: number;
  retryCount?: number;
  speed?: number;
  kind?: "script";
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
export type VideoQaSource = { id: string; platform: "facebook" | "instagram" | "tiktok" | "shopee";
  kind: "page" | "account" | "shop"; label: string; url: string; active: boolean; createdAt: string };
export type VideoQaVideo = { id: string; sourceId: string; kind: "video" | "reel" | "live";
  label: string; url: string; order: number; expectedSeconds: number | null; active: boolean; createdAt: string };
export type VideoQaViewer = { id: string; deviceId: string; platform: VideoQaSource["platform"];
  label: string; active: boolean; createdAt: string };
export type VideoQaPlan = { id: string; name: string; mode: "distribute" | "compare"; videoIds: string[];
  deviceIds: string[]; maxRounds: number; startsAt: string; roundIntervalMinutes: number; endsAt: string;
  autoQueue?: boolean; autoActorId?: string; autoQueuedAt?: string; autoRunId?: string;
  autoQueueStoppedReason?: "timeout" | "owner_unavailable"; createdAt: string };
export type VideoQaItem = { id: string; videoId: string; deviceId: string; round: number; state: string;
  startedAt?: string; updatedAt?: string; finishedAt?: string; evidence?: string; reasonCode?: string; correlationId?: string;
  lastFrameAt?: string; frameSamples?: number; frameChanges?: number; platform?: VideoQaSource["platform"];
  sourceId?: string; sourceLabel?: string; videoLabel?: string; viewerLabel?: string | null;
  deviceModel?: string | null; contentFingerprint?: string };
export type VideoQaRun = { id: string; planId: string; state: string; paused?: boolean; startedAt: string;
  finishedAt?: string; startsAt: string; roundIntervalMinutes: number; endsAt: string; items: VideoQaItem[] };
export type Host = {
  kind?: "stf" | "agent";
  logStatus?: { writable: boolean; writeFailures: number; queueDropped: number;
    previousRunIncompleteObserved: boolean } | null;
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
  videoQaSources: VideoQaSource[];
  videoQaVideos: VideoQaVideo[];
  videoQaViewers: VideoQaViewer[];
  videoQaPlans: VideoQaPlan[];
  videoQaRuns: VideoQaRun[];
  videoQaRunsPruned: number;
  videoQaCapabilities: Record<VideoQaSource["platform"], { automaticOpen: boolean;
    automaticTargetVerification: boolean; automaticPlaybackVerification: boolean; automaticCompletion: boolean;
    operatorObservation: boolean; frameChangeSample: boolean; reason: string }>;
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
  commands: { id: string; name: string; action: Record<string, unknown> }[];
  schedules: Schedule[];
  hosts: Host[];
  tools: {
    errors?: Record<string, string>;
    adb: string | null;
    scrcpy: string | null;
    adbKeyConfigured?: boolean;
  };
  settings: Settings;
  simulator: boolean;
  diagnosticStatus?: { writable: boolean; writeFailures: number; queueDropped: number;
    pending: number; previousRunIncompleteObserved: boolean } | null;
  metrics: { memoryMb: number; uptimeSeconds: number; host: string; hostFreeMiB?: number; cpuPercent?: number | null;
    usbThroughput?: number | null; usbSource?: string; usbThroughputUnit?: string };
};

declare global {
  interface Window {
    boxFleet: {
      hostPlatform: string;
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
      probe60(input: { deviceId: string; connectionId?: string }): Promise<{ supported: boolean; measuredFps: number; reason: string }>;
      snapshot(): Promise<Snapshot>;
      refresh(): Promise<Snapshot>;
      detail(id: string): Promise<Device>;
      action(input: {
        boxSession?: string;
        connectionId?: string;
        deviceId: string;
        action: Record<string, unknown>;
      }): Promise<unknown>;
      appMutate(input: { deviceId: string; type: "app-clear" | "app-uninstall"; package: string; connectionId?: string }): Promise<unknown>;
      batch(input: {
        deviceIds: string[];
        action: Record<string, unknown>;
        timeoutMs?: number;
        values?: Record<string, string>;
        concurrency?: number;
        delayMs?: number;
      }): Promise<{ id: string }>;
      cancelJob(id: string): Promise<void>;
      pauseJob(id: string): Promise<void>;
      resumeJob(id: string): Promise<void>;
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
      openDetached(id: string, floating?: boolean): Promise<unknown>;
      pasteDesktopClipboard(input: { deviceId: string; connectionId?: string; boxSession?: string }): Promise<unknown>;
      startRecording(id: string, connectionId?: string): Promise<unknown>;
      stopRecording(id: string): Promise<unknown>;
      chooseFile(): Promise<string | null>;
      prepareSlotFiles(input: { deviceIds: string[]; mediaScan: boolean }): Promise<{
        token: string;
        targets: {
          deviceId: string;
          name?: string;
          slot: number | null;
          ready: boolean;
          reason: string;
          files: { name: string; bytes: number; sha256: string; destination: string }[];
        }[];
      } | null>;
      runSlotFiles(token: string): Promise<{ id: string }>;
      selectAdbKey(): Promise<false | { fingerprint: string }>;
      exportApp(input: { deviceId: string; package: string; connectionId?: string }): Promise<unknown>;
      saveMacro(input: {
        id?: string;
        name: string;
        retryCount?: number;
        speed?: number;
        steps: MacroStep[];
      }): Promise<unknown>;
      saveScript(input: { id?: string; name: string; steps: MacroStep[] }): Promise<unknown>;
      runScript(input: { scriptId: string; deviceIds: string[]; variables?: Record<string, Record<string, string>>; planSeed?: string; maxRuntimeMs?: number }): Promise<{ id: string }>;
      saveCommand(input: { name: string; action: Record<string, unknown> }): Promise<unknown>;
      deleteCommand(id: string): Promise<void>;
      runMacro(input: {
        macroId: string;
        deviceIds: string[];
        variables?: Record<string, Record<string, string>>;
        planSeed?: string;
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
      videoQaSaveSource(input: Partial<VideoQaSource>): Promise<VideoQaSource>;
      videoQaSaveVideo(input: Partial<VideoQaVideo>): Promise<VideoQaVideo>;
      videoQaSaveViewer(input: Partial<VideoQaViewer>): Promise<VideoQaViewer>;
      videoQaImportPreview(text: string): Promise<{ valid: boolean; addedSources: number; addedVideos: number;
        rows: { line: number; valid: boolean; source?: string; video?: string; reason?: string }[] }>;
      videoQaImport(text: string): Promise<{ addedSources: number; addedVideos: number }>;
      videoQaSavePlan(input: Partial<VideoQaPlan>): Promise<VideoQaPlan>;
      videoQaPreview(id: string): Promise<(VideoQaItem & { sourceLabel?: string; videoLabel?: string;
        platform?: string; viewerLabel?: string; dueAt: string; ready: boolean; reason: string })[]>;
      videoQaStart(id: string): Promise<{ id: string }>;
      videoQaBegin(input: { runId: string; itemId: string }): Promise<VideoQaItem>;
      videoQaRecord(input: { runId: string; itemId: string; state: string; reasonCode?: string }): Promise<VideoQaItem>;
      videoQaObserve(input: { runId: string; itemId: string }): Promise<{ sampledAt: string; changed: boolean | null;
        samples: number; changes: number }>;
      videoQaControl(input: { runId: string; action: "pause" | "resume" | "cancel" }): Promise<VideoQaRun>;
      videoQaExport(id: string): Promise<boolean>;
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
      exportDiagnosticLog(hours: 24 | 168 | 336): Promise<boolean>;
      onUpdate(callback: (snapshot: Snapshot) => void): () => void;
    };
  }
}
