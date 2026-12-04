import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Device, MacroStep, Snapshot } from "./types";
import "./style.css";
import { FleetActions } from "./FleetActions";
import { imageCoordinates, wheelSwipe } from "./coordinates";
import {
  commandReady,
  deviceStatus,
  isPresent,
  stateLabel,
} from "./device-status";
import { Live } from "./Live";
import { Preferences, type PreferenceSection } from "./Preferences";
import { HostsPage } from "./HostsPage";
import { VideoQaPage } from "./VideoQaPage";
import { parseDeviceData } from "./device-data";
import { shouldStopMacroRecording } from "./macro-shortcut";

const brandIcon = new URL("../assets/boxfleet-icon.svg", import.meta.url).href;

type Page =
  | "dashboard"
  | "devices"
  | "jobs"
  | "events"
  | "automation"
  | "videoQa"
  | "hosts"
  | "settings";
const pages: { id: Page; label: string; icon: string }[] = [
  { id: "dashboard", label: "จอรวม", icon: "▦" },
  { id: "devices", label: "อุปกรณ์", icon: "▤" },
  { id: "jobs", label: "งานและผลลัพธ์", icon: "◷" },
  { id: "events", label: "เหตุการณ์", icon: "◉" },
  { id: "automation", label: "อัตโนมัติ", icon: "⚡" },
  { id: "videoQa", label: "ตรวจวิดีโอ", icon: "▣" },
  { id: "hosts", label: "โฮสต์", icon: "⌘" },
  { id: "settings", label: "ตั้งค่า", icon: "⚙" },
];
const jobLabel: Record<string, string> = {
  queued: "รอ",
  running: "กำลังทำ",
  sending: "ส่งแล้ว รอผล",
  succeeded: "สำเร็จ",
  failed: "ผิดพลาด",
  cancelled: "ยกเลิก",
  unknown: "ไม่ทราบผล",
  interrupted: "ถูกขัดจังหวะ",
  completed: "เสร็จ",
  "completed-with-errors": "เสร็จบางส่วน",
};
const actionLabel: Record<string, string> = {
  home: "Home",
  back: "Back",
  recent: "Recent",
  power: "Power",
  "volume-up": "เพิ่มเสียง",
  "volume-down": "ลดเสียง",
  text: "ส่งข้อความ",
  install: "ติดตั้ง APK",
  push: "ส่งไฟล์",
  launch: "เปิดแอป",
  "app-list": "รายการแอป",
  "app-foreground": "แอปหน้าจอ",
  "app-stop": "หยุดแอป",
  "app-clear": "ล้างข้อมูลแอป",
  "app-uninstall": "ถอนติดตั้ง",
  "app-export": "ส่งออก APK",
  "app-export-bundle": "ส่งออก APK",
  "slot-files": "ไฟล์รายช่อง",
  "clipboard-copy": "คัดลอกที่เลือก",
  "clipboard-paste": "วางจาก clipboard",
  "notifications-open": "เปิดแผงแจ้งเตือน",
  "notifications-close": "ปิดแผงแจ้งเตือน",
  macro: "Macro",
};
function nameOf(device: Device) {
  return device.name || device.deviceName || device.model || device.serial;
}
function formatTime(date?: string | null) {
  return date ? new Date(date).toLocaleString("th-TH") : "—";
}

function initialNavCollapsed() {
  const current = localStorage.getItem("boxfleet-nav");
  if (current !== null) return current !== "expanded";
  const previous = localStorage.getItem("box-nav");
  if (previous !== null) {
    localStorage.setItem("boxfleet-nav", previous);
    localStorage.removeItem("box-nav");
    return previous !== "expanded";
  }
  return true;
}

