import { useMemo, useState } from "react";
import type { Snapshot, VideoQaSource, VideoQaVideo } from "./types";

const platformNames = { facebook: "Facebook Page", instagram: "Instagram", tiktok: "TikTok", shopee: "Shopee" } as const;
const sourceKind = { facebook: "page", instagram: "account", tiktok: "account", shopee: "shop" } as const;
const stateNames: Record<string, string> = { queued: "รอตรวจ", opening: "กำลังเปิด", target_verified: "ยืนยันเป้าหมายแล้ว",
  playing: "กำลังตรวจการเล่น", completed: "ผู้ใช้ยืนยันว่าเล่นจบ", monitored: "ผู้ใช้ยืนยันว่าเฝ้าดู Live ครบเวลา",
  failed: "ผิดพลาด", unknown: "ไม่ทราบผล", cancelled: "ยกเลิก", running: "กำลังทำ", paused: "พัก",
  "completed-with-errors": "เสร็จโดยมีปัญหา" };
const reasons = { login_required: "ต้องเข้าสู่ระบบ", mfa_required: "ต้องยืนยันตัวตนหลายขั้น", captcha_required: "ต้องตอบ CAPTCHA",
  wrong_target: "เปิดผิดวิดีโอ", frame_stale: "ภาพค้าง", buffering: "รอโหลด/เล่นสะดุด",
  ad_interruption: "โฆษณาคั่น", popup_interruption: "หน้าต่างคั่น", access_restricted: "ไม่มีสิทธิ์ดูคอนเทนต์",
  evidence_insufficient: "หลักฐานไม่พอยืนยันการเล่นหรือจุดจบ", video_missing: "ไม่พบวิดีโอ",
  ui_changed: "หน้าจอแอปเปลี่ยน", connection: "การเชื่อมต่อเปลี่ยน", provider: "แอปไม่ตอบสนอง",
  session: "เซสชันเปลี่ยนหรือหมดอายุ", unknown: "ยังตรวจสาเหตุไม่ได้" } as const;
