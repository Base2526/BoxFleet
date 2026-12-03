import { useState } from "react";
import type { Snapshot } from "./types";
import { hostStatus, localAdbIssue } from "./host-status";
import { Wireless } from "./Wireless";
import { usbThroughputStatus } from "./usb-throughput";

type Props = {
  snapshot: Snapshot | null;
  perform: (task: () => Promise<unknown>, success: string) => Promise<boolean>;
};

export function HostsPage({ snapshot, perform }: Props) {
  const [kind, setKind] = useState<"agent" | "stf">("agent");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [stfTest, setStfTest] = useState("");
  const [reauthTokens, setReauthTokens] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const adbIssue = localAdbIssue(snapshot);
  const hosts = snapshot?.hosts || [];
  const ready = hosts.filter((host) => hostStatus(host, adbIssue).ready).length;
  const formReady = !!name.trim() && !!url.trim() && !!token.trim();

  async function addHost() {
    if (!formReady || busy) return;
    setBusy(true);
    try {
      const added = await perform(
        () => window.boxFleet.addHost({ name, kind, url, token }),
        "ตรวจการเชื่อมต่อและเพิ่มโฮสต์แล้ว",
      );
      if (added) setToken("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hosts-page">
      <div className="page-intro">
        <p>เพิ่มคอมพิวเตอร์ที่ต่อโทรศัพท์ และดูสถานะในที่เดียว</p>
        <span className="status-pill">พร้อมใช้งาน {ready} จาก {hosts.length} โฮสต์</span>
      </div>
      {adbIssue && (
        <div className="host-adb-warning" role="alert">
          <div>
            <strong>ไม่พบ ADB ในเครื่องนี้</strong>
            <p>จึงยังตรวจและควบคุม Android ที่ต่อกับคอมพิวเตอร์นี้ไม่ได้ ติดตั้ง Android SDK Platform Tools หรือกำหนด ADB_PATH แล้วเปิด BoxFleet ใหม่ โฮสต์อื่นยังเชื่อมต่อได้</p>
          </div>
          <button className="button" onClick={() => perform(() => window.boxFleet.refresh(), "ตรวจสถานะโฮสต์แล้ว")}>ตรวจอีกครั้ง</button>
        </div>
      )}
      <div className="hosts-layout">
        <section className="panel host-add-panel">
          <div className="section-head"><div><h2>เพิ่มโฮสต์ใหม่</h2><p>กรอกข้อมูลที่ใช้เชื่อมต่อเท่านั้น</p></div></div>
          <div className="host-kind-choices" role="group" aria-label="ระบบโฮสต์">
            {(["agent", "stf"] as const).map((value) => (
              <button key={value} type="button" className={kind === value ? "host-kind selected" : "host-kind"} aria-pressed={kind === value} onClick={() => { setKind(value); setStfTest(""); setToken(""); }}>
                <strong>{value === "agent" ? "BoxFleet Agent" : "DeviceFarmer STF"}</strong>
                <small>{value === "agent" ? "คอมพิวเตอร์อีกเครื่อง" : "ระบบ STF ที่มีอยู่"}</small>
              </button>
            ))}
          </div>
          <p className="host-form-help">{kind === "stf" ? "ใช้ URL หลักและ access token จาก STF Settings → Keys หลังเพิ่มให้เข้าสู่ระบบควบคุมด้วยบัญชีเดียวกัน" : "ใช้ HTTPS URL และ token ของ BoxFleet Agent"} ข้อมูลรับรองอยู่ในหน่วยความจำระหว่างเปิดแอป</p>
          <div className="host-form-grid">
            <label>ชื่อโฮสต์<input value={name} onChange={(event) => setName(event.target.value)} placeholder="เช่น Rack A" /></label>
            <label>HTTPS URL<input value={url} onChange={(event) => setUrl(event.target.value)} placeholder={kind === "stf" ? "https://stf.example.com" : "https://192.168.1.20:4777"} /></label>
            <label className="host-token-field">Token สำหรับเชื่อมต่อ<input value={token} onChange={(event) => setToken(event.target.value)} type="password" placeholder={kind === "stf" ? "STF access token" : "Agent token"} /></label>
          </div>
          <div className="host-form-actions">
            <button className="button primary" disabled={!formReady || busy} onClick={addHost}>ตรวจและเพิ่มโฮสต์</button>
            {kind === "stf" && <button className="button" disabled={!formReady || busy} onClick={async () => {
              setBusy(true);
              try {
                const result = await window.boxFleet.testStf({ name, url, token });
                setStfTest(`ติดต่อ STF ได้ พบ Android ${result.count} เครื่อง`);
              } catch (error) { setStfTest(error instanceof Error ? error.message : String(error)); }
              finally { setBusy(false); }
            }}>ทดสอบ STF อย่างเดียว</button>}
            {stfTest && <p role="status">{stfTest}</p>}
          </div>
          <p className="help-text">เมื่อเปิดแอปใหม่ ให้ใส่ token อีกครั้งสำหรับโฮสต์เดิม ข้อมูลเครื่องจะไม่ถูกลบ</p>
        </section>
        <section className="panel host-status-panel">
          <div className="section-head"><div><h2>สถานะโฮสต์</h2><p>ตรวจความพร้อมก่อนเริ่มงาน</p></div></div>
          <div className="host-status-list">
            {hosts.map((host) => {
              const status = hostStatus(host, adbIssue);
              return <div className="host-status-item" key={host.id}>
                <span className={status.ready ? "host-dot ready" : "host-dot"} aria-hidden="true" />
                <div className="host-status-body">
                  <strong>{host.id === "local" ? "คอมพิวเตอร์นี้" : host.name}</strong>
                  <span>{status.label} · {status.detail}</span>
                  {host.logStatus && (!host.logStatus.writable || host.logStatus.queueDropped > 0 || host.logStatus.previousRunIncompleteObserved) &&
                    <span>Log: {host.logStatus.writable ? "เขียนได้ตามการตรวจล่าสุด" : `พบการเขียนไม่สำเร็จ ${host.logStatus.writeFailures} ครั้ง`}
                      {host.logStatus.queueDropped > 0 && ` · คิวเต็ม ${host.logStatus.queueDropped} เหตุการณ์`}
                      {host.logStatus.previousRunIncompleteObserved && " · รอบก่อนยังไม่บันทึกการปิดสมบูรณ์"}</span>}
                  {host.id !== "local" && <div className="host-inline-actions">
                    {host.kind === "stf" && <button className="link-button" onClick={() => perform(() => window.boxFleet.loginStf(host.id), "พร้อมควบคุมผ่าน STF แล้ว")}>เข้าสู่ระบบควบคุม STF</button>}
                    <details><summary>ใส่ token ใหม่</summary><label>Token ของ {host.name}<input type="password" value={reauthTokens[host.id] || ""} onChange={(event) => setReauthTokens((old) => ({ ...old, [host.id]: event.target.value }))} /></label><button className="button" disabled={!reauthTokens[host.id]?.trim()} onClick={async () => { if (await perform(() => window.boxFleet.reauthHost({ hostId: host.id, token: reauthTokens[host.id] }), "เชื่อมต่อโฮสต์ใหม่แล้ว")) setReauthTokens((old) => ({ ...old, [host.id]: "" })); }}>เชื่อมต่อใหม่</button></details>
                    <button className="link-button" onClick={() => perform(() => window.boxFleet.removeHost(host.id), "ลบโฮสต์แล้ว")}>ลบโฮสต์</button>
                  </div>}
                </div>
              </div>;
            })}
          </div>
          <button className="link-button" onClick={() => perform(() => window.boxFleet.refresh(), "ตรวจสถานะโฮสต์แล้ว")}>ตรวจสถานะอีกครั้ง</button>
        </section>
      </div>
      <details className="host-extra"><summary>เชื่อม Android ผ่าน Wi‑Fi</summary><Wireless hosts={hosts.filter((host) => host.kind !== "stf")} simulator={!!snapshot?.simulator} adbAvailable={!adbIssue} /></details>
      <details className="host-extra"><summary>ข้อมูลระบบสำหรับตรวจปัญหา</summary>
        <div className="host-diagnostics">
          {Object.entries(snapshot?.tools.errors || {}).map(([name, message]) => <p key={name}>{name}: {message}</p>)}
          {hosts.map((host) => {
            const metrics = host.id === "local" ? snapshot?.metrics : host.metrics;
            return <div key={host.id}><strong>{host.name}</strong><p>{host.error || host.state}</p>
              <p>{usbThroughputStatus(metrics)}</p><pre>{JSON.stringify(metrics, null, 2)}</pre></div>;
          })}
          <p>CPU และ GPU เป็นเปอร์เซ็นต์ RAM เป็น MiB; ค่า null หมายถึงอ่านไม่ได้ ไม่ใช้จำนวนอุปกรณ์ USB เป็นอัตรารับส่ง</p>
        </div>
      </details>
    </div>
  );
}