function App({ onReset }: { onReset: () => void }) {
  const [locked, setLocked] = useState(false),
    [loginToken, setLoginToken] = useState(""),
    [sessionRole, setSessionRole] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [collapsed, setCollapsed] = useState(initialNavCollapsed);
  const focusBinding = useRef<string | null>(null);
  const [page, setPage] = useState<Page>("dashboard");
  const [settingsSection, setSettingsSection] = useState<PreferenceSection>("general");
  const [diagnosticHours, setDiagnosticHours] = useState<24 | 168 | 336>(24);
  const [selected, setSelected] = useState<string[]>([]);
  const [directFailures, setDirectFailures] = useState<
    Record<
      string,
      {
        type: string;
        state: string;
        at: string;
        started: string;
        error: string;
      }
    >
  >({});
  const [frames, setFrames] = useState<Record<string, number>>({});
  const [focusId, changeFocus] = useState<string | null>(null);
  function setFocusId(id: string | null) {
    pointerStart.current = null;
    setSync(false);
    setLiveId("");
    setFocusFps(10);
    setRotation(0);
    focusBinding.current = id;
    setNotice("");
    setInstalledApps([]);
    setForegroundApp("");
    changeFocus(id);
  }
  const [search, setSearch] = useState("");
  const [dashboardFilter, setFilter] = useState("present");
  const filter = page === "dashboard" ? dashboardFilter : "all";
  const [groupFilter, setGroupFilter] = useState("all");
  const [slotSelection, setSlotSelection] = useState("");
  const [offset, setOffset] = useState(0);
  const [images, setImages] = useState<
    Record<string, { image: string; connection?: string; session?: string }>
  >({});
  function imageFor(device: Device) {
    const frame = images[device.id];
    return frame &&
      device.state === "device" &&
      (!device.providerName ||
        (device.boxSession && frame.session === device.boxSession)) &&
      frame.connection === device.connectionId
      ? frame.image
      : undefined;
  }
  const busyImages = useRef(false);
  const [notice, setNotice] = useState("");
  const [textInput, setTextInput] = useState("");
  const [packageInput, setPackageInput] = useState("");
  const [installedApps, setInstalledApps] = useState<string[]>([]);
  const [foregroundApp, setForegroundApp] = useState("");
  const [newGroup, setNewGroup] = useState("");
  const [macroName, setMacroName] = useState("");
  const [macroSteps, setMacroSteps] = useState<MacroStep[]>([]);
  const [waitSeconds, setWaitSeconds] = useState("1");
  const [randomMaxSeconds, setRandomMaxSeconds] = useState("3");
  const [loopCount, setLoopCount] = useState("2");
  const [macroSpeed, setMacroSpeed] = useState("1");
  const [deviceData, setDeviceData] = useState<Record<string, Record<string, string>>>({});
  const [deviceDataName, setDeviceDataName] = useState("");
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [batchConcurrency, setBatchConcurrency] = useState("8");
  const [timeoutMs, setTimeoutMs] = useState(15000);
  const [batchDelay, setBatchDelay] = useState("0");
  const [slotMedia, setSlotMedia] = useState(false);
  useEffect(() => {
    setBatchConcurrency(String(snapshot?.settings.maxConcurrent || 8));
    setBatchDelay(String(snapshot?.settings.delayMs || 0));
    setTimeoutMs(snapshot?.settings.timeoutMs || 15000);
  }, [
    snapshot?.settings.maxConcurrent,
    snapshot?.settings.delayMs,
    snapshot?.settings.timeoutMs,
  ]);
  const [sync, setSync] = useState(false);
  const syncKey = useRef("");
  const [macroRetries, setMacroRetries] = useState(0);
  const [editMacro, setEditMacro] = useState<string>();
  const [pinned, setPinned] = useState<string[]>([]);
  const [liveLimit, setLiveLimit] = useState(4);
  const [liveQuality, setLiveQuality] = useState<"low" | "medium" | "high">("medium");
  const [streams, setStreams] = useState(0);
  const dragId = useRef("");
  function moveCard(before: string) {
    const from = dragId.current;
    if (!from || from === before) return;
    const order = visible.map((d) => d.id).filter((id) => id !== from);
    order.splice(order.indexOf(before), 0, from);
    const rest = devices.map((d) => d.id).filter((id) => !order.includes(id));
    perform(
      () =>
        window.boxFleet.setSettings({
          layout: [...order, ...rest],
          sort: "manual",
        }),
      "บันทึกผังจอแล้ว",
    );
  }
  const [liveId, setLiveId] = useState("");
  const [focusFps, setFocusFps] = useState(10);
  const [rotation, setRotation] = useState(0);
  const [recordMacro, setRecordMacro] = useState(false);
  const lastRecordedAt = useRef(0);
  const lastRecordedDevice = useRef("");
  useEffect(() => {
    const stopRecording = (event: KeyboardEvent) => {
      const modalOpen = !!document.querySelector('dialog[open], [aria-modal="true"]:not(.focus-modal)');
      if (!shouldStopMacroRecording(event, recordMacro, modalOpen)) return;
      event.preventDefault();
      setRecordMacro(false);
      lastRecordedAt.current = 0;
      lastRecordedDevice.current = "";
      setNotice("หยุดบันทึกคำสั่งลง Macro แล้ว");
    };
    window.addEventListener("keydown", stopRecording);
    return () => window.removeEventListener("keydown", stopRecording);
  }, [recordMacro]);
  const macroVariables = (ids: string[]) =>
    Object.fromEntries(ids.filter((id) => Object.hasOwn(deviceData, id)).map((id) => [id, deviceData[id]]));
  const can = (d: Device | undefined | null, cap: string) =>
    !!d &&
    d.state === "device" &&
    !d.identityPending &&
    !d.reservedByOther &&
    (!d.capabilities || d.capabilities.includes(cap));
  // ADB advertises screen capture, while STF grants live access per reservation.
  const canStream = (device: Device | null) =>
    !!device && !device.platform?.startsWith("iOS") &&
    can(device, device.source === "DeviceFarmer STF" ? "live" : "screenshot");
  const [gestureMode, setGestureMode] = useState<
    "tap" | "long-press" | "swipe"
  >("tap");
  const [recordingIds, setRecordingIds] = useState<string[]>([]);
  const pointerStart = useRef<{
    x: number;
    y: number;
    at: number;
    binding: string;
  } | null>(null);

  useEffect(() => {
    window.boxFleet
      .session()
      .then((s) => {
        setLocked(s.required);
        setSessionRole(s.role);
        if (!s.required) return window.boxFleet.snapshot().then(setSnapshot);
      })
      .catch((e) => setNotice(String(e)));
    const unlock = window.boxFleet.onLocked(onReset);
    const off = window.boxFleet.onUpdate(setSnapshot);
    return () => {
      off();
      unlock();
    };
  }, []);

  const devices = snapshot?.devices || [];
  const resourceBudget = !snapshot?.metrics.hostFreeMiB || snapshot.metrics.hostFreeMiB >= 1024
    ? snapshot?.metrics.cpuPercent != null && snapshot.metrics.cpuPercent > 85 ? 2 : 8
    : snapshot.metrics.hostFreeMiB < 512 ? 2 : 4;
  const activeLiveLimit = Math.min(liveLimit, resourceBudget);
  const liveProfile = liveQuality === "low"
    ? { fps: 5, width: 360, mbps: 1 }
    : liveQuality === "high"
      ? { fps: 20, width: 720, mbps: 4 }
      : { fps: 10, width: 540, mbps: 2 };
  const order = useMemo(
    () => new Map(snapshot?.settings.layout?.map((id, index) => [id, index])),
    [snapshot?.settings.layout],
  );
  const visible = useMemo(
    () =>
      devices
        .filter((device) => {
          const haystack = [
            nameOf(device),
            device.model,
            device.serial,
            device.platform || "Android",
            device.systemVersion || device.android,
            device.location,
            device.state,
            deviceStatus(device),
            ...(device.tags || []),
            device.providerName,
            device.source,
            snapshot?.hosts.find((h) => h.id === device.hostId)?.name,
            snapshot?.groups.find((g) => g.id === device.groupId)?.name,
          ]
            .join(" ")
            .toLowerCase();
          const matchesText = search
            .toLowerCase()
            .trim()
            .split(/\s+/)
            .every((term) => haystack.includes(term));
          return (
            matchesText &&
            (filter === "all" ||
              (filter === "present"
                ? isPresent(device)
                : filter === "ready"
                  ? commandReady(device)
                  : device.state === filter)) &&
            (groupFilter === "all" || device.groupId === groupFilter)
          );
        })
        .sort((a, b) =>
          snapshot?.settings.sort === "manual"
            ? (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
              (order.get(b.id) ?? Number.MAX_SAFE_INTEGER)
            : snapshot?.settings.sort === "name"
              ? nameOf(a).localeCompare(nameOf(b))
              : snapshot?.settings.sort === "location"
                ? (a.location || "").localeCompare(b.location || "")
                : 0,
        ),
    [devices, search, filter, groupFilter, snapshot, order],
  );
  const outcomes = useMemo(() => {
    const map = new Map<
      string,
      { type: string; state: string; at: string; error?: string }
    >();
    for (const device of devices) {
      if (device.lastCommand) map.set(device.id, device.lastCommand);
      const failure = directFailures[device.id];
      if (failure && failure.at >= (device.lastCommand?.at || "")) {
        map.set(device.id, {
          ...failure,
          state:
            device.lastCommand?.state === "unknown" &&
            device.lastCommand.type === failure.type &&
            device.lastCommand.at >= failure.started
              ? "unknown"
              : failure.state,
        });
      }
    }
    for (const job of snapshot?.jobs || []) {
      for (const target of job.targets) {
        const at = target.finishedAt || job.createdAt;
        if (at >= (map.get(target.deviceId)?.at || ""))
          map.set(target.deviceId, {
            type: job.action.type,
            at,
            state: target.state,
            error: target.error,
          });
      }
    }
    return map;
  }, [devices, directFailures, snapshot?.jobs]);
  const pageDevices = visible.slice(offset, offset + 12);
  const focused = devices.find((device) => device.id === focusId) || null;
  const present = devices.filter(isPresent).length;
  const ready = devices.filter(commandReady).length;
  const chosen = devices.filter((d) => selected.includes(d.id));
  const unavailable = chosen.filter((d) => !isPresent(d)).length;
  const someCan = (capability: string) =>
    chosen.some((d) => can(d, capability));
  useEffect(() => {
    const size = page === "devices" ? 50 : 12;
    setOffset((value) =>
      Math.min(value, Math.max(0, Math.ceil(visible.length / size) - 1) * size),
    );
  }, [page, visible.length]);

  useEffect(() => {
    setOffset(0);
  }, [page, search, filter, groupFilter]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocusId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const retained = new Set([
      ...pageDevices.map((device) => device.id),
      ...(focusId ? [focusId] : []),
    ]);
    setImages((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([id]) => retained.has(id)),
      ),
    );
  }, [page, offset, search, filter, groupFilter, focusId]);
  useEffect(() => {
    if (focusId && can(focused, "detail"))
      window.boxFleet
        .detail(focusId)
        .then(() => window.boxFleet.snapshot().then(setSnapshot))
        .catch((error) => setNotice(error.message));
  }, [focusId]);
  useEffect(() => {
    if (!focusId || !can(focused, "screenshot") || focusId === liveId) return;
    let cancelled = false;
    const update = async () => {
      try {
        const image = await window.boxFleet.screenshot(focusId);
        if (!cancelled) {
          setFrames((f) => ({ ...f, [focusId]: Date.now() }));
          setImages((previous) => ({
            ...previous,
            [focusId]: {
              image,
              connection: focused?.connectionId,
              session: focused?.boxSession,
            },
          }));
        }
      } catch (error) {
        if (!cancelled)
          setNotice(error instanceof Error ? error.message : String(error));
      }
    };
    update();
    const timer = setInterval(
      update,
      snapshot?.settings.thumbnailInterval || 5000,
    );
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    focusId,
    liveId,
    focused?.state,
    focused?.boxSession,
    focused?.connectionId,
    snapshot?.settings.thumbnailInterval,
  ]);
  useEffect(() => {
    if (page !== "dashboard" || focusId || snapshot?.settings.statusOnly)
      return;
    let cancelled = false;
    const update = async () => {
      if (cancelled || busyImages.current) return;
      busyImages.current = true;
      const ids = pageDevices
        .filter(
          (device) =>
            can(device, "screenshot") &&
            !pinned.includes(device.id) &&
            device.id !== focusId,
        )
        .map((device) => device.id);
      const results = await Promise.allSettled(
        ids.map((id) => window.boxFleet.screenshot(id)),
      );
      if (!cancelled)
        setFrames((f) => ({
          ...f,
          ...Object.fromEntries(
            ids.flatMap((id, i) =>
              results[i].status === "fulfilled" ? [[id, Date.now()]] : [],
            ),
          ),
        }));
      if (!cancelled)
        setImages((previous) => {
          const next = { ...previous };
          results.forEach((result, index) => {
            if (result.status === "fulfilled")
              next[ids[index]] = {
                image: result.value,
                session: pageDevices.find((d) => d.id === ids[index])
                  ?.boxSession,
                connection: pageDevices.find((d) => d.id === ids[index])
                  ?.connectionId,
              };
          });
          return next;
        });
      busyImages.current = false;
    };
    update();
    const timer = setInterval(
      update,
      snapshot?.settings.thumbnailInterval || 5000,
    );
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    page,
    offset,
    search,
    filter,
    groupFilter,
    focusId,
    pinned,
    snapshot?.settings.statusOnly,
    snapshot?.settings.sort,
    snapshot?.settings.thumbnailInterval,
    devices
      .map(
        (device) =>
          `${device.id}:${device.state}:${device.connectionId}:${device.boxSession || ""}`,
      )
      .join(","),
  ]);

  async function perform(task: () => Promise<unknown>, success: string): Promise<boolean> {
    const origin = focusBinding.current;
    try {
      const result = await task();
      if (result !== false && origin === focusBinding.current)
        setNotice(success);
      setSnapshot(await window.boxFleet.snapshot());
      return result !== false;
    } catch (error) {
      if (origin === focusBinding.current)
        setNotice(error instanceof Error ? error.message : String(error));
      return false;
    }
  }
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (
        !focused ||
        !event.altKey ||
        (event.target instanceof HTMLElement &&
          ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName))
      )
        return;
      const bindings = snapshot?.settings.keys || {
        home: "h",
        back: "b",
        recent: "r",
      };
      const match = Object.entries(bindings).find(
        ([, key]) => key === event.key.toLowerCase(),
      );
      if (match && can(focused, match[0])) {
        event.preventDefault();
        oneAction({ type: match[0] });
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  function toggle(id: string) {
    setSelected((old) =>
      old.includes(id) ? old.filter((item) => item !== id) : [...old, id],
    );
  }
  function selectedConnectionKey() {
    return selected.slice().sort().map((id) => {
      const device = devices.find((item) => item.id === id);
      return [id, device?.connectionId, device?.boxSession].join("|");
    }).join(",");
  }
  async function oneAction(action: Record<string, unknown>) {
    if (!focused) return;
    const startedAt = Date.now();
    if (
      sync &&
      selected.length &&
      [
        "tap",
        "swipe",
        "long-press",
        "text",
        "home",
        "back",
        "recent",
        "power",
        "volume-up",
        "volume-down",
      ].includes(String(action.type))
    ) {
      if (!selected.includes(focused.id) || syncKey.current !== selectedConnectionKey()) {
        setSync(false);
        setNotice("รายชื่อหรือการเชื่อมต่อเปลี่ยน เปิดซิงก์ใหม่ก่อนส่งคำสั่ง");
        return;
      }
      await batchAction(action, undefined, true);
      return;
    }
    const started = new Date().toISOString();
    try {
      await window.boxFleet.action({
        deviceId: focused.id,
        connectionId: focused.connectionId,
        boxSession: focused.boxSession,
        action,
      });
      if (recordMacro) {
        const gap = lastRecordedDevice.current === focused.id && lastRecordedAt.current
          ? Math.min(60000, Math.max(0, startedAt - lastRecordedAt.current))
          : 0;
        setMacroSteps((old) => [
          ...old,
          ...(gap >= 100 ? [{ type: "wait", ms: gap }] : []),
          action as MacroStep,
        ]);
        lastRecordedAt.current = Date.now();
        lastRecordedDevice.current = focused.id;
      }
      if (focusBinding.current === focused.id)
        setNotice(`ส่งคำสั่งไป ${nameOf(focused)} แล้ว`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failure = {
        started,
        type: String(action.type),
        state: "failed",
        at: new Date().toISOString(),
        error: message,
      };
      setDirectFailures((previous) => ({ ...previous, [focused.id]: failure }));
      if (focusBinding.current === focused.id) setNotice(message);
      return false;
    }
  }
  async function appQuery(type: "app-list" | "app-foreground") {
    if (!focused || !can(focused, type)) return;
    try {
      const result = String(await window.boxFleet.action({
        deviceId: focused.id,
        connectionId: focused.connectionId,
        boxSession: focused.boxSession,
        action: { type },
      }));
      if (focusBinding.current === focused.id) {
        if (type === "app-list") setInstalledApps(result.split("\n").filter(Boolean));
        else setForegroundApp(result);
      }
    } catch (error) { setNotice(String(error)); }
  }
  async function appMutation(type: "app-stop" | "app-clear" | "app-uninstall") {
    if (!focused || !packageInput.trim()) return setNotice("ระบุ Package ก่อน");
    const device = focused;
    const pkg = packageInput.trim();
    const action = { type, package: pkg };
    try {
      const preview = await window.boxFleet.preview({ deviceIds: [focused.id], action });
      const step = preview[0]?.steps[0];
      if (!step?.supported) return setNotice(step?.reason || "เครื่องไม่รองรับคำสั่งนี้");
      if (type === "app-stop") {
        if (!window.confirm(`หยุดแอป\nเครื่อง: ${device.name || device.serial}\nPackage: ${pkg}`)) return;
        await oneAction(action);
      } else {
        const result = await window.boxFleet.appMutate({ deviceId: device.id, type, package: pkg, connectionId: device.connectionId });
        if (result !== false && focusBinding.current === device.id) {
          setNotice(`${actionLabel[type]} บน ${device.name || device.serial} แล้ว`);
          if (type === "app-uninstall") setInstalledApps((apps) => apps.filter((p) => p !== pkg));
        }
      }
    } catch (error) { setNotice(String(error)); }
  }
  async function batchAction(
    action: Record<string, unknown>,
    values?: Record<string, string>,
    approvedSync = false,
  ) {
    if (!selected.length) return setNotice("เลือกเครื่องก่อนส่งคำสั่ง");
    let targets;
    try {
      targets = await window.boxFleet.preview({
        deviceIds: selected,
        action,
        values,
      });
    } catch (e) {
      setNotice(String(e));
      return;
    }
    if (approvedSync && targets.some((r) => r.steps.some((step) => !step.supported))) {
      setSync(false);
      setNotice("บางเครื่องไม่พร้อมหรือไม่รองรับคำสั่ง ปิดซิงก์แล้ว ตรวจเป้าหมายก่อนเปิดใหม่");
      return;
    }
    const list = targets
      .map((r) =>
        [r.name, r.route, r.steps[0]?.reason || "พร้อม", r.steps[0]?.text]
          .filter(Boolean)
          .join(" · "),
      )
      .join("\n");
    if (!approvedSync &&
      !window.confirm(
        "ส่ง " +
          (actionLabel[String(action.type)] || action.type) +
          " ไปยัง " +
          targets.length +
          " เครื่อง?\n" +
          list,
      )
    )
      return;
    await perform(
      () =>
        window.boxFleet.batch({
          deviceIds: selected,
          action,
          values,
          timeoutMs,
          concurrency: Number(batchConcurrency),
          delayMs: Number(batchDelay),
        }),
      `เริ่มงานกับ ${selected.length} เครื่องแล้ว ดูผลในหน้า “งานและผลลัพธ์”`,
    );
  }
  async function fileAction(type: "install" | "push", many: boolean) {
    const file = await window.boxFleet.chooseFile();
    if (!file) return;
    if (many) await batchAction({ type, file });
    else await oneAction({ type, file });
  }
  async function slotFolderAction() {
    const ids = selected.slice();
    try {
      const plan = await window.boxFleet.prepareSlotFiles({ deviceIds: ids, mediaScan: slotMedia });
      if (!plan) return;
      const details = plan.targets.map((row) => {
        const header = `${row.deviceId} · ช่อง ${row.slot || "—"} · ${row.name || ""} · ${row.ready ? "พร้อม" : row.reason}`;
        return [header, ...row.files.map((file) =>
          `  ${file.name} · ${file.bytes} bytes · SHA-256 ${file.sha256}\n  → ${file.destination}`)].join("\n");
      }).join("\n");
      if (plan.targets.some((row) => !row.ready)) {
        window.alert("ตรวจไฟล์หรือเครื่องก่อนส่ง\n" + details);
        return;
      }
      if (!window.confirm(`ส่งไฟล์เข้${slotMedia ? "คลังสื่อ" : "Download"} ของ ${ids.length} เครื่อง?\n${details}`)) return;
      await perform(() => window.boxFleet.runSlotFiles(plan.token), "เริ่มส่งไฟล์รายช่องแล้ว ดูผลรายไฟล์ในหน้างาน");
    } catch (error) { setNotice(String(error)); }
  }
  async function toggleRecording(device: Device) {
    try {
      if (recordingIds.includes(device.id)) {
        const result = (await window.boxFleet.stopRecording(device.id)) as {
          exists: boolean;
          unknown?: boolean;
        };
        setRecordingIds((previous) =>
          previous.filter((id) => id !== device.id),
        );
        setNotice(
          result.unknown
            ? "ไม่ทราบผลการบันทึก ตรวจไฟล์ก่อนใช้งาน"
            : result.exists
            ? "บันทึกวิดีโอแล้ว"
            : "หยุดบันทึกแล้ว แต่ยังไม่พบไฟล์วิดีโอ",
        );
      } else {
        const result = await window.boxFleet.startRecording(device.id, device.connectionId);
        if (result !== false) {
          setRecordingIds((previous) => [...previous, device.id]);
          setNotice("เริ่มบันทึกวิดีโอแล้ว");
        }
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }
  function imagePoint(event: React.PointerEvent<HTMLImageElement>) {
    const image = event.currentTarget;
    const rect = image.getBoundingClientRect();
    return imageCoordinates(
      event.clientX,
      event.clientY,
      rect,
      image.naturalWidth,
      image.naturalHeight,
      rotation,
    );
  }
  function wheelGesture(e: React.WheelEvent<HTMLImageElement>) {
    if (!can(focused, "swipe") || !e.deltaY) return;
    const img = e.currentTarget,
      p = imageCoordinates(
        e.clientX,
        e.clientY,
        img.getBoundingClientRect(),
        img.naturalWidth,
        img.naturalHeight,
        rotation,
      );
    if (!p || img.naturalWidth < 2 || img.naturalHeight < 2) return;
    if (!frameCurrent(img)) return;
    oneAction({
      ...wheelSwipe(
        p.x / (img.naturalWidth - 1),
        p.y / (img.naturalHeight - 1),
        rotation,
        e.deltaY,
      ),
      frameAspect: img.naturalWidth / img.naturalHeight,
    });
  }
  function frameCurrent(img: HTMLImageElement) {
    return (
      !!focused &&
      img.dataset.device === focused.id &&
      img.dataset.connection === (focused.connectionId || "") &&
      img.dataset.session === (focused.boxSession || "") &&
      (img.dataset.fresh !== undefined
        ? img.dataset.fresh === "true"
        : Date.now() - Number(img.dataset.frameTime) <=
          2 * (snapshot?.settings.thumbnailInterval || 5000))
    );
  }
  function startGesture(event: React.PointerEvent<HTMLImageElement>) {
    const point = imagePoint(event);
    if (!point || !frameCurrent(event.currentTarget)) return;
    const img = event.currentTarget;
    pointerStart.current = {
      ...point,
      at: Date.now(),
      binding: [
        img.dataset.device,
        img.dataset.connection,
        img.dataset.session,
        img.naturalWidth,
        img.naturalHeight,
        rotation,
      ].join("|"),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  async function endGesture(
    event: React.PointerEvent<HTMLImageElement>,
    device: Device,
  ) {
    const start = pointerStart.current;
    pointerStart.current = null;
    const img = event.currentTarget;
    if (
      !start ||
      device.id !== focusId ||
      !frameCurrent(img) ||
      start.binding !==
        [
          img.dataset.device,
          img.dataset.connection,
          img.dataset.session,
          img.naturalWidth,
          img.naturalHeight,
          rotation,
        ].join("|")
    )
      return;
    const end = imagePoint(event);
    if (!end) return;
    const duration = Math.min(Math.max(Date.now() - start.at, 100), 5000);
    const action =
      gestureMode === "tap"
        ? { type: "tap", x: start.x, y: start.y }
        : gestureMode === "long-press"
          ? {
              type: "long-press",
              x: start.x,
              y: start.y,
              duration: Math.max(duration, 500),
            }
          : {
              type: "swipe",
              x: start.x,
              y: start.y,
              x2: end.x,
              y2: end.y,
              duration,
            };
    if (
      (sync && selected.length) ||
      liveId === device.id ||
      device.providerName
    ) {
      const dims = event.currentTarget;
      const normalized: Record<string, unknown> = {
        ...action,
        normalized: true,
        frameAspect: dims.naturalWidth / dims.naturalHeight,
      };
      for (const [k, v] of Object.entries(action))
        if (["x", "x2", "y", "y2"].includes(k))
          normalized[k] =
            Number(v) /
            Math.max(
              1,
              (k.startsWith("x") ? dims.naturalWidth : dims.naturalHeight) - 1,
            );
      await oneAction(normalized);
    } else await oneAction(action);
  }
  function addStep(type: string) {
    if (type === "wait")
      setMacroSteps((old) => [
        ...old,
        { type, ms: Math.round(Number(waitSeconds) * 1000) },
      ]);
    else if (type === "text") {
      if (textInput)
        setMacroSteps((old) => [...old, { type, text: textInput }]);
    } else if (type === "launch") {
      if (packageInput)
        setMacroSteps((old) => [...old, { type, package: packageInput }]);
    } else if (type === "random-wait") {
      const minMs = Math.round(Number(waitSeconds) * 1000);
      const maxMs = Math.round(Number(randomMaxSeconds) * 1000);
      if (Number.isFinite(minMs) && Number.isFinite(maxMs) && minMs >= 0 && maxMs >= minMs && maxMs <= 60000)
        setMacroSteps((old) => [...old, { type: "wait", minMs, maxMs }]);
      else setNotice("ช่วงรอต้องอยู่ระหว่าง 0–60 วินาที");
    } else if (type === "loop") {
      const times = Number(loopCount);
      if (!Number.isInteger(times) || times < 1 || times > 20 || !macroSteps.length)
        return setNotice("เลือก 1–20 รอบ และเพิ่มขั้นตอนก่อนวนซ้ำ");
      setMacroSteps((old) => [{ type: "loop", times, steps: old }]);
    } else setMacroSteps((old) => [...old, { type }]);
  }

  if (locked)
    return (
      <main className="content">
        <h1>เข้าสู่ BoxFleet</h1>
        <label>
          Token ของผู้ใช้{" "}
          <input
            type="password"
            value={loginToken}
            onChange={(e) => setLoginToken(e.target.value)}
          />
        </label>
        <button
          className="button"
          onClick={async () => {
            try {
              const session = await window.boxFleet.login(loginToken);
              setSessionRole(session.role);
              setLoginToken("");
              setSnapshot(await window.boxFleet.snapshot());
              setLocked(false);
              setNotice("");
            } catch (e) {
              setNotice(String(e));
            }
          }}
        >
          เข้าสู่ระบบ
        </button>
        <p>{notice}</p>
      </main>
    );
  return (
    <div
      className={
        "app-shell theme-" +
        (snapshot?.settings.theme || "dark") +
        (collapsed ? " nav-collapsed" : "")
      }
    >
      <aside className="sidebar" inert={!!focused}>
        <div className="sidebar-header">
          <div className="brand">
            <img className="brand-mark" src={brandIcon} alt="" />
            <div>
              <strong>BoxFleet</strong>
              <small>DESKTOP MANAGER</small>
            </div>
          </div>
          <button
            className="nav-toggle"
            title={collapsed ? "ขยายเมนู" : "ย่อเมนู"}
            aria-label={collapsed ? "ขยายเมนู" : "ย่อเมนู"}
            aria-controls="primary-navigation"
            aria-expanded={!collapsed}
            onClick={() => {
              localStorage.setItem(
                "boxfleet-nav",
                collapsed ? "expanded" : "collapsed",
              );
              setCollapsed(!collapsed);
            }}
          >
            {collapsed ? "»" : "«"}
          </button>
        </div>
        <nav id="primary-navigation" aria-label="เมนูหลัก">
          {pages.map((item) => (
            <button
              key={item.id}
              title={item.label}
              aria-label={item.label}
              className={page === item.id ? "nav active" : "nav"}
              onClick={() => { setPage(item.id); if (item.id === "settings") setSettingsSection("general"); }}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span
            className={snapshot?.simulator ? "simulation-dot" : "online-dot"}
          >
            ●
          </span>{" "}
          {snapshot?.simulator ? "โหมดจำลอง" : "อุปกรณ์ของโฮสต์"}
          <small>{snapshot?.metrics.host || "กำลังเริ่ม…"}</small>
        </div>
      </aside>
      <main
        inert={!!focused}
        className={page === "dashboard" ? "content dashboard" : page === "settings" ? "content settings-page" : "content"}
      >
        <header className="topbar">
          <div>
            <div className="eyebrow">BOXFLEET</div>
            <h1>{pages.find((item) => item.id === page)?.label}</h1>
          </div>
          <div className="top-actions">
            {page === "dashboard" ? (
              <div className="counts" aria-label="สถานะอุปกรณ์">
                <span>
                  ในทะเบียน <b>{devices.length}</b>
                </span>
                <span>
                  ตรวจพบ <b>{present}</b>
                </span>
                <span>
                  รับคำสั่งได้ <b>{ready}</b>
                </span>
                <span>
                  จอสด <b>{streams}</b>
                </span>
                {snapshot?.simulator && <small>โหมดจำลอง</small>}
              </div>
            ) : page !== "hosts" && page !== "settings" ? (
              <span className="top-count">
                รับคำสั่งได้ {ready} จาก {present} เครื่องที่ตรวจพบ
              </span>
            ) : null}
            <button
              className="button"
              onClick={() =>
                perform(
                  () => window.boxFleet.refresh(),
                  "อัปเดตข้อมูลเครื่องแล้ว",
                )
              }
            >
              ↻ รีเฟรช
            </button>
          </div>
        </header>
        {notice && (
          <div className="notice" role="status">
            <span>{notice}</span>
            <button onClick={() => setNotice("")} aria-label="ปิดข้อความ">
              ×
            </button>
          </div>
        )}
        {snapshot?.simulator && page !== "dashboard" && (
          <div className="sim-banner">
            โหมดจำลอง: ภาพและผลคำสั่งในหน้านี้ไม่ใช่ข้อมูลจาก Android จริง
          </div>
        )}
        {page === "dashboard" && (
          <>
            <div className="work-layout">
              <section className="work-main">
                <div className="section-head">
                  <div className="filters">
                    <input
                      aria-label="ค้นหาเครื่อง"
                      placeholder="ค้นหาชื่อหรือ serial"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    <select
                      aria-label="กรองสถานะ"
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                    >
                      <option value="present">เฉพาะที่ตรวจพบขณะนี้</option>
                      <option value="all">ทุกเครื่องในทะเบียน</option>
                      <option value="ready">รับคำสั่งได้</option>
                      <option value="device">เชื่อมต่อแล้ว</option>
                      <option value="disconnected">ไม่ได้เชื่อมต่อ</option>
                      <option value="unauthorized">รออนุญาต</option>
                      <option value="offline">ออฟไลน์</option>
                    </select>
                    <select
                      aria-label="กรองกลุ่ม"
                      value={groupFilter}
                      onChange={(event) => setGroupFilter(event.target.value)}
                    >
                      <option value="all">ทุกกลุ่ม</option>
                      {snapshot?.groups.map((group) => (
                        <option value={group.id} key={group.id}>
                          {group.name}
                        </option>
                      ))}
                    </select>
                    <select aria-label="จำนวนจอสดสูงสุด" value={liveLimit} onChange={(event) => setLiveLimit(Number(event.target.value))}>
                      {[1, 2, 4, 8].map((n) => <option value={n} key={n}>จอสดสูงสุด {n}</option>)}
                    </select>
                    <select aria-label="คุณภาพจอสด" value={liveQuality} onChange={(event) => setLiveQuality(event.target.value as "low" | "medium" | "high")}>
                      <option value="low">ประหยัด · 5 fps</option>
                      <option value="medium">ปกติ · 10 fps</option>
                      <option value="high">ชัด · 20 fps</option>
                    </select>
                    <small>{liveLimit > resourceBudget
                      ? `ทรัพยากรโฮสต์จำกัดจอสดไว้ ${resourceBudget} จอในขณะนี้`
                      : `ทรัพยากรขณะนี้รองรับได้ ${resourceBudget} จอ`}</small>

                    <button
                      className="button"
                      onClick={() =>
                        setSelected(
                          visible
                            .filter((device) => device.state === "device")
                            .map((device) => device.id),
                        )
                      }
                    >
                      เลือกทั้งหมด
                    </button>
                    <input
                      aria-label="เลือกหมายเลขช่อง"
                      placeholder="ช่อง เช่น 1,3-5"
                      value={slotSelection}
                      onChange={(event) => setSlotSelection(event.target.value)}
                    />
                    <button className="button" onClick={() => {
                      const slots = new Set<number>();
                      for (const part of slotSelection.split(",")) {
                        const match = part.trim().match(/^(\d{1,3})(?:-(\d{1,3}))?$/);
                        if (!match || Number(match[2] || match[1]) < Number(match[1]) || Number(match[2] || match[1]) > 200)
                          return setNotice("ระบุช่อง 1–200 เช่น 1,3-5");
                        for (let slot = Number(match[1]); slot <= Number(match[2] || match[1]); slot++) slots.add(slot);
                      }
                      if (!slots.size || slots.has(0)) return setNotice("ระบุช่อง 1–200");
                      const rows = devices.filter((d) => d.slot && slots.has(d.slot));
                      if (rows.length !== slots.size) return setNotice("บางช่องยังไม่ได้ผูกกับทะเบียนเครื่อง");
                      setSelected(rows.map((d) => d.id));
                    }}>เลือกตามช่อง</button>
                  </div>
                </div>
                {visible.length === 0 ? (
                  <div className="empty">
                    <strong>ยังไม่พบอุปกรณ์</strong>
                    <span>
                      {search || groupFilter !== "all" || filter !== "present"
                        ? "ลองเปลี่ยนคำค้นหาหรือตัวกรอง"
                        : "เชื่อมต่อโทรศัพท์หรือเปิด Emulator · ดูเครื่องที่เคยใช้ได้ในหน้าอุปกรณ์"}
                    </span>
                  </div>
                ) : (
                  <div className="phone-grid">
                    {pageDevices.map((device) => {
                      const outcome = outcomes.get(device.id);
                      const showLive = pinned.slice(0, activeLiveLimit).includes(device.id)
                        && !snapshot?.settings.statusOnly && canStream(device) && !focusId;
                      const host = snapshot?.hosts.find((h) => h.id === device.hostId)?.name || device.hostId;
                      function openDevice() {
                        setFocusId(device.id);
                        if (showLive) setLiveId(device.id);
                      }
                      function toggleLive() {
                        setImages((old) => {
                          const next = { ...old };
                          delete next[device.id];
                          return next;
                        });
                        setPinned((p) => {
                          if (p.includes(device.id)) return p.filter((id) => id !== device.id);
                          if (p.length >= activeLiveLimit) { setNotice(`เปิดจอสดได้ ${activeLiveLimit} จอในทรัพยากรขณะนี้`); return p; }
                          return [...p, device.id];
                        });
                      }
                      return (
                        <article
                          className={`phone-card${selected.includes(device.id) ? " selected" : ""}${showLive ? " live-card" : ""}`}
                          key={device.id}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            moveCard(device.id);
                          }}
                        >
                          <div
                            className="phone-card-head"
                            draggable
                            onDragStart={() => {
                              dragId.current = device.id;
                            }}
                          >
                            <input
                              type="checkbox"
                              aria-label={`เลือก ${nameOf(device)}`}
                              checked={selected.includes(device.id)}
                              disabled={
                                device.state !== "device" &&
                                !selected.includes(device.id)
                              }
                              onChange={() => toggle(device.id)}
                            />
                            <button
                              className="card-name"
                              title={nameOf(device)}
                              onClick={openDevice}
                            >
                              {nameOf(device)}
                            </button>
                            <span
                              className={
                                commandReady(device) ? "state ready" : "state"
                              }
                            >
                              ● {showLive && device.state === "device" ? "เชื่อมต่อ" : deviceStatus(device)}
                            </span>
                          </div>
                          {showLive && snapshot ? (
                            <Live
                              key={
                                device.id +
                                device.connectionId +
                                (device.boxSession || "")
                              }
                              deviceId={device.id}
                              connectionId={device.connectionId}
                              boxSession={device.boxSession}
                              settings={{ ...snapshot.settings, ...liveProfile }}
                              rotation={0}
                              count={setStreams}
                              openFocus={openDevice}
                              closeCard={toggleLive}
                              details={<dl className="live-facts">
                                <dt>ระบบ</dt><dd>{device.platform}</dd>
                                <dt>การเชื่อมต่อ</dt><dd>{device.source} {device.providerName}</dd>
                                {device.source === "DeviceFarmer STF" && <><dt>การจอง</dt><dd>{device.stfOwner || (device.stfBusy ? "สงวนไว้" : "ว่าง")}</dd></>}
                                <dt>เฟรมเป้าหมาย</dt><dd>{liveProfile.fps || snapshot.settings.fps || 10} fps</dd>
                                <dt>คำสั่งล่าสุด</dt><dd>{outcome ? (actionLabel[outcome.type] || outcome.type) + " · " + (jobLabel[outcome.state] || outcome.state) : "—"}</dd>
                                {outcome?.error && <><dt>ข้อผิดพลาด</dt><dd>{outcome.error}</dd></>}
                                <dt>ช่องกล่อง</dt><dd>{device.location || "ยังไม่ระบุ"}</dd>
                              </dl>}
                            />
                          ) : (
                            <button
                              className="screen-button"
                              onClick={() => setFocusId(device.id)}
                              aria-label={`เปิด ${nameOf(device)}`}
                            >
                              {!snapshot?.settings.statusOnly &&
                              imageFor(device) &&
                              device.state === "device" ? (
                                <img
                                  src={imageFor(device)}
                                  alt={`ภาพหน้าจอ ${nameOf(device)}`}
                                />
                              ) : (
                                <span>
                                  {device.state === "device"
                                    ? snapshot?.settings.statusOnly
                                      ? "เฉพาะสถานะ"
                                      : can(device, "screenshot")
                                        ? "กำลังโหลดภาพ…"
                                        : device.source === "DeviceFarmer STF"
                                          ? "จองเครื่อง STF เพื่อดูภาพ"
                                          : "ทะเบียนเครื่อง · ต้องมี XCUITest session เพื่อดูภาพ"
                                    : deviceStatus(device)}
                                </span>
                              )}
                            </button>
                          )}
                          {showLive ? (
                            <footer className="live-footer">
                              <span title={host}>{host}</span>
                              <span>แบตเตอรี่ {device.battery == null ? "—" : device.battery + "%"}</span>
                            </footer>
                          ) : <>
                          <div className="card-actions">
                            {!device.platform?.startsWith("iOS") &&
                              canStream(device) &&
                              !snapshot?.settings.statusOnly && (
                                <button
                                  className="link-button"
                                  onClick={toggleLive}
                                >
                                  {pinned.includes(device.id)
                                    ? "ปิดจอสดในการ์ด"
                                    : "เปิดจอสดในการ์ด"}
                                </button>
                              )}
                            {(visible.length === 1 ||
                              pinned.includes(device.id)) && (
                              <button
                                className="link-button"
                                onClick={() => setFocusId(device.id)}
                              >
                                โฟกัสเครื่องนี้
                              </button>
                            )}
                          </div>
                          {!pinned.includes(device.id) &&
                            !snapshot?.settings.statusOnly &&
                            can(device, "screenshot") && (
                              <small className="thumb-time">
                                {imageFor(device) && frames[device.id]
                                  ? (Date.now() - frames[device.id] >
                                    (snapshot?.settings.thumbnailInterval ||
                                      5000) *
                                      2
                                      ? "ภาพย่อค้าง · "
                                      : "ภาพย่อ · ") +
                                    new Date(
                                      frames[device.id],
                                    ).toLocaleTimeString("th")
                                  : "กำลังรอภาพย่อแรก"}
                              </small>
                            )}
                          <small>
                            {device.source} {device.providerName}{" "}
                            {device.source === "DeviceFarmer STF" &&
                              " · " +
                                (device.stfOwner ||
                                  (device.stfBusy ? "สงวนไว้" : "ว่าง"))}
                          </small>
                          {outcome && (
                            <small className="recent-command">
                              {actionLabel[outcome.type] || outcome.type} ·{" "}
                              {jobLabel[outcome.state] || outcome.state}
                            </small>
                          )}
                          {outcome?.error && (
                            <details>
                              <summary>รายละเอียดข้อผิดพลาด</summary>
                              {outcome.error}
                            </details>
                          )}
                          <div className="phone-card-foot">
                            <span>
                              {device.battery == null
                                ? "—"
                                : `${device.battery}%`}{" "}
                              ·{" "}
                              {snapshot?.hosts.find(
                                (h) => h.id === device.hostId,
                              )?.name || device.hostId}{" "}
                              · {device.location || "ยังไม่ระบุช่อง"}
                            </span>
                          </div>
                          </>}
                        </article>
                      );
                    })}
                  </div>
                )}
                {visible.length > 12 && (
                  <div className="pagination">
                    <button
                      className="button"
                      disabled={offset === 0}
                      onClick={() => setOffset(Math.max(0, offset - 12))}
                    >
                      ก่อนหน้า
                    </button>
                    <span>
                      {offset + 1}–{Math.min(offset + 12, visible.length)} จาก{" "}
                      {visible.length}
                    </span>
                    <button
                      className="button"
                      disabled={offset + 12 >= visible.length}
                      onClick={() => setOffset(offset + 12)}
                    >
                      ถัดไป
                    </button>
                  </div>
                )}
              </section>
              <aside className="batch-panel" hidden={!selected.length}>
                <strong>เลือก {selected.length} เครื่อง</strong>
                {unavailable > 0 && (
                  <span role="status">ออฟไลน์ {unavailable} เครื่อง</span>
                )}
                <div className="button-row">
                  <button className="button" onClick={() => setSelected([])}>
                    ล้าง
                  </button>
                </div>
                <div className="batch-keys">
                  {(["home", "back", "recent"] as const).map((type) => (
                    <button
                      key={type}
                      className="button"
                      disabled={!someCan(type)}
                      onClick={() => batchAction({ type })}
                    >
                      {actionLabel[type]}
                    </button>
                  ))}
                </div>
                <details>
                  <summary>คำสั่งเพิ่มเติม</summary>
                  <div className="batch-extra">
                    <div className="form-row">
                      <label className="field-label">
                        พร้อมกันสูงสุด
                        <input
                          type="number"
                          min="1"
                          max="32"
                          value={batchConcurrency}
                          onChange={(event) =>
                            setBatchConcurrency(event.target.value)
                          }
                        />
                      </label>
                      <label className="field-label">
                        หน่วงระหว่างคำสั่ง (ms)
                        <input
                          type="number"
                          min="0"
                          max="60000"
                          value={batchDelay}
                          onChange={(event) =>
                            setBatchDelay(event.target.value)
                          }
                        />
                      </label>
                    </div>
                    <label className="field-label">
                      เวลารอคำสั่ง (ms)
                      <input
                        type="number"
                        min="1000"
                        max="120000"
                        value={timeoutMs}
                        onChange={(e) => setTimeoutMs(Number(e.target.value))}
                      />
                      <small>
                        จำกัดเวลารอคิวและเริ่มส่ง ส่วนการโอนไฟล์ ติดตั้ง
                        และตรวจช่องข้อความ STF มีเวลารอเฉพาะขั้นตอน
                      </small>
                    </label>
                    <label className="field-label">ข้อความ</label>
                    <textarea
                      rows={3}
                      placeholder="ข้อความที่จะส่งทุกเครื่อง"
                      value={textInput}
                      onChange={(event) => setTextInput(event.target.value)}
                    />
                    <button
                      className="button primary full"
                      disabled={!textInput || !someCan("text")}
                      onClick={() =>
                        batchAction({ type: "text", text: textInput })
                      }
                    >
                      ส่งข้อความ
                    </button>
                    <button
                      className="button full"
                      disabled={!someCan("install")}
                      onClick={() => fileAction("install", true)}
                    >
                      ติดตั้ง APK เป็นชุด
                    </button>
                    <button
                      className="button full"
                      disabled={!someCan("push")}
                      onClick={() => fileAction("push", true)}
                    >
                      ส่งไฟล์เป็นชุด
                    </button>
                    <label><input type="checkbox" checked={slotMedia} onChange={(event) => setSlotMedia(event.target.checked)} /> เพิ่มรูป/วิดีโอเข้าคลังสื่อ</label>
                    <button className="button full" disabled={!someCan("push") || !selected.every((id) => devices.find((d) => d.id === id)?.slot)} onClick={slotFolderAction} title="โฟลเดอร์ย่อยตั้งชื่อเป็นหมายเลขช่องที่บันทึก และมี 1–10 ไฟล์ต่อช่อง">ส่งไฟล์ต่างกันตามหมายเลขช่อง</button>
                    {snapshot && (
                      <FleetActions
                        snapshot={snapshot}
                        selected={selected}
                        message={setNotice}
                        send={batchAction}
                      />
                    )}
                  </div>
                </details>
              </aside>
            </div>
          </>
        )}
        {page === "devices" && (
          <section className="panel">
            <div className="section-head">
              <div>
                <h2>ทะเบียนอุปกรณ์</h2>
                <p>
                  ทั้งหมด {devices.length} เครื่อง รวมเครื่องที่เคยเชื่อมต่อ
                </p>
              </div>
              <div className="filters">
                <input
                  placeholder="ค้นหาเครื่อง"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <select
                  value={groupFilter}
                  onChange={(event) => setGroupFilter(event.target.value)}
                >
                  <option value="all">ทุกกลุ่ม</option>
                  {snapshot?.groups.map((group) => (
                    <option value={group.id} key={group.id}>
                      {group.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="group-create">
              <input
                placeholder="ชื่อกลุ่มใหม่"
                value={newGroup}
                onChange={(event) => setNewGroup(event.target.value)}
              />
              <button
                className="button"
                onClick={() => {
                  perform(
                    () => window.boxFleet.setGroup({ name: newGroup }),
                    "สร้างกลุ่มแล้ว",
                  );
                  setNewGroup("");
                }}
              >
                + สร้างกลุ่ม
              </button>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>เครื่อง</th>
                    <th>สถานะ</th>
                    <th>โฮสต์</th>
                    <th>กลุ่ม</th>
                    <th>แบตเตอรี่</th>
                    <th>ตำแหน่ง</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.slice(offset, offset + 50).map((device) => (
                    <tr key={device.id}>
                      <td>
                        <strong>
                          {nameOf(device)} · {device.platform || "Android"}
                        </strong>
                        <small>{device.serial}</small>
                      </td>
                      <td>
                        <span
                          className={
                            commandReady(device) ? "state ready" : "state"
                          }
                        >
                          ● {deviceStatus(device)}
                        </span>
                      </td>
                      <td>
                        {snapshot?.hosts.find((h) => h.id === device.hostId)
                          ?.name || device.hostId}{" "}
                        · {device.providerName || device.source}
                      </td>
                      <td>
                        {snapshot?.groups.find(
                          (group) => group.id === device.groupId,
                        )?.name || "—"}
                      </td>
                      <td>
                        {device.battery == null ? "—" : `${device.battery}%`}
                      </td>
                      <td>{device.location || "—"}</td>
                      <td>
                        <button
                          className="link-button"
                          onClick={() => setFocusId(device.id)}
                        >
                          รายละเอียด
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>
                แสดง {visible.length ? offset + 1 : 0}–
                {Math.min(offset + 50, visible.length)} จาก {visible.length}{" "}
                เครื่อง
              </span>
              <div className="button-row">
                <button
                  className="button compact"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - 50))}
                >
                  ก่อนหน้า
                </button>
                <button
                  className="button compact"
                  disabled={offset + 50 >= visible.length}
                  onClick={() => setOffset(offset + 50)}
                >
                  ถัดไป
                </button>
              </div>
            </div>
          </section>
        )}
        {page === "jobs" && (
          <section className="panel">
            <div className="section-head">
              <div>
                <h2>งานล่าสุด</h2>
                <p>สถานะของแต่ละเครื่องแสดงตามผลตอบกลับจริง</p>
              </div>
            </div>
            {!snapshot?.jobs.length ? (
              <div className="empty">ยังไม่มีงาน</div>
            ) : (
              snapshot.jobs.map((job) => (
                <div className="job" key={job.id}>
                  <div className="job-head">
                    <div>
                      <strong>
                        {actionLabel[job.action.type] || job.action.type}
                      </strong>
                      <small>
                        {formatTime(job.createdAt)} · {job.targets.length}{" "}
                        เครื่อง
                      </small>
                    </div>
                    <div>
                      <span className="job-status">
                        {jobLabel[job.state] || job.state}
                      </span>
                      {job.state === "running" && (
                        ["macro", "slot-files"].includes(job.action.type) && (
                          <button
                            className="button compact"
                            onClick={() => perform(
                              () => job.paused
                                ? window.boxFleet.resumeJob(job.id)
                                : window.boxFleet.pauseJob(job.id),
                              job.paused ? "ทำ Macro ต่อแล้ว" : "พัก Macro แล้ว",
                            )}
                          >
                            {job.paused ? "ทำต่อ" : "พัก"}
                          </button>
                        )
                      )}
                      {job.state === "running" && (
                        <button
                          className="button compact"
                          onClick={() =>
                            perform(
                              () => window.boxFleet.cancelJob(job.id),
                              "ส่งคำสั่งยกเลิกแล้ว",
                            )
                          }
                        >
                          ยกเลิก
                        </button>
                      )}
                      {job.state !== "running" &&
                        !["macro", "slot-files"].includes(job.action.type) &&
                        job.targets.some(
                          (target) =>
                            target.state === "failed" && !target.retryJobId,
                        ) && (
                          <button
                            className="button compact"
                            onClick={() =>
                              perform(async () => {
                                const failed = job.targets.filter(
                                  (t) => t.state === "failed" && !t.retryJobId,
                                );
                                if (
                                  !window.confirm(
                                    "ส่งซ้ำ " +
                                      failed.length +
                                      " เครื่อง?\n" +
                                      failed
                                        .map(
                                          (t) =>
                                            devices.find(
                                              (d) => d.id === t.deviceId,
                                            )?.serial || t.deviceId,
                                        )
                                        .join("\n"),
                                  )
                                )
                                  return false;
                                return window.boxFleet.retryFailed(job.id);
                              }, "เริ่มส่งซ้ำเฉพาะเครื่องที่ล้มเหลวแล้ว")
                            }
                          >
                            ส่งซ้ำที่ล้มเหลว
                          </button>
                        )}
                    </div>
                  </div>
                  <div className="job-targets">
                    {job.targets.map((target) => (
                      <div key={target.deviceId}>
                        <span>
                          {devices.find(
                            (device) => device.id === target.deviceId,
                          )?.name ||
                            devices.find((d) => d.id === target.deviceId)
                              ?.serial ||
                            target.deviceId}
                        </span>
                        <span
                          className={
                            target.state === "succeeded"
                              ? "green"
                              : target.state === "failed"
                                ? "red"
                                : ""
                          }
                        >
                          {jobLabel[target.state] || target.state}
                          {target.error ? ` · ${target.error}` : ""}{" "}
                          {target.step && "ขั้น " + target.step}{" "}
                          {target.evidence || target.evidenceError || ""}
                          {target.evidenceInfo && (
                            <small>
                              {new Date(target.evidenceInfo.at).toLocaleString(
                                "th",
                              )}{" "}
                              · SHA-256 {target.evidenceInfo.sha256}
                            </small>
                          )}
                          {target.asset && (
                            <small>
                              {target.asset.name} · {target.asset.bytes} bytes ·
                              SHA-256 {target.asset.sha256}
                            </small>
                          )}
                          {target.steps && (
                            <ol>
                              {target.steps.map((s, i) => (
                                <li key={i}>
                                  {actionLabel[s.command.type] ||
                                    s.command.type}{" "}
                                  · {jobLabel[s.state] || s.state} ·{" "}
                                  {s.result && <small>{s.result}</small>}
                                  {s.error && <small className="red">{s.error}</small>}
                                  {s.attempts.length > 0 && (
                                    <details>
                                      <summary>
                                        {s.attempts.length} ครั้ง
                                      </summary>
                                      {s.attempts.map((a, index) => (
                                        <div key={a.id || index}>
                                          {index + 1}.{" "}
                                          {jobLabel[a.state] || a.state} ·{" "}
                                          {a.actor}{" "}
                                          {a.sentAt
                                            ? "ส่ง " +
                                              new Date(
                                                a.sentAt,
                                              ).toLocaleTimeString("th")
                                            : ""}{" "}
                                          {a.correlationId}
                                        </div>
                                      ))}
                                    </details>
                                  )}
                                  {s.command.asset && (
                                    <small>
                                      {s.command.asset.name} ·{" "}
                                      {s.command.asset.bytes} bytes · SHA-256{" "}
                                      {s.command.asset.sha256} · {s.command.destination}
                                    </small>
                                  )}
                                </li>
                              ))}
                            </ol>
                          )}
                        </span>
                        {!target.retryJobId &&
                          (job.action.type !== "macro" || target.steps) &&
                          ["unknown", "failed"].includes(target.state) &&
                          job.state !== "running" && (
                            <button
                              className="button"
                              onClick={() => {
                                if (
                                  confirm(
                                    "ส่งซ้ำ " +
                                      target.deviceId +
                                      (target.steps
                                        ? " จากขั้น " +
                                          (target.step || 1) +
                                          " ตรวจหน้าจอปลายทางก่อนดำเนินการ"
                                        : "") +
                                      "? " +
                                      (target.state === "unknown"
                                        ? "คำสั่งแรกอาจถึงเครื่องแล้ว"
                                        : ""),
                                  )
                                )
                                  perform(
                                    () =>
                                      window.boxFleet.retryFailed({
                                        id: job.id,
                                        step: target.step,
                                        ids: [target.deviceId],
                                        confirmUnknown:
                                          target.state === "unknown",
                                      }),
                                    "เริ่มงานใหม่แล้ว",
                                  );
                              }}
                            >
                              {target.steps
                                ? "ทำต่อจากขั้นที่พลาด"
                                : "ส่งซ้ำเครื่องนี้"}
                            </button>
                          )}
                        {job.action.type === "macro" &&
                          !target.retryJobId &&
                          job.state !== "running" &&
                          ["failed", "unknown"].includes(target.state) && (
                            <button
                              className="button"
                              onClick={() => {
                                if (
                                  confirm(
                                    "เริ่ม Macro ทั้งหมดใหม่ที่ " +
                                      target.deviceId +
                                      "? ขั้นที่เสร็จแล้วจะทำซ้ำ: " +
                                      (target.steps
                                        ?.map((s) => s.command.type)
                                        .join(" → ") ||
                                        snapshot?.macros
                                          .find(
                                            (m) => m.id === job.action.macroId,
                                          )
                                          ?.steps.map((s) => s.type)
                                          .join(" → ")),
                                  )
                                )
                                  perform(
                                    () =>
                                      window.boxFleet.retryFailed({
                                        id: job.id,
                                        ids: [target.deviceId],
                                        step: target.step,
                                        confirmUnknown:
                                          target.state === "unknown",
                                        restart: true,
                                      }),
                                    "เริ่ม Macro ใหม่แล้ว",
                                  );
                              }}
                            >
                              เริ่ม Macro ใหม่ทั้งชุด
                            </button>
                          )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>
        )}
        {page === "events" && (
          <details className="panel">
            <summary>ประวัติผู้สั่งงาน</summary>
            {snapshot?.audit?.map((a) => (
              <p key={a.correlationId + "-" + a.at}>
                {formatTime(a.at)} · {a.actor} · {a.type} ·{" "}
                {devices.find((d) => d.id === a.deviceId)?.serial} ·{" "}
                {jobLabel[a.state]} · {a.correlationId}
              </p>
            ))}
          </details>
        )}
        {page === "events" && (
          <section className="panel">
            <div className="section-head">
              <div>
                <h2>ประวัติสถานะอุปกรณ์</h2>
                <p>บันทึกการพบเครื่อง การหลุด และการเปลี่ยนสถานะล่าสุด</p>
              </div>
            </div>
            {!snapshot?.events.length ? (
              <div className="empty">ยังไม่มีเหตุการณ์</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>เวลา</th>
                      <th>เครื่อง</th>
                      <th>โฮสต์</th>
                      <th>จาก</th>
                      <th>เป็น</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.events.map((event) => (
                      <tr key={event.id}>
                        <td>{formatTime(event.at)}</td>
                        <td>
                          {devices.find(
                            (device) => device.id === event.deviceId,
                          )?.name || event.serial}
                        </td>
                        <td>{event.hostId}</td>
                        <td>
                          {event.from
                            ? stateLabel[event.from] || event.from
                            : "เริ่มตรวจพบ"}
                        </td>
                        <td>{stateLabel[event.to] || event.to}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
        {page === "automation" && (
          <div className="two-columns">
            <section className="panel">
              <h2>สร้าง Macro</h2>
              <p className="muted">
                เพิ่มคำสั่งตามลำดับ แล้วบันทึกเพื่อใช้กับกลุ่มเครื่อง
              </p>
              <label className="field-label">ชื่อ Macro</label>
              <input
                value={macroName}
                onChange={(event) => setMacroName(event.target.value)}
                placeholder="เช่น เปิดหน้าหลักและส่งข้อความ"
              />
              <label>
                ลองซ้ำเมื่อ Home เปิดแอป หรือตรวจส่วนเสริมล้มเหลว{" "}
                <input
                  type="number"
                  min="0"
                  max="3"
                  value={macroRetries}
                  onChange={(e) => setMacroRetries(Number(e.target.value))}
                />
              </label>
              <label>
                ความเร็ว Macro (0.25–4 เท่า)
                <input
                  type="number"
                  min="0.25"
                  max="4"
                  step="0.25"
                  value={macroSpeed}
                  onChange={(event) => setMacroSpeed(event.target.value)}
                />
              </label>
              <div className="builder">
                <button className="button" onClick={() => addStep("home")}>
                  + Home
                </button>
                <button className="button" onClick={() => addStep("back")}>
                  + Back
                </button>
                <button className="button" onClick={() => addStep("recent")}>
                  + Recent
                </button>
                <button className="button" onClick={() => addStep("text")}>
                  + ข้อความ
                </button>
                <button className="button" onClick={() => addStep("launch")}>
                  + เปิดแอป
                </button>
                <button className="button" onClick={() => addStep("wait")}>
                  + รอ
                </button>
                <button className="button" onClick={() => addStep("random-wait")}>
                  + รอสุ่ม
                </button>
                <button className="button" onClick={() => addStep("loop")}>
                  วนซ้ำขั้นตอนทั้งหมด
                </button>
              </div>
              <div className="form-row">
                <input
                  placeholder="ข้อความสำหรับขั้นตอน"
                  value={textInput}
                  onChange={(event) => setTextInput(event.target.value)}
                />
                <input
                  placeholder="Package เช่น com.example.app"
                  value={packageInput}
                  onChange={(event) => setPackageInput(event.target.value)}
                />
                <input
                  type="number"
                  min="0"
                  max="60"
                  value={waitSeconds}
                  onChange={(event) => setWaitSeconds(event.target.value)}
                  aria-label="เวลารอเริ่มต้นเป็นวินาที"
                />
                <input
                  type="number"
                  min="0"
                  max="60"
                  value={randomMaxSeconds}
                  onChange={(event) => setRandomMaxSeconds(event.target.value)}
                  aria-label="เวลารอสุ่มสูงสุดเป็นวินาที"
                />
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={loopCount}
                  onChange={(event) => setLoopCount(event.target.value)}
                  aria-label="จำนวนรอบที่วนซ้ำ"
                />
              </div>
              <details>
                <summary>แก้ขั้นตอน JSON และเงื่อนไข</summary>
                <p>
                  ใช้ตัวแปร {"{{serial}}"} หรือ {"{{location}}"} ในข้อความ
                  ตัวอย่างเงื่อนไข
                </p>
                <code>
                  {JSON.stringify({
                    type: "if",
                    field: "platform",
                    equals: "Android",
                    then: [{ type: "home" }],
                    else: [],
                  })}
                </code>
                <textarea
                  key={JSON.stringify(macroSteps)}
                  defaultValue={JSON.stringify(macroSteps, null, 2)}
                  onBlur={(e) => {
                    try {
                      const steps = JSON.parse(e.target.value);
                      if (
                        !Array.isArray(steps) ||
                        !steps.every((s) => typeof s?.type === "string")
                      )
                        throw Error();
                      setMacroSteps(steps);
                    } catch {
                      setNotice("ตรวจ JSON ของขั้นตอน");
                    }
                  }}
                />
              </details>
              <ol className="steps">
                {macroSteps.map((step, index) => (
                  <li key={index}>
                    <span>
                      {actionLabel[step.type] || step.type}{" "}
                      {step.text ||
                        step.package ||
                        (step.minMs !== undefined
                          ? `${step.minMs / 1000}–${(step.maxMs || 0) / 1000} วินาที`
                          : step.ms !== undefined
                            ? `${step.ms / 1000} วินาที`
                            : step.type === "loop"
                              ? `${step.times} รอบ · ${step.steps?.length || 0} ขั้น`
                              : "")}
                    </span>
                    <button
                      className="link-button"
                      disabled={!index}
                      onClick={() =>
                        setMacroSteps((old) => {
                          const a = old.slice();
                          [a[index], a[index - 1]] = [a[index - 1], a[index]];
                          return a;
                        })
                      }
                    >
                      ขึ้น
                    </button>
                    <button
                      className="link-button"
                      onClick={() =>
                        setMacroSteps((old) =>
                          old.filter((_, i) => i !== index),
                        )
                      }
                    >
                      ลบ
                    </button>
                  </li>
                ))}
              </ol>
              <button
                className="button primary"
                disabled={!macroName || !macroSteps.length}
                onClick={() => {
                  perform(
                    () =>
                      window.boxFleet.saveMacro({
                        id: editMacro,
                        retryCount: macroRetries,
                        speed: Number(macroSpeed),
                        name: macroName,
                        steps: macroSteps,
                      }),
                    "บันทึก Macro แล้ว",
                  );
                  setEditMacro(undefined);
                  setMacroName("");
                  setMacroSteps([]);
                  setMacroSpeed("1");
                }}
              >
                บันทึก Macro
              </button>
              <div className="button-row">
                <button className="button" disabled={!macroName || !macroSteps.length} onClick={() => perform(
                  () => window.boxFleet.saveScript({ name: macroName, steps: macroSteps }),
                  "บันทึกสคริปต์แล้ว",
                )}>บันทึกเป็นสคริปต์จำกัด</button>
                <button className="button" disabled={!macroName || macroSteps.length !== 1} onClick={() => perform(
                  () => window.boxFleet.saveCommand({ name: macroName, action: macroSteps[0] as Record<string, unknown> }),
                  "บันทึกคำสั่งแล้ว",
                )}>บันทึกเป็นคำสั่ง ADB</button>
              </div>
              <p className="muted">สคริปต์รองรับ tap/swipe/text/wait สูงสุด 20 ขั้น และเวลารอรวม 120 วินาที คลังคำสั่งรับเฉพาะคำสั่ง ADB ที่อนุญาต ไม่มี shell หรือ Node</p>
            </section>
            <section className="panel">
              <h2>Macro และตารางงาน</h2>
              <p className="muted">
                เลือกเครื่องจากหน้าจอรวมก่อนรันหรือกำหนดเวลา
              </p>
              <details>
                <summary>ข้อมูลต่างกันรายเครื่อง (CSV/TSV)</summary>
                <p className="muted">
                  หัวตารางต้องเริ่มด้วย deviceId แล้วใช้ชื่อคอลัมน์ใน Macro เช่น {"{{caption}}"} ข้อมูลอยู่ในหน่วยความจำจนปิดแอป แต่ข้อความที่ส่งจริงจะอยู่ในประวัติงาน
                </p>
                <button
                  className="button compact"
                  disabled={!selected.length}
                  onClick={() => {
                    const csv = "deviceId,caption\n" + selected.map((id) => `${id},`).join("\n") + "\n";
                    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "boxfleet-device-data.csv";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  ดาวน์โหลดแม่แบบของเครื่องที่เลือก
                </button>
                <input
                  type="file"
                  accept=".csv,.tsv,text/csv,text/tab-separated-values"
                  aria-label="นำเข้า CSV หรือ TSV รายเครื่อง"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    try {
                      const rows = parseDeviceData(await file.text());
                      setDeviceData(rows);
                      setDeviceDataName(file.name);
                      setNotice(`อ่านข้อมูล ${Object.keys(rows).length} เครื่องแล้ว`);
                    } catch (error) {
                      setNotice(String(error));
                    }
                  }}
                />
                {deviceDataName && (
                  <p className="muted">
                    {deviceDataName} · ตรงกับเครื่องที่เลือก {Object.keys(macroVariables(selected)).length}/{selected.length}
                    <button className="link-button" onClick={() => { setDeviceData({}); setDeviceDataName(""); }}>ล้างข้อมูล</button>
                  </p>
                )}
              </details>
              {!snapshot?.macros.length ? (
                <div className="empty compact-empty">ยังไม่มี Macro</div>
              ) : (
                snapshot.macros.map((macro) => (
                  <div className="macro" key={macro.id}>
                    <strong>{macro.name}{macro.kind === "script" ? " · สคริปต์จำกัด" : ""}</strong>
                    {macro.history?.map((v) => (
                      <button
                        key={v.version}
                        className="link-button"
                        onClick={() => {
                          setEditMacro(undefined);
                          setMacroName(macro.name + " v" + v.version);
                          setMacroSteps(v.steps);
                        }}
                      >
                        โหลดรุ่น {v.version}
                      </button>
                    ))}
                    <button
                      className="link-button"
                      onClick={() => {
                        setEditMacro(macro.id);
                        setMacroRetries(macro.retryCount || 0);
                        setMacroSpeed(String(macro.speed || 1));
                        setMacroName(macro.name);
                        setMacroSteps(macro.steps);
                        setMacroSpeed(String(macro.speed || 1));
                      }}
                    >
                      แก้ไขรุ่น {macro.version}
                    </button>
                    <button
                      className="link-button"
                      onClick={() => {
                        setEditMacro(undefined);
                        setMacroName(macro.name + " (สำเนา)");
                        setMacroSteps(macro.steps);
                      }}
                    >
                      ใช้เป็นต้นแบบ
                    </button>
                    <button
                      className="button compact"
                      disabled={!selected.length}
                      onClick={async () => {
                        try {
                          const rows = await window.boxFleet.preview({
                            macroId: macro.id,
                            deviceIds: selected,
                            variables: macroVariables(selected),
                            planSeed: crypto.randomUUID(),
                          });
                          window.alert(
                            rows
                              .map(
                                (r) =>
                                  r.name +
                                  " · " +
                                  r.route +
                                  "\n" +
                                  r.steps
                                    .map(
                                      (s) =>
                                        s.type +
                                        " " +
                                        Object.entries(s)
                                          .filter(
                                            ([k]) =>
                                              !["type", "supported"].includes(
                                                k,
                                              ),
                                          )
                                          .map(
                                            ([k, v]) =>
                                              k +
                                              "=" +
                                              (typeof v === "object"
                                                ? JSON.stringify(v)
                                                : String(v)),
                                          )
                                          .join(" ") +
                                        (s.supported
                                          ? ""
                                          : " (" +
                                            (s.reason || "ไม่รองรับ") +
                                            ")"),
                                    )
                                    .join(" → "),
                              )
                              .join("\n"),
                          );
                        } catch (e) {
                          setNotice(String(e));
                        }
                      }}
                    >
                      ทดลองดูขั้นตอน
                    </button>
                    <small>
                      {macro.steps.length} ขั้นตอน · รุ่น {macro.version}
                    </small>
                    <div className="button-row">
                      <button
                        className="button compact"
                        disabled={!selected.length}
                        onClick={() =>
                          perform(async () => {
                            const input = {
                              macroId: macro.id,
                              deviceIds: selected,
                              variables: macroVariables(selected),
                              planSeed: crypto.randomUUID(),
                            };
                            const rows = await window.boxFleet.preview(input);
                            if (
                              !window.confirm(
                                rows
                                  .map(
                                    (r) =>
                                      r.name +
                                      " · " +
                                      r.route +
                                      " · " +
                                      r.steps
                                        .map(
                                          (s) =>
                                            s.type + " " + Object.entries(s)
                                              .filter(([key]) => !["type", "supported", "reason"].includes(key))
                                              .map(([key, value]) => `${key}=${String(value)}`)
                                              .join(" ") +
                                            (s.supported
                                              ? ""
                                              : " (" +
                                                (s.reason || "ไม่รองรับ") +
                                                ")"),
                                        )
                                        .join(" → "),
                                  )
                                  .join("\n"),
                              )
                            )
                              return false;
                            return macro.kind === "script"
                              ? window.boxFleet.runScript({ scriptId: macro.id, deviceIds: input.deviceIds, variables: input.variables, planSeed: input.planSeed })
                              : window.boxFleet.runMacro(input);
                          }, "เริ่ม Macro แล้ว")
                        }
                      >
                        รันกับ {selected.length} เครื่อง
                      </button>
                      <button
                        className="button compact"
                        disabled={!selected.length}
                        onClick={() =>
                          perform(async () => {
                            if (
                              !window.confirm(
                                "ตั้งตาราง " +
                                  macro.name +
                                  " กับ " +
                                  selected.length +
                                  " เครื่อง?\n" +
                                  selected
                                    .map(
                                      (id) =>
                                        devices.find((d) => d.id === id)
                                          ?.serial || id,
                                    )
                                    .join("\n"),
                              )
                            )
                              return false;
                            return window.boxFleet.setSchedule({
                              macroId: macro.id,
                              deviceIds: selected,
                              intervalMinutes: Number(intervalMinutes),
                              enabled: true,
                            });
                          }, "ตั้งเวลางานแล้ว")
                        }
                      >
                        ตั้งเวลา
                      </button>
                      <button
                        className="link-button"
                        onClick={() =>
                          perform(
                            () => window.boxFleet.deleteMacro(macro.id),
                            "ลบ Macro แล้ว",
                          )
                        }
                      >
                        ลบ
                      </button>
                    </div>
                  </div>
                ))
              )}
              <h3>คลังคำสั่ง ADB ที่บันทึก</h3>
              {!snapshot?.commands?.length && <p className="muted">ยังไม่มีคำสั่งที่บันทึก</p>}
              {snapshot?.commands?.map((command) => <div className="macro" key={command.id}>
                <strong>{command.name}</strong>
                <small>{actionLabel[String(command.action.type)] || String(command.action.type)} · {JSON.stringify(command.action)}</small>
                <div className="button-row">
                  <button className="button compact" disabled={!selected.length} onClick={() => batchAction(command.action)}>ทดลองดูและรันกับ {selected.length} เครื่อง</button>
                  <button className="link-button" onClick={() => perform(() => window.boxFleet.deleteCommand(command.id), "ลบคำสั่งแล้ว")}>ลบ</button>
                </div>
              </div>)}
              <label className="field-label">รันซ้ำทุกกี่นาที</label>
              <input
                type="number"
                min="1"
                max="10080"
                value={intervalMinutes}
                onChange={(event) => setIntervalMinutes(event.target.value)}
              />
              {snapshot?.schedules.map((schedule) => (
                <div className="schedule" key={schedule.id}>
                  <button
                    className="button"
                    onClick={() =>
                      perform(
                        () =>
                          window.boxFleet.setSchedule({
                            ...schedule,
                            enabled: !schedule.enabled,
                          }),
                        "บันทึกตารางแล้ว",
                      )
                    }
                  >
                    {schedule.enabled ? "พัก" : "เปิดใช้"}
                  </button>
                  <span>
                    {snapshot.macros.find(
                      (macro) => macro.id === schedule.macroId,
                    )?.name || "Macro"}{" "}
                    · ทุก {schedule.intervalMinutes} นาที
                    <small>ครั้งถัดไป {formatTime(schedule.nextRunAt)}</small>
                  </span>
                  <button
                    className="link-button"
                    onClick={() =>
                      perform(
                        () => window.boxFleet.deleteSchedule(schedule.id),
                        "ลบตารางงานแล้ว",
                      )
                    }
                  >
                    ลบ
                  </button>
                </div>
              ))}
            </section>
          </div>
        )}
        {page === "videoQa" && snapshot && <VideoQaPage snapshot={snapshot} role={sessionRole || "admin"} perform={perform} focusDevice={setFocusId} />}
        {page === "hosts" && <HostsPage snapshot={snapshot} perform={perform} />}
        {page === "settings" && snapshot?.settings.sharedMode && (
          <button
            className="button"
            onClick={async () => {
              await window.boxFleet.logout();
              onReset();
            }}
          >
            ออกจากระบบ
          </button>
        )}
        {page === "settings" && (
          <nav className="settings-tabs" role="tablist" aria-label="หมวดตั้งค่า">
            {([
              ["general", "ทั่วไป"],
              ["display", "จอและงาน"],
              ["shortcuts", "คีย์ลัด"],
              ["data", "ข้อมูลและการสำรอง"],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={settingsSection === id} onClick={() => setSettingsSection(id)}>{label}</button>
            ))}
          </nav>
        )}
        {page === "settings" && snapshot && (
          <Preferences
            settings={snapshot.settings}
            section={settingsSection}
            adbKeyConfigured={snapshot.tools.adbKeyConfigured}
            simulator={snapshot.simulator}
            authorization={{
              ready: snapshot.devices.filter((device) => device.hostId === "local" && device.state === "device").length,
              unauthorized: snapshot.devices.filter((device) => device.hostId === "local" && device.state === "unauthorized").length,
            }}
            onKeyChanged={() => {
              window.boxFleet.snapshot().then(setSnapshot).catch((error) => setNotice(String(error)));
              setNotice("ADB server รีสตาร์ตแล้ว ตรวจสถานะ authorization ของแต่ละเครื่อง");
            }}
            save={(v) =>
              perform(() => window.boxFleet.setSettings(v), "บันทึกแล้ว")
            }
          />
        )}
        {page === "settings" && settingsSection === "display" && (
          <div className="settings-extra">
            <section className="panel">
              <h2>การอัปเดตภาพและคิว</h2>
              <label className="field-label" htmlFor="setting-thumbnail-interval">ช่วงอัปเดตภาพย่อ</label>
              <select
                id="setting-thumbnail-interval"
                value={snapshot?.settings.thumbnailInterval || 5000}
                onChange={(event) =>
                  perform(
                    () =>
                      window.boxFleet.setSettings({
                        thumbnailInterval: Number(event.target.value),
                      }),
                    "บันทึกแล้ว",
                  )
                }
              >
                <option value="2000">2 วินาที</option>
                <option value="5000">5 วินาที</option>
                <option value="10000">10 วินาที</option>
                <option value="30000">30 วินาที</option>
                {snapshot?.settings.thumbnailInterval && ![2000, 5000, 10000, 30000].includes(snapshot.settings.thumbnailInterval) && <option value={snapshot.settings.thumbnailInterval}>{snapshot.settings.thumbnailInterval} ms (ค่าที่บันทึกไว้)</option>}
              </select>
              <label className="field-label" htmlFor="setting-max-concurrent">จำนวนงานพร้อมกันสูงสุด</label>
              <select
                id="setting-max-concurrent"
                value={snapshot?.settings.maxConcurrent || 8}
                onChange={(event) =>
                  perform(
                    () =>
                      window.boxFleet.setSettings({
                        maxConcurrent: Number(event.target.value),
                      }),
                    "บันทึกแล้ว",
                  )
                }
              >
                <option value="2">2</option>
                <option value="4">4</option>
                <option value="8">8</option>
                <option value="16">16</option>
                <option value="32">32</option>
                {snapshot?.settings.maxConcurrent && ![2, 4, 8, 16, 32].includes(snapshot.settings.maxConcurrent) && <option value={snapshot.settings.maxConcurrent}>{snapshot.settings.maxConcurrent} (ค่าที่บันทึกไว้)</option>}
              </select>
            </section>
          </div>
        )}
        {page === "settings" && settingsSection === "data" && (
          <div className="settings-extra">
            <section className="panel">
              <h2>ข้อมูลและการสำรอง</h2>
              <p className="muted">ข้อมูลสำรองไม่รวม token ของโฮสต์</p>
              <button
                className="button full"
                onClick={() =>
                  perform(
                    () => window.boxFleet.exportData(),
                    "ส่งออกข้อมูลแล้ว",
                  )
                }
              >
                ส่งออกข้อมูล
              </button>
              <button
                className="button full"
                onClick={() =>
                  perform(
                    () => window.boxFleet.importData(),
                    "นำเข้าข้อมูลแล้ว",
                  )
                }
              >
                นำเข้าข้อมูล
              </button>
              <button
                className="button full"
                onClick={() => {
                  if (confirm("กู้ทะเบียนจากสำเนาก่อนนำเข้าครั้งล่าสุด?"))
                    perform(
                      () => window.boxFleet.restorePrevious(),
                      "กู้คืนแล้ว",
                    );
                }}
              >
                กู้คืนก่อนนำเข้า
              </button>
              <button
                className="button full"
                onClick={() =>
                  perform(
                    () => window.boxFleet.diagnostics(),
                    "บันทึกข้อมูลวินิจฉัยแล้ว",
                  )
                }
              >
                บันทึกข้อมูลวินิจฉัย
              </button>
              <label className="field-label" htmlFor="diagnostic-range">ช่วง log วินิจฉัย</label>
              <select id="diagnostic-range" value={diagnosticHours} onChange={(event) => setDiagnosticHours(Number(event.target.value) as 24 | 168 | 336)}>
                <option value={24}>24 ชั่วโมงล่าสุด</option>
                <option value={168}>7 วันล่าสุด</option>
                <option value={336}>14 วันล่าสุด</option>
              </select>
              <button className="button full" disabled={snapshot?.settings.sharedMode && sessionRole !== "admin"}
                title={snapshot?.settings.sharedMode && sessionRole !== "admin" ? "ต้องใช้สิทธิ์ admin เพื่อส่งออก log วินิจฉัย" : "ส่งออกเหตุการณ์ที่คัดข้อมูลอ่อนไหวแล้ว"}
                onClick={() => perform(
                () => window.boxFleet.exportDiagnosticLog(diagnosticHours),
                "ส่งออก log วินิจฉัยแล้ว",
              )}>ส่งออก log วินิจฉัย</button>
              <p className="muted">ไฟล์อาจมีรหัสเครื่องหรือรหัสผู้ใช้แบบแทนค่า ส่งให้เฉพาะผู้เกี่ยวข้อง</p>
              {snapshot?.diagnosticStatus && (
                <p className="muted">สถานะ log: {snapshot.diagnosticStatus.writable ? "เขียนได้ตามการตรวจล่าสุด" : "พบการเขียนไม่สำเร็จ"}
                  {snapshot.diagnosticStatus.writeFailures > 0 && ` · เขียนไม่สำเร็จ ${snapshot.diagnosticStatus.writeFailures} เหตุการณ์`}
                  {snapshot.diagnosticStatus.queueDropped > 0 && ` · คิวเต็ม ตัด ${snapshot.diagnosticStatus.queueDropped} เหตุการณ์`}
                  {snapshot.diagnosticStatus.previousRunIncompleteObserved && " · พบ marker ว่าแอปรอบก่อนยังไม่บันทึกการปิดสมบูรณ์ (ไม่ทราบสาเหตุ)"}
                </p>
              )}
              <div className="setting-meta">
                หน่วยความจำแอป {snapshot?.metrics.memoryMb || 0} MB · ทำงานมา{" "}
                {snapshot?.metrics.uptimeSeconds || 0} วินาที
                <br />ADB: {snapshot?.tools.adb || "ไม่พบ"} · scrcpy: {snapshot?.tools.scrcpy || "ไม่พบ"}
              </div>
            </section>
          </div>
        )}
      </main>
      {focused && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setFocusId(null);
          }}
        >
          <section
            className="focus-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`รายละเอียด ${nameOf(focused)}`}
          >
            <div className="focus-head">
              <div>
                <h2>{nameOf(focused)}</h2>
                <small>
                  {focused.serial} · {deviceStatus(focused)}
                </small>
              </div>
              <button className="button" onClick={() => setFocusId(null)}>
                {page === "dashboard" ? "กลับจอรวม" : "ปิด ×"}
              </button>
            </div>
            {notice && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            <div className="focus-body">
              <div className="focus-screen">
                <div className="gesture-selector">
                  <label>ท่าทางบนภาพ</label>
                  <select
                    value={gestureMode}
                    onChange={(event) =>
                      setGestureMode(event.target.value as typeof gestureMode)
                    }
                  >
                    <option value="tap">แตะ</option>
                    <option value="long-press">กดค้าง</option>
                    <option value="swipe">ปัด</option>
                  </select>
                </div>
                {liveId === focusId && snapshot && canStream(focused) ? (
                  <Live
                    key={
                      focused.id +
                      focused.connectionId +
                      (focused.boxSession || "")
                    }
                    deviceId={focused.id}
                    connectionId={focused.connectionId}
                    boxSession={focused.boxSession}
                    onWheel={wheelGesture}
                    settings={{ ...snapshot.settings, fps: focusFps }}
                    count={setStreams}
                    rotation={rotation}
                    startGesture={startGesture}
                    endGesture={(event) => endGesture(event, focused)}
                  />
                ) : imageFor(focused) ? (
                  <img
                    key={focused.id}
                    style={{ transform: `rotate(${rotation}deg)` }}
                    src={imageFor(focused)}
                    data-device={focused.id}
                    data-connection={focused.connectionId || ""}
                    data-session={focused.boxSession || ""}
                    data-frame-time={frames[focused.id] || 0}
                    alt={`ภาพหน้าจอ ${nameOf(focused)}`}
                    draggable={false}
                    onPointerCancel={() => {
                      pointerStart.current = null;
                    }}
                    onWheel={wheelGesture}
                    onPointerDown={startGesture}
                    onPointerUp={(event) => endGesture(event, focused)}
                  />
                ) : (
                  <span>
                    {focused.platform === "iOS" && !can(focused, "screenshot")
                      ? "ดูข้อมูลได้ · ต้องเชื่อม XCUITest เพื่อดูภาพ"
                      : "ยังไม่มีภาพหน้าจอ"}
                  </span>
                )}
              </div>
              <div className="focus-controls" key={focused.id}>
                {focused.platform === "iOS" && !can(focused, "tap") && (
                  <p>
                    อ่านข้อมูลได้ หากต้องการภาพและการควบคุม ให้โฮสต์เชื่อม
                    XCUITest session ของ iPhone เครื่องนี้
                  </p>
                )}
                {focused.platform?.startsWith("iOS") && (
                  <p className="muted">iOS รุ่นนี้มีภาพนิ่งตาม session ที่พร้อม แต่ยังไม่มีจอสด การอัดวิดีโอ การติดตั้ง IPA หรือส่งไฟล์ผ่าน UI</p>
                )}
                <div className="button-row">
                  <select aria-label="FPS จอสดเครื่องนี้" value={focusFps} onChange={(event) => setFocusFps(Number(event.target.value))}>
                    {[5, 10, 20, ...(focused.capabilities?.includes("fps-60") ? [60] : [])].map((fps) =>
                      <option key={fps} value={fps}>เป้าหมาย {fps} fps</option>)}
                  </select>
                  <button className="button" disabled={!canStream(focused) || focused.source === "DeviceFarmer STF" || snapshot?.simulator}
                    title="ตรวจเฟรมต้นทางบนเครื่องจริงประมาณ 2 วินาที แล้วเปิด 60 fps เมื่อวัดได้อย่างน้อย 55 fps"
                    onClick={() => perform(async () => {
                      const result = await window.boxFleet.probe60({ deviceId: focused.id, connectionId: focused.connectionId });
                      if (!result.supported) throw Error(`${result.reason} · วัดได้ ${result.measuredFps} fps`);
                      setFocusFps(60);
                      return result;
                    }, "ตรวจเฟรมต้นทางผ่านแล้ว เปิดตัวเลือก 60 fps")}>ตรวจ 60 fps</button>
                  <button
                    className="button"
                    disabled={
                      !canStream(focused) ||
                      focused.platform?.startsWith("iOS") ||
                      focused.state !== "device"
                    }
                    title={focused.platform?.startsWith("iOS") ? "ยังไม่มี iOS live media pipeline; ภาพนิ่งไม่ใช่จอสด" : "เปิดภาพสดจาก provider ที่รองรับ"}
                    onClick={() =>
                      setLiveId(liveId === focusId ? "" : focused.id)
                    }
                  >
                    {liveId === focusId ? "ปิดจอสด" : "จอสดในแอป"}
                  </button>
                  <button
                    className="button"
                    onClick={() => setRotation((rotation + 90) % 360)}
                  >
                    หมุนภาพ
                  </button>
                  <button
                    className="button"
                    onClick={() =>
                      document
                        .querySelector(".focus-modal")
                        ?.requestFullscreen()
                    }
                  >
                    เต็มจอ
                  </button>
                </div>
                <div className="batch-keys">
                  {(
                    [
                      "home",
                      "back",
                      "recent",
                      "power",
                      "volume-up",
                      "volume-down",
                    ] as const
                  ).map((type) => (
                    <button
                      className="button"
                      key={type}
                      disabled={!can(focused, type)}
                      onClick={() => oneAction({ type })}
                    >
                      {actionLabel[type]}
                    </button>
                  ))}
                </div>
                {focused.providerName && (
                  <small>
                    ภาพ STF ปรับความกว้างได้ FPS คือรอบอ่านภาพของแอป
                    บิตเรตขึ้นกับผู้ให้บริการ STF
                  </small>
                )}
                <h3>ข้อมูลอุปกรณ์</h3>
                {!!focused.serialHistory?.length && (
                  <p>serial ก่อนหน้า {focused.serialHistory.join(", ")}</p>
                )}
                <p>
                  {focused.source} ·{" "}
                  {focused.providerName ||
                    snapshot?.hosts.find((h) => h.id === focused.hostId)?.name}
                  {focused.source === "DeviceFarmer STF" &&
                    " · " +
                      (focused.stfOwner || "ว่าง") +
                      " · " +
                      (focused.boxOwner || "ยังไม่มีผู้จองใน BoxFleet")}
                </p>
                {focused.providerName &&
                  can(focused, "home") &&
                  !can(focused, "text") && (
                    <p>
                      ติดตั้ง BoxFleet Input
                      เพื่อยืนยันข้อความที่พิมพ์และรับไฟล์บน Android 10 ขึ้นไป
                    </p>
                  )}
                {focused.source === "DeviceFarmer STF" &&
                  !can(focused, "home") && (
                    <p>
                      จองเครื่องเพื่อดูภาพ และเข้าสู่ระบบควบคุม STF
                      ที่หน้าโฮสต์เพื่อส่งคำสั่ง
                    </p>
                  )}
                {focused.duplicateRoute && (
                  <div className="button-row">
                    <button
                      className="button"
                      onClick={() =>
                        perform(
                          () => window.boxFleet.selectRoute(focused.id),
                          "เลือกเส้นทางหลักแล้ว",
                        )
                      }
                    >
                      ใช้เส้นทางนี้เป็นหลัก
                    </button>
                    <button
                      className="button"
                      onClick={() =>
                        perform(
                          () => window.boxFleet.selectRoute(focused.id, true),
                          "ยืนยันเครื่องแยกแล้ว",
                        )
                      }
                    >
                      ยืนยันว่าเป็นคนละเครื่อง
                    </button>
                  </div>
                )}
                {focused.error && <p role="alert">{focused.error}</p>}
                {focused.identityPending && (
                  <button
                    className="button"
                    onClick={() => {
                      if (
                        confirm(
                          "ยืนยันว่าเป็นเครื่องใหม่คนละเครื่องกับทะเบียนเดิม?",
                        )
                      )
                        perform(
                          () => window.boxFleet.confirmNew(focused.id),
                          "ยืนยันเครื่องใหม่แล้ว",
                        );
                    }}
                  >
                    ยืนยันว่าเป็นเครื่องใหม่
                  </button>
                )}
                <details>
                  <summary>แก้ไขทะเบียน</summary>
                  <label className="field-label">ชื่อเครื่อง</label>
                  <input
                    defaultValue={focused.name || ""}
                    key={`${focused.id}-name`}
                    onBlur={(event) => {
                      if (event.target.value !== (focused.name || ""))
                        perform(
                          () =>
                            window.boxFleet.setDevice({
                              id: focused.id,
                              name: event.target.value,
                            }),
                          "บันทึกชื่อแล้ว",
                        );
                    }}
                  />
                  <label className="field-label">กลุ่ม</label>
                  <select
                    value={focused.groupId || ""}
                    onChange={(event) =>
                      perform(
                        () =>
                          window.boxFleet.setDevice({
                            id: focused.id,
                            groupId: event.target.value || null,
                          }),
                        "บันทึกกลุ่มแล้ว",
                      )
                    }
                  >
                    <option value="">ไม่มีกลุ่ม</option>
                    {snapshot?.groups.map((group) => (
                      <option value={group.id} key={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                  <label className="field-label">หมายเลขช่องในทะเบียน (1–200)</label>
                  <input
                    type="number"
                    aria-label="หมายเลขช่องในทะเบียน"
                    min="1"
                    max="200"
                    defaultValue={focused.slot || ""}
                    key={`${focused.id}-slot`}
                    onBlur={(event) => {
                      const slot = event.target.value ? Number(event.target.value) : null;
                      if (slot !== (focused.slot || null)) perform(
                        () => window.boxFleet.setDevice({ id: focused.id, slot }),
                        "บันทึกหมายเลขช่องแล้ว",
                      );
                    }}
                  />
                  <label className="field-label">ตำแหน่งกล่อง/ช่อง</label>
                  <input
                    defaultValue={focused.location || ""}
                    key={`${focused.id}-location`}
                    onBlur={(event) => {
                      if (event.target.value !== (focused.location || ""))
                        perform(
                          () =>
                            window.boxFleet.setDevice({
                              id: focused.id,
                              location: event.target.value,
                            }),
                          "บันทึกตำแหน่งแล้ว",
                        );
                    }}
                  />
                  <label className="field-label">แท็ก (คั่นด้วยจุลภาค)</label>
                  <input
                    defaultValue={(focused.tags || []).join(", ")}
                    key={`${focused.id}-tags`}
                    onBlur={(event) => {
                      const tags = event.target.value
                        .split(",")
                        .map((tag) => tag.trim())
                        .filter(Boolean);
                      if (tags.join(",") !== (focused.tags || []).join(","))
                        perform(
                          () =>
                            window.boxFleet.setDevice({ id: focused.id, tags }),
                          "บันทึกแท็กแล้ว",
                        );
                    }}
                  />
                  <label className="field-label">หมายเหตุ</label>
                  <textarea
                    rows={2}
                    defaultValue={focused.note || ""}
                    key={`${focused.id}-note`}
                    onBlur={(event) => {
                      if (event.target.value !== (focused.note || ""))
                        perform(
                          () =>
                            window.boxFleet.setDevice({
                              id: focused.id,
                              note: event.target.value,
                            }),
                          "บันทึกหมายเหตุแล้ว",
                        );
                    }}
                  />
                </details>
                <button
                  className="button"
                  disabled={
                    focused.source === "DeviceFarmer STF" &&
                    (focused.stfBusy ||
                      focused.state !== "device" ||
                      focused.identityPending)
                  }
                  onClick={() =>
                    perform(
                      () => window.boxFleet.reserve(focused.id, 15),
                      "จอง 15 นาทีแล้ว",
                    )
                  }
                >
                  จอง 15 นาที
                </button>
                <button
                  className="button"
                  disabled={
                    focused.source === "DeviceFarmer STF" && !focused.boxSession
                  }
                  onClick={() =>
                    perform(
                      () => window.boxFleet.reserve(focused.id, 0),
                      "คืนเครื่องแล้ว",
                    )
                  }
                >
                  คืนเครื่อง
                </button>
                <div className="device-spec">
                  {focused.platform || "Android"}{" "}
                  {focused.systemVersion || focused.android || "—"} ·{" "}
                  {focused.resolution || "ไม่ทราบความละเอียด"} · แบตเตอรี่{" "}
                  {focused.battery ?? "—"}%<br />
                  IP {focused.ip || "—"} · พื้นที่ว่าง{" "}
                  {focused.storageFreeMb == null
                    ? "—"
                    : `${focused.storageFreeMb} MB`}{" "}
                  ·{" "}
                  {focused.platform === "iOS"
                    ? "การเชื่อมต่อ " + (focused.appleTransport || "—")
                    : "USB " + (focused.usbPath || "—")}
                </div>
                <p>
                  อ่านล่าสุด {formatTime(focused.readAt || focused.lastSeen)} ·{" "}
                  {focused.capabilities?.join(", ")}
                </p>
                <button
                  className="button full"
                  disabled={!can(focused, "screenshot")}
                  onClick={() =>
                    perform(
                      () => window.boxFleet.saveScreenshot(focused.id),
                      "บันทึกภาพหน้าจอแล้ว",
                    )
                  }
                >
                  บันทึกภาพหน้าจอ
                </button>
                <button
                  className="button full"
                  disabled={
                    focused.hostId !== "local" ||
                    focused.platform?.startsWith("iOS") ||
                    !snapshot?.tools.scrcpy ||
                    snapshot?.simulator
                  }
                  title={focused.platform?.startsWith("iOS") ? "ยังไม่มีการอัดวิดีโอ iOS" : "MP4 ต้องใช้ scrcpy บนโฮสต์ Android local; ตรวจไฟล์หลังหยุด"}
                  onClick={() => toggleRecording(focused)}
                >
                  {recordingIds.includes(focused.id)
                    ? "หยุดบันทึกวิดีโอ"
                    : "เริ่มบันทึกวิดีโอ"}
                </button>
                <button
                  className="button full"
                  disabled={
                    !can(focused, "tap") ||
                    !canStream(focused)
                  }
                  onClick={() =>
                    perform(
                      () => window.boxFleet.openDetached(focused.id),
                      "เปิดหน้าต่างควบคุมแล้ว",
                    )
                  }
                >
                  เปิดจอควบคุมสด ↗
                </button>
                <button
                  className="button full"
                  disabled={!can(focused, "tap") || !canStream(focused) || !["win32", "darwin"].includes(window.boxFleet.hostPlatform)}
                  title={["win32", "darwin"].includes(window.boxFleet.hostPlatform)
                    ? "เปิดหน้าต่างควบคุมที่ลอยเหนือหน้าต่างอื่น"
                    : "โหมดลอยทับรองรับ Windows และ macOS; บน Linux ใช้หน้าต่างแยกปกติ"}
                  onClick={() => perform(() => window.boxFleet.openDetached(focused.id, true), "เปิดหน้าต่างควบคุมลอยทับแล้ว")}
                >
                  เปิดจอควบคุมลอยทับ ↗
                </button>
                <div className="button-row">
                  {(["clipboard-copy", "clipboard-paste", "notifications-open", "notifications-close"] as const).map((type) => (
                    <button key={type} className="button" disabled={!can(focused, type)}
                      title={can(focused, type) ? "คำสั่งทำงานกับแอปที่อยู่หน้าจอ Android อาจไม่ยืนยันผลในแอปปลายทาง" : "Provider หรือ session ไม่รองรับคำสั่งนี้"}
                      onClick={() => oneAction({ type })}>{actionLabel[type]}</button>
                  ))}
                </div>
                <button className="button full" disabled={!can(focused, "text")}
                  title={can(focused, "text") ? "อ่าน clipboard คอมเมื่อกด แล้วส่งไปช่องที่โฟกัสบนเครื่องนี้; ไม่เก็บข้อความในประวัติ" : "Provider หรือ session ไม่รองรับการส่งข้อความ"}
                  onClick={() => perform(() => window.boxFleet.pasteDesktopClipboard({ deviceId: focused.id,
                    connectionId: focused.connectionId, boxSession: focused.boxSession }),
                  "ส่งข้อความจาก clipboard คอมแล้ว ตรวจผลในช่องปลายทาง")}
                >วางข้อความจาก clipboard คอม</button>
                <button
                  className="button full"
                  onClick={() =>
                    perform(async () => {
                      await window.boxFleet.refresh();
                    }, "รีเฟรชข้อมูลแล้ว")
                  }
                >
                  รีเฟรชข้อมูล
                </button>
                <details>
                  <summary>ข้อความ ไฟล์ และ Macro</summary>
                  <label>
                    <input
                      type="checkbox"
                      checked={sync}
                      disabled={!selected.length || !focused || !selected.includes(focused.id)}
                      onChange={(e) => {
                        if (!e.target.checked) {
                          setSync(false);
                          syncKey.current = "";
                          return;
                        }
                        const rows = selected.map((id) => devices.find((d) => d.id === id));
                        if (rows.some((d) => !d || d.state !== "device" || !d.connectionId))
                          return setNotice("เลือกเฉพาะเครื่องที่เชื่อมต่อแล้ว");
                        if (!window.confirm("เปิดซิงก์คำสั่งกับเครื่องต่อไปนี้จนกว่าจะปิดหรือเปลี่ยนการเลือก?\n" + rows.map((d) => d?.serial).join("\n")))
                          return;
                        syncKey.current = selectedConnectionKey();
                        setSync(true);
                      }}
                    />{" "}
                    ใช้เครื่องนี้เป็นเครื่องหลัก ซิงก์กับ {selected.length}{" "}
                    เครื่อง
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={recordMacro}
                      onChange={(e) => {
                        setRecordMacro(e.target.checked);
                        lastRecordedAt.current = 0;
                        lastRecordedDevice.current = "";
                      }}
                    />{" "}
                    บันทึกคำสั่งลง Macro (กด F2 เพื่อจบ)
                  </label>
                  <div className="button-row">
                    {["helper-status", "helper-install", "helper-remove"].map(
                      (op, i) => (
                        <button
                          key={op}
                          className="button"
                          disabled={
                            focused.platform?.startsWith("iOS") ||
                            (!!focused.providerName &&
                              !can(
                                focused,
                                op === "helper-install" ? "install" : op,
                              ))
                          }
                          onClick={async () => {
                            try {
                              const r =
                                op === "helper-install"
                                  ? await window.boxFleet.helperInstall(
                                      focused.id,
                                    )
                                  : await window.boxFleet.action({
                                      deviceId: focused.id,
                                      action: { type: op },
                                    });
                              setNotice(String(r || "ดำเนินการแล้ว"));
                            } catch (e) {
                              setNotice(String(e));
                            }
                          }}
                        >
                          {
                            [
                              "ตรวจส่วนเสริม",
                              "ติดตั้งส่วนเสริม",
                              "ถอดส่วนเสริม",
                            ][i]
                          }
                        </button>
                      ),
                    )}
                  </div>
                  <select
                    aria-label="ข้อความใช้บ่อย"
                    value=""
                    onChange={(e) => setTextInput(e.target.value)}
                  >
                    <option value="">ข้อความใช้บ่อย</option>
                    {(snapshot?.settings.snippets || "")
                      .split("\n")
                      .filter(Boolean)
                      .map((t, i) => (
                        <option key={i}>{t}</option>
                      ))}
                  </select>
                  <label className="field-label">ส่งข้อความ</label>
                  <div className="form-row">
                    <input
                      value={textInput}
                      onChange={(event) => setTextInput(event.target.value)}
                      placeholder="พิมพ์หรือวางข้อความ"
                    />
                    <button
                      className="button primary"
                      disabled={!can(focused, "text")}
                      onClick={() =>
                        oneAction({ type: "text", text: textInput })
                      }
                    >
                      ส่ง
                    </button>
                  </div>
                  <label className="field-label">เปิดแอป</label>
                  <div className="form-row">
                    <input
                      value={packageInput}
                      onChange={(event) => setPackageInput(event.target.value)}
                      placeholder="com.example.app"
                    />
                    <button
                      className="button"
                      disabled={!can(focused, "launch")}
                      onClick={() =>
                        oneAction({ type: "launch", package: packageInput })
                      }
                    >
                      เปิด
                    </button>
                  </div>
                  <div className="button-row">
                    <button className="button" disabled={!can(focused, "app-list")} onClick={() => appQuery("app-list")}>รายการแอป</button>
                    <button className="button" disabled={!can(focused, "app-foreground")} onClick={() => appQuery("app-foreground")}>แอปหน้าจอ</button>
                  </div>
                  {foregroundApp && <p className="muted">หน้าจอ: {foregroundApp}</p>}
                  {installedApps.length > 0 && <select aria-label="แอปที่ติดตั้ง" value="" onChange={(event) => setPackageInput(event.target.value)}>
                    <option value="">เลือกแอปจากรายการ ({installedApps.length})</option>
                    {installedApps.map((pkg) => <option key={pkg} value={pkg}>{pkg}</option>)}
                  </select>}
                  <div className="button-row">
                    <button className="button" disabled={!can(focused, "app-stop") || !packageInput} onClick={() => appMutation("app-stop")}>หยุดแอป</button>
                    <button className="button" disabled={!can(focused, "app-clear") || !packageInput} onClick={() => appMutation("app-clear")}>ล้างข้อมูลแอป</button>
                    <button className="button" disabled={!can(focused, "app-uninstall") || !packageInput} onClick={() => appMutation("app-uninstall")}>ถอนติดตั้ง</button>
                    <button className="button" disabled={!can(focused, "app-export-bundle") || !packageInput || focused.platform?.startsWith("iOS") || snapshot?.simulator} title={can(focused, "app-export-bundle") ? "บันทึก base และ split APK พร้อม SHA-256 ในโฟลเดอร์ที่เลือก" : "Provider หรือ session ไม่รองรับการส่งออก APK"} onClick={() => perform(
                      () => window.boxFleet.exportApp({ deviceId: focused.id, package: packageInput.trim(), connectionId: focused.connectionId }),
                      "บันทึกชุด APK พร้อม manifest แล้ว",
                    )}>ส่งออก APK</button>
                  </div>
                  <div className="button-row">
                    <button
                      className="button"
                      disabled={!can(focused, "install")}
                      title={focused.platform?.startsWith("iOS") ? "ยังไม่มีการตรวจ signing/UDID และติดตั้ง IPA ในเส้นทางนี้" : "Provider หรือสิทธิ์ต้องรองรับ APK"}
                      onClick={() => fileAction("install", false)}
                    >
                      ติดตั้ง APK
                    </button>
                    <button
                      className="button"
                      disabled={!can(focused, "push")}
                      title={focused.platform?.startsWith("iOS") ? "ยังไม่มีเส้นทางส่งไฟล์ iOS ที่ยืนยันผลปลายทาง" : "Provider หรือสิทธิ์ต้องรองรับการส่งไฟล์"}
                      onClick={() => fileAction("push", false)}
                    >
                      ส่งไฟล์
                    </button>
                  </div>
                </details>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function Root() {
  const [sessionEpoch, setSessionEpoch] = useState(0);
  return <App key={sessionEpoch} onReset={() => setSessionEpoch((value) => value + 1)} />;
}

createRoot(document.getElementById("root")!).render(<Root />);