const localDateTime = (value: string) => { const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
type ImportPreview = Awaited<ReturnType<Window["boxFleet"]["videoQaImportPreview"]>>;
type PlanPreview = Awaited<ReturnType<Window["boxFleet"]["videoQaPreview"]>>;

export function VideoQaPage({ snapshot, role, perform, focusDevice }: {
  snapshot: Snapshot; role: string; perform: (task: () => Promise<unknown>, success: string) => Promise<boolean>;
  focusDevice: (id: string) => void;
}) {
  const canEdit = role !== "viewer", canPlan = role === "admin";
  const [tab, setTab] = useState<"registry" | "plans" | "results">("registry");
  const [search, setSearch] = useState("");
  const [platformFilter, setPlatformFilter] = useState("all");
  const [sourceId, setSourceId] = useState("");
  const [platform, setPlatform] = useState<keyof typeof platformNames>("facebook");
  const [sourceLabel, setSourceLabel] = useState(""), [sourceUrl, setSourceUrl] = useState(""), [sourceActive, setSourceActive] = useState(true);
  const [videoId, setVideoId] = useState(""), [videoSourceId, setVideoSourceId] = useState(""), [videoLabel, setVideoLabel] = useState("");
  const [videoUrl, setVideoUrl] = useState(""), [videoKind, setVideoKind] = useState<"video" | "reel" | "live">("video");
  const [videoOrder, setVideoOrder] = useState("1"), [expected, setExpected] = useState(""), [videoActive, setVideoActive] = useState(true);
  const [viewerDeviceId, setViewerDeviceId] = useState(""), [viewerPlatform, setViewerPlatform] = useState<keyof typeof platformNames>("facebook");
  const [viewerLabel, setViewerLabel] = useState(""), [viewerActive, setViewerActive] = useState(true);
  const [importText, setImportText] = useState(""), [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [planName, setPlanName] = useState(""), [mode, setMode] = useState<"distribute" | "compare">("distribute");
  const [videoIds, setVideoIds] = useState<string[]>([]), [deviceIds, setDeviceIds] = useState<string[]>([]);
  const [rounds, setRounds] = useState("1"), [startsAt, setStartsAt] = useState(""), [roundInterval, setRoundInterval] = useState("0"), [endsAt, setEndsAt] = useState("");
  const [autoQueue, setAutoQueue] = useState(false);
  const [planId, setPlanId] = useState(""), [editPlanId, setEditPlanId] = useState(""), [preview, setPreview] = useState<PlanPreview | null>(null), [previewedId, setPreviewedId] = useState("");
  const [runId, setRunId] = useState(""), [resultFilter, setResultFilter] = useState("all"), [resultPage, setResultPage] = useState(0);
  const [sourceFilter, setSourceFilter] = useState("all"), [videoFilter, setVideoFilter] = useState("all"), [deviceFilter, setDeviceFilter] = useState("all");
  const [failureReason, setFailureReason] = useState<keyof typeof reasons>("unknown");
  const [localError, setLocalError] = useState("");
  const sources = snapshot.videoQaSources || [], videos = snapshot.videoQaVideos || [], plans = snapshot.videoQaPlans || [];
  const runs = snapshot.videoQaRuns || [], run = runs.find((row) => row.id === runId) || runs[0];
  const sourceById = useMemo(() => new Map(sources.map((row) => [row.id, row])), [sources]);
  const videoById = useMemo(() => new Map(videos.map((row) => [row.id, row])), [videos]);
  const visibleSources = sources.filter((row) => (platformFilter === "all" || row.platform === platformFilter) &&
    `${row.label} ${row.platform}`.toLowerCase().includes(search.toLowerCase()));
  const visibleVideos = videos.filter((row) => (platformFilter === "all" || sourceById.get(row.sourceId)?.platform === platformFilter) &&
    `${row.label} ${sourceById.get(row.sourceId)?.label || ""}`.toLowerCase().includes(search.toLowerCase()));
  const filteredItems = (run?.items || []).filter((item) =>
    (resultFilter === "all" || item.state === resultFilter || (resultFilter === "review" && ["failed", "unknown"].includes(item.state))) &&
    (sourceFilter === "all" || item.sourceId === sourceFilter) &&
    (videoFilter === "all" || item.videoId === videoFilter) &&
    (deviceFilter === "all" || item.deviceId === deviceFilter));
  const shownItems = filteredItems.slice(resultPage * 50, resultPage * 50 + 50);
  const toggle = (id: string, values: string[], set: (values: string[]) => void) => set(values.includes(id) ? values.filter((v) => v !== id) : [...values, id]);
  async function previewImport() {
    try { setLocalError(""); setImportPreview(await window.boxFleet.videoQaImportPreview(importText)); }
    catch (error) { setLocalError(String(error)); setImportPreview(null); }
  }
  async function previewPlan(id: string) {
    try { setLocalError(""); const rows = await window.boxFleet.videoQaPreview(id); setPreview(rows); setPreviewedId(id); }
    catch (error) { setLocalError(String(error)); setPreview(null); setPreviewedId(""); }
  }
  function editSource(row: VideoQaSource) {
    setSourceId(row.id); setPlatform(row.platform); setSourceLabel(row.label); setSourceUrl(row.url); setSourceActive(row.active); setTab("registry");
  }
  function editVideo(row: VideoQaVideo) {
    setVideoId(row.id); setVideoSourceId(row.sourceId); setVideoLabel(row.label); setVideoUrl(row.url); setVideoKind(row.kind);
    setVideoOrder(String(row.order)); setExpected(row.expectedSeconds == null ? "" : String(row.expectedSeconds)); setVideoActive(row.active); setTab("registry");
  }
  return <section className="video-qa">
    <p className="muted">ใช้ตรวจการเล่นบนเครื่อง Android โดยผู้ใช้ยืนยันเป้าหมายและจุดจบเอง ยังไม่มีตัวตรวจ Facebook, Instagram, TikTok หรือ Shopee อัตโนมัติ ผลนี้ไม่ใช่ยอดรับชมที่แพลตฟอร์มรายงาน</p>
    <details className="panel"><summary>ความสามารถของแต่ละแอปในรุ่นนี้</summary><div className="table-wrap"><table><thead><tr><th>แอป</th><th>เปิดและตรวจจบอัตโนมัติ</th><th>วิธีตรวจที่ใช้ได้</th></tr></thead><tbody>
      {Object.entries(platformNames).map(([key, name]) => <tr key={key}><td>{name}</td><td>ปิด · {snapshot.videoQaCapabilities[key as keyof typeof platformNames]?.reason}</td><td>ผู้ใช้ควบคุมและยืนยันผล; เก็บตัวอย่างว่าภาพเปลี่ยนได้</td></tr>)}
    </tbody></table></div></details>
    <nav className="settings-tabs" aria-label="หมวดตรวจวิดีโอ">
      {([ ["registry", "ทะเบียนคอนเทนต์"], ["plans", "แผนตรวจ"], ["results", "ผลรายรอบ"] ] as const).map(([key, name]) =>
        <button key={key} className={tab === key ? "button primary" : "button"} onClick={() => setTab(key)}>{name}</button>)}
    </nav>
    {localError && <p role="alert">{localError}</p>}
    {tab === "registry" && <>
      <section className="panel"><h2>แหล่งคอนเทนต์</h2>
        <p className="muted">ใส่ลิงก์ HTTPS ของแหล่งที่ได้รับอนุญาต ห้ามใส่รหัสผ่านหรือ token ในลิงก์</p>
        <div className="video-qa-fields">
          <label>แพลตฟอร์ม<select value={platform} onChange={(e) => setPlatform(e.target.value as keyof typeof platformNames)} disabled={!canEdit}>
            {Object.entries(platformNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
          <label>ชื่อภายใน<input value={sourceLabel} onChange={(e) => setSourceLabel(e.target.value)} disabled={!canEdit} placeholder="เช่น FB-PAGE-A" /></label>
          <label>ลิงก์เพจ/บัญชี/ร้าน<input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} disabled={!canEdit} placeholder="HTTPS URL ที่ไม่มี query" /></label>
          <label><input type="checkbox" checked={sourceActive} onChange={(e) => setSourceActive(e.target.checked)} disabled={!canEdit} /> เปิดใช้งาน</label>
        </div>
        <button className="button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaSaveSource({ id: sourceId || undefined,
          platform, kind: sourceKind[platform], label: sourceLabel, url: sourceUrl, active: sourceActive }), "บันทึกแหล่งคอนเทนต์แล้ว")}>บันทึกแหล่งคอนเทนต์</button>{" "}
        <button className="button" onClick={() => { setSourceId(""); setSourceLabel(""); setSourceUrl(""); setSourceActive(true); }}>เพิ่มรายการใหม่</button>
      </section>
      <section className="panel"><h2>วิดีโอ</h2><div className="video-qa-fields">
        <label>สังกัดแหล่ง<select value={videoSourceId} onChange={(e) => setVideoSourceId(e.target.value)} disabled={!canEdit}>
          <option value="">เลือกแหล่ง</option>{sources.map((row) => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
        <label>ชื่อภายใน<input value={videoLabel} onChange={(e) => setVideoLabel(e.target.value)} disabled={!canEdit} placeholder="เช่น VID-001" /></label>
        <label>ลิงก์วิดีโอ<input value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} disabled={!canEdit} /></label>
        <label>ประเภท<select value={videoKind} onChange={(e) => setVideoKind(e.target.value as typeof videoKind)} disabled={!canEdit}>
          <option value="video">วิดีโอ</option><option value="reel">Reel</option><option value="live">Live</option></select></label>
        <label>ลำดับ<input type="number" min="1" value={videoOrder} onChange={(e) => setVideoOrder(e.target.value)} disabled={!canEdit} /></label>
        <label>ระยะเวลาโดยประมาณ (วินาที; Live ต้องระบุ)<input type="number" min="1" value={expected} onChange={(e) => setExpected(e.target.value)} disabled={!canEdit} /></label>
        <label><input type="checkbox" checked={videoActive} onChange={(e) => setVideoActive(e.target.checked)} disabled={!canEdit} /> เปิดใช้งาน</label>
      </div>
        <button className="button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaSaveVideo({ id: videoId || undefined,
          sourceId: videoSourceId, label: videoLabel, url: videoUrl, kind: videoKind, order: Number(videoOrder),
          expectedSeconds: expected ? Number(expected) : null, active: videoActive }), "บันทึกวิดีโอแล้ว")}>บันทึกวิดีโอ</button>{" "}
        <button className="button" onClick={() => { setVideoId(""); setVideoLabel(""); setVideoUrl(""); setVideoOrder("1"); setExpected(""); setVideoActive(true); }}>เพิ่มวิดีโอใหม่</button>
      </section>
      <section className="panel"><h2>ตัวตนที่ใช้เปิดดูบนเครื่อง</h2>
        <p className="muted">บันทึกเฉพาะชื่อเรียกภายใน ผู้ใช้ต้องเข้าสู่ระบบในแอปบนเครื่องเอง และตรวจตัวตนก่อนเริ่มรายการ ห้ามกรอกรหัสผ่านหรือ token</p>
        <div className="video-qa-fields"><label>เครื่อง<select value={viewerDeviceId} onChange={(e) => setViewerDeviceId(e.target.value)} disabled={!canEdit}>
          <option value="">เลือกเครื่อง</option>{snapshot.devices.filter((row) => !row.platform?.startsWith("iOS")).map((row) =>
            <option key={row.id} value={row.id}>{row.name || row.deviceName || row.model || row.serial}</option>)}</select></label>
          <label>แพลตฟอร์ม<select value={viewerPlatform} onChange={(e) => setViewerPlatform(e.target.value as keyof typeof platformNames)} disabled={!canEdit}>
            {Object.entries(platformNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
          <label>ชื่อผู้ดูภายใน<input value={viewerLabel} onChange={(e) => setViewerLabel(e.target.value)} disabled={!canEdit} placeholder="เช่น VIEWER-A" /></label>
          <label><input type="checkbox" checked={viewerActive} onChange={(e) => setViewerActive(e.target.checked)} disabled={!canEdit} /> เปิดใช้งาน</label></div>
        <button className="button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaSaveViewer({ deviceId: viewerDeviceId,
          platform: viewerPlatform, label: viewerLabel, active: viewerActive }), "บันทึกตัวตนบนเครื่องแล้ว")}>บันทึกตัวตน</button>
        <div className="video-qa-list">{(snapshot.videoQaViewers || []).map((row) => <div key={row.id}>
          {snapshot.devices.find((d) => d.id === row.deviceId)?.name || row.deviceId} · {platformNames[row.platform]} · {row.label} · {row.active ? "เปิด" : "ปิด"}{" "}
          <button className="link-button" onClick={() => { setViewerDeviceId(row.deviceId); setViewerPlatform(row.platform); setViewerLabel(row.label); setViewerActive(row.active); }}>แก้ไข</button>
        </div>)}</div>
      </section>
      <section className="panel"><h2>นำเข้า CSV/TSV</h2>
        <p className="muted">หัวตาราง: platform,sourceLabel,sourceKind,sourceUrl,videoLabel,videoKind,videoUrl,order,expectedSeconds · จำกัด 256 KiB / 2,000 แถว</p>
        <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" disabled={!canEdit} onChange={async (e) => {
          const file = e.target.files?.[0]; if (!file) return;
          if (file.size > 256 * 1024) { setLocalError("ไฟล์เกิน 256 KiB"); return; }
          setImportText(await file.text()); setImportPreview(null); setLocalError("");
        }} />
        <button className="button" disabled={!canEdit || !importText} onClick={previewImport}>ทดลองดูรายการ</button>{" "}
        <button className="button" disabled={!canEdit || !importPreview?.valid} onClick={() => perform(() => window.boxFleet.videoQaImport(importText), "นำเข้าทะเบียนแล้ว").then((ok) => { if (ok) setImportPreview(null); })}>ยืนยันนำเข้า</button>
        {importPreview && <><p>เพิ่มแหล่ง {importPreview.addedSources} รายการ · เพิ่มวิดีโอ {importPreview.addedVideos} รายการ · {importPreview.valid ? "พร้อมนำเข้า" : "มีแถวผิดพลาด ยังนำเข้าไม่ได้"}</p>
          <div className="table-wrap"><table><thead><tr><th>แถว</th><th>แหล่ง</th><th>วิดีโอ/เหตุผล</th></tr></thead><tbody>
            {importPreview.rows.slice(0, 100).map((row) => <tr key={row.line}><td>{row.line}</td><td>{row.source || "—"}</td><td>{row.video || row.reason}</td></tr>)}
          </tbody></table></div>{importPreview.rows.length > 100 && <p>แสดง 100 แถวแรกจาก {importPreview.rows.length} แถว</p>}</>}
      </section>
      <section className="panel"><h2>ค้นทะเบียน</h2><input aria-label="ค้นแหล่งและวิดีโอ" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นชื่อภายในหรือแพลตฟอร์ม" />{" "}
        <select aria-label="กรองแพลตฟอร์ม" value={platformFilter} onChange={(e) => setPlatformFilter(e.target.value)}><option value="all">ทุกแพลตฟอร์ม</option>
          {Object.entries(platformNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
        <h3>แหล่ง ({visibleSources.length})</h3><div className="video-qa-list">{visibleSources.slice(0, 100).map((row) =>
          <div key={row.id}>{row.label} · {platformNames[row.platform]} · {row.active ? "เปิด" : "ปิด"} <button className="link-button" onClick={() => editSource(row)}>แก้ไข</button></div>)}</div>
        <h3>วิดีโอ ({visibleVideos.length})</h3><div className="video-qa-list">{visibleVideos.slice(0, 100).map((row) =>
          <div key={row.id}>{sourceById.get(row.sourceId)?.label} / {row.label} · {row.kind} · {row.active ? "เปิด" : "ปิด"} <button className="link-button" onClick={() => editVideo(row)}>แก้ไข</button></div>)}</div>
        {(visibleSources.length > 100 || visibleVideos.length > 100) && <p className="muted">แสดงสูงสุด 100 รายการต่อหมวด ใช้ช่องค้นหาเพื่อหารายการอื่น</p>}
      </section>
    </>}
    {tab === "plans" && <>
      <section className="panel"><h2>สร้างแผนตรวจ</h2><p className="muted">งานนี้เป็นการตรวจโดยผู้ใช้ ยังไม่เปิดการนำทางและตรวจจุดจบอัตโนมัติบนแอปทั้งสี่</p>
        <div className="video-qa-fields"><label>ชื่อแผน<input value={planName} onChange={(e) => setPlanName(e.target.value)} disabled={!canPlan} /></label>
          <label>วิธีจัดเครื่อง<select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} disabled={!canPlan}>
            <option value="distribute">แบ่งวิดีโอให้เครื่อง</option><option value="compare">ทุกเครื่องตรวจวิดีโอเดียวกัน</option></select></label>
          <label>จำนวนรอบสูงสุด<input type="number" min="1" max="20" value={rounds} onChange={(e) => setRounds(e.target.value)} disabled={!canPlan} /></label>
          <label>เวลาเริ่ม (เว้นว่างเพื่อเริ่มทันที)<input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} disabled={!canPlan} /></label>
          <label>ระยะห่างแต่ละรอบ (นาที)<input type="number" min="0" max="10080" value={roundInterval} onChange={(e) => setRoundInterval(e.target.value)} disabled={!canPlan} /></label>
          <label>เวลาสิ้นสุด<input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} disabled={!canPlan} /></label></div>
        <label><input type="checkbox" checked={autoQueue} onChange={(e) => setAutoQueue(e.target.checked)} disabled={!canPlan} /> สร้างคิวตรวจอัตโนมัติเมื่อถึงเวลา (ไม่เปิดแอปหรือวิดีโอ)</label>
        <h3>เลือกวิดีโอ ({videoIds.length})</h3><div className="video-qa-checks">{videos.filter((row) => row.active && sourceById.get(row.sourceId)?.active).slice(0, 200).map((row) =>
          <label key={row.id}><input type="checkbox" checked={videoIds.includes(row.id)} onChange={() => toggle(row.id, videoIds, setVideoIds)} disabled={!canPlan} /> {sourceById.get(row.sourceId)?.label} / {row.label}</label>)}</div>
        {videos.length > 200 && <p className="muted">แสดง 200 วิดีโอแรก; นำเข้าทะเบียนได้ แต่หน้าจอเลือกแผนยังจำกัด 200 รายการ</p>}
        <h3>เลือกเครื่อง ({deviceIds.length})</h3>
        <label>เลือกจากกลุ่ม <select aria-label="เลือกเครื่องจากกลุ่ม" disabled={!canPlan} value="" onChange={(e) => {
          const selected = snapshot.devices.filter((row) => row.groupId === e.target.value && !row.platform?.startsWith("iOS")).map((row) => row.id);
          setDeviceIds([...new Set([...deviceIds, ...selected])]);
        }}><option value="">เลือกกลุ่ม</option>{snapshot.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
        <div className="video-qa-checks">{snapshot.devices.filter((row) => !row.platform?.startsWith("iOS")).map((row) =>
          <label key={row.id}><input type="checkbox" checked={deviceIds.includes(row.id)} onChange={() => toggle(row.id, deviceIds, setDeviceIds)} disabled={!canPlan} /> {row.name || row.deviceName || row.model || row.serial} · {row.state}</label>)}</div>
        <button className="button" disabled={!canPlan || !endsAt || !Number.isFinite(Date.parse(endsAt)) || (!!startsAt && !Number.isFinite(Date.parse(startsAt)))} onClick={() => perform(() => window.boxFleet.videoQaSavePlan({ id: editPlanId || undefined, name: planName, mode,
          videoIds, deviceIds, maxRounds: Number(rounds), startsAt: startsAt ? new Date(startsAt).toISOString() : undefined,
          roundIntervalMinutes: Number(roundInterval), endsAt: new Date(endsAt).toISOString(), autoQueue }), "บันทึกแผนตรวจแล้ว")
          .then((ok) => { if (ok) { setPreview(null); setPreviewedId(""); } })}>บันทึกแผน</button>
        {" "}<button className="button" onClick={() => { setEditPlanId(""); setPlanName(""); setVideoIds([]); setDeviceIds([]); setRounds("1"); setStartsAt(""); setRoundInterval("0"); setEndsAt(""); setAutoQueue(false); }}>สร้างแผนใหม่</button>
      </section>
      <section className="panel"><h2>ทดลองดูและเริ่มแผน</h2>
        <select aria-label="เลือกแผนตรวจ" value={planId} onChange={(e) => { setPlanId(e.target.value); setPreview(null); setPreviewedId(""); }}>
          <option value="">เลือกแผน</option>{plans.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select>{" "}
        <button className="button" disabled={!canPlan || !planId} onClick={() => { const row = plans.find((entry) => entry.id === planId); if (!row) return;
          setEditPlanId(row.id); setPlanName(row.name); setMode(row.mode); setVideoIds(row.videoIds); setDeviceIds(row.deviceIds);
          setRounds(String(row.maxRounds)); setStartsAt(localDateTime(row.startsAt));
          setRoundInterval(String(row.roundIntervalMinutes)); setEndsAt(localDateTime(row.endsAt)); setAutoQueue(!!row.autoQueue); }}>แก้ไขแผนที่เลือก</button>{" "}
        <button className="button" disabled={!planId} onClick={() => previewPlan(planId)}>ทดลองดูงานรายเครื่อง</button>{" "}
        <button className="button" disabled={!canEdit || previewedId !== planId || !preview?.some((row) => row.ready) || runs.some((row) => row.planId === planId && row.state === "running")} onClick={() =>
          perform(() => window.boxFleet.videoQaStart(planId), "เริ่มรอบตรวจแล้ว").then((ok) => { if (ok) setTab("results"); })}>เริ่มแผน</button>
        {plans.find((row) => row.id === planId)?.autoQueue && <p className="muted">แผนนี้จะสร้างคิวรายการตรวจเมื่อถึงเวลา ผู้ใช้ยังต้องเปิดวิดีโอและยืนยันผลเอง</p>}
        {plans.find((row) => row.id === planId)?.autoQueuedAt && <p className="muted">สร้างคิวแล้วเมื่อ {new Date(plans.find((row) => row.id === planId)!.autoQueuedAt!).toLocaleString("th-TH")} · ไม่สร้างคิวซ้ำอัตโนมัติ</p>}
        {plans.find((row) => row.id === planId)?.autoQueueStoppedReason && <p className="muted">ไม่ได้สร้างคิว: {plans.find((row) => row.id === planId)?.autoQueueStoppedReason === "timeout" ? "พ้นเวลาสิ้นสุด" : "สิทธิ์ผู้สร้างแผนไม่พร้อม"}</p>}
        {preview && <><p>รวม {preview.length} รายการ · พร้อม {preview.filter((row) => row.ready).length} · ยังทำไม่ได้ {preview.filter((row) => !row.ready).length}</p>
          <div className="table-wrap"><table><thead><tr><th>รอบ</th><th>ถึงกำหนด</th><th>แหล่ง / วิดีโอ</th><th>เครื่อง</th><th>สถานะ</th></tr></thead><tbody>
            {preview.slice(0, 100).map((row) => <tr key={row.id}><td>{row.round}</td><td>{new Date(row.dueAt).toLocaleString("th-TH")}</td><td>{row.sourceLabel} / {row.videoLabel}</td>
              <td>{snapshot.devices.find((d) => d.id === row.deviceId)?.name || row.deviceId}</td><td>{row.ready ? "พร้อมตรวจด้วยผู้ใช้" : row.reason}</td></tr>)}</tbody></table></div>
          {preview.length > 100 && <p className="muted">แสดง 100 รายการแรกจาก {preview.length} รายการ</p>}</>}
      </section>
    </>}
    {tab === "results" && <section className="panel"><h2>ผลรายรอบ</h2>
      <p className="muted">เก็บผลในแอปสูงสุด 10 รอบล่าสุด หากเกินจะตัดรอบเก่าที่จบแล้ว: ตัดไป {snapshot.videoQaRunsPruned || 0} รอบ ส่งออกรายงานที่ต้องเก็บก่อนเริ่มรอบใหม่</p>
      <select aria-label="เลือกรอบตรวจ" value={run?.id || ""} onChange={(e) => { setRunId(e.target.value); setResultPage(0); }}>
        {runs.map((row) => <option key={row.id} value={row.id}>{plans.find((p) => p.id === row.planId)?.name || "แผนตรวจ"} · {new Date(row.startedAt).toLocaleString("th-TH")}</option>)}</select>
      {run ? <><p>สถานะ {stateNames[run.state] || run.state}{run.paused ? " · พักอยู่" : ""} · ทั้งหมด {run.items.length} · จบตามผู้ใช้ยืนยัน {run.items.filter((i) => i.state === "completed").length} · ผิดพลาด {run.items.filter((i) => i.state === "failed").length} · ไม่ทราบผล {run.items.filter((i) => i.state === "unknown").length}</p>
        {canPlan && <p className="muted">รหัสรอบสำหรับไล่ log: <code>{run.id}</code> · รายการที่เริ่มแล้วมี correlationId ในผลรายเครื่อง</p>}
        <button className="button" disabled={!canEdit || run.state !== "running" || !!run.paused} onClick={() => perform(() => window.boxFleet.videoQaControl({ runId: run.id, action: "pause" }), "พักแผนแล้ว")}>พัก</button>{" "}
        <button className="button" disabled={!canEdit || run.state !== "running" || !run.paused} onClick={() => perform(() => window.boxFleet.videoQaControl({ runId: run.id, action: "resume" }), "ทำต่อแล้ว")}>ทำต่อ</button>{" "}
        <button className="button" disabled={!canEdit || run.state !== "running"} onClick={() => perform(() => window.boxFleet.videoQaControl({ runId: run.id, action: "cancel" }), "ยกเลิกแผนแล้ว")}>ยกเลิก</button>
        {" "}<button className="button" disabled={!canPlan} onClick={() => perform(() => window.boxFleet.videoQaExport(run.id), "ส่งออกรายงานแล้ว")}>ส่งออกรายงาน JSON</button>
        <label>เหตุผลเมื่อผิดพลาด/ไม่ทราบผล<select value={failureReason} onChange={(e) => setFailureReason(e.target.value as keyof typeof reasons)}>
          {Object.entries(reasons).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
        <label>กรองผล<select value={resultFilter} onChange={(e) => { setResultFilter(e.target.value); setResultPage(0); }}>
          <option value="all">ทั้งหมด</option><option value="review">ต้องตรวจด้วยคน (ผิดพลาด/ไม่ทราบผล)</option>{Object.entries(stateNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
        <div className="video-qa-fields"><label>แหล่ง<select value={sourceFilter} onChange={(e) => { setSourceFilter(e.target.value); setResultPage(0); }}>
          <option value="all">ทุกแหล่ง</option>{[...new Set(run.items.map((item) => item.sourceId).filter((id): id is string => !!id))].map((id) =>
            <option key={id} value={id}>{run.items.find((item) => item.sourceId === id)?.sourceLabel || id}</option>)}</select></label>
          <label>วิดีโอ<select value={videoFilter} onChange={(e) => { setVideoFilter(e.target.value); setResultPage(0); }}>
            <option value="all">ทุกวิดีโอ</option>{[...new Set(run.items.map((item) => item.videoId))].filter((id) =>
              sourceFilter === "all" || run.items.some((item) => item.videoId === id && item.sourceId === sourceFilter)).map((id) =>
              <option key={id} value={id}>{run.items.find((item) => item.videoId === id)?.videoLabel || id}</option>)}</select></label>
          <label>เครื่อง<select value={deviceFilter} onChange={(e) => { setDeviceFilter(e.target.value); setResultPage(0); }}>
            <option value="all">ทุกเครื่อง</option>{[...new Set(run.items.map((item) => item.deviceId))].map((id) =>
              <option key={id} value={id}>{snapshot.devices.find((device) => device.id === id)?.name || id}</option>)}</select></label></div>
        <div className="table-wrap"><table><thead><tr><th>รอบ</th><th>แหล่ง / วิดีโอ</th><th>เครื่อง</th><th>ผลและหลักฐาน</th><th>การตรวจด้วยผู้ใช้</th></tr></thead><tbody>
          {shownItems.map((item) => { const video = videoById.get(item.videoId), source = sourceById.get(video?.sourceId || "");
            return <tr key={item.id}><td>{item.round}</td><td>{item.sourceLabel || source?.label || "—"} / {item.videoLabel || video?.label || "—"}</td>
              <td>{snapshot.devices.find((d) => d.id === item.deviceId)?.name || item.deviceId}</td>
              <td>{stateNames[item.state] || item.state}{item.reasonCode ? ` · ${reasons[item.reasonCode as keyof typeof reasons] || item.reasonCode}` : ""}
                {item.evidence === "operator_confirmed" ? " · ผู้ใช้ยืนยัน" : ""}
                {item.frameSamples ? ` · ภาพ ${item.frameSamples} ครั้ง เปลี่ยน ${item.frameChanges || 0} ครั้ง (ไม่ยืนยันว่าเล่นจบ)` : ""}
                {canPlan && item.correlationId && <><br /><small>correlationId: <code>{item.correlationId}</code></small></>}</td>
              <td><button className="link-button" onClick={() => focusDevice(item.deviceId)}>เปิดรายละเอียดเครื่อง</button>{" "}
                {item.state === "queued" && <button className="link-button" disabled={!canEdit || !!run.paused || run.state !== "running"} onClick={() => perform(() => window.boxFleet.videoQaBegin({ runId: run.id, itemId: item.id }), "เริ่มตรวจรายการแล้ว")}>เริ่มตรวจ</button>}
                {item.state === "opening" && <button className="link-button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaRecord({ runId: run.id, itemId: item.id, state: "target_verified" }), "ยืนยันเป้าหมายแล้ว")}>เห็นวิดีโอเป้าหมาย</button>}
                {item.state === "target_verified" && <button className="link-button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaRecord({ runId: run.id, itemId: item.id, state: "playing" }), "เริ่มตรวจการเล่นแล้ว")}>เห็นวิดีโอกำลังเล่น</button>}
                {item.state === "playing" && <button className="link-button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaRecord({ runId: run.id, itemId: item.id, state: video?.kind === "live" ? "monitored" : "completed" }), video?.kind === "live" ? "ยืนยันการเฝ้าดู Live แล้ว" : "บันทึกว่าผู้ใช้เห็นวิดีโอจบแล้ว")}>{video?.kind === "live" ? "ฉันเฝ้าดู Live ครบเวลา" : "ฉันเห็นวิดีโอจบ"}</button>}
                {["target_verified", "playing"].includes(item.state) && <button className="link-button" disabled={!canEdit || snapshot.devices.find((d) => d.id === item.deviceId)?.source === "DeviceFarmer STF"} title="ภาพเปลี่ยนไม่ได้ยืนยันว่าวิดีโอเล่นหรือจบ" onClick={() => perform(() => window.boxFleet.videoQaObserve({ runId: run.id, itemId: item.id }), "เก็บตัวอย่างภาพแล้ว")}>ตรวจภาพอีกครั้ง</button>}
                {["opening", "target_verified", "playing"].includes(item.state) && <><button className="link-button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaRecord({ runId: run.id, itemId: item.id, state: "unknown", reasonCode: failureReason }), "บันทึกไม่ทราบผลแล้ว")}>ไม่ทราบผล</button>{" "}
                  <button className="link-button" disabled={!canEdit} onClick={() => perform(() => window.boxFleet.videoQaRecord({ runId: run.id, itemId: item.id, state: "failed", reasonCode: failureReason }), "บันทึกข้อผิดพลาดแล้ว")}>ผิดพลาด</button></>}
              </td></tr>; })}</tbody></table></div>
        <div><button className="button" disabled={resultPage === 0} onClick={() => setResultPage(resultPage - 1)}>ก่อนหน้า</button>{" "}
          หน้า {resultPage + 1} จาก {Math.max(1, Math.ceil(filteredItems.length / 50))} {" "}
          <button className="button" disabled={(resultPage + 1) * 50 >= filteredItems.length} onClick={() => setResultPage(resultPage + 1)}>ถัดไป</button></div>
      </> : <p className="muted">ยังไม่มีรอบตรวจ</p>}
    </section>}
  </section>;
}
