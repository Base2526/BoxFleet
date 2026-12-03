import { useState } from "react";
import type { Host } from "./types";
export function Wireless({ hosts, simulator, adbAvailable }: { hosts: Host[]; simulator: boolean; adbAvailable: boolean }) {
  const [hostId, setHostId] = useState("local");
  const [address, setAddress] = useState(""),
    [port, setPort] = useState(""),
    [code, setCode] = useState(""),
    [result, show] = useState(""),
    [busy, setBusy] = useState(false);
  const selectedHost = hosts.find((host) => host.id === hostId);
  const unavailable = !selectedHost ? "ไม่พบโฮสต์ที่เลือก" :
    selectedHost.id === "local" && simulator ? "โหมดจำลองไม่รองรับการจับคู่ Wi‑Fi" :
      selectedHost.id === "local" && !adbAvailable ? "ติดตั้ง ADB บนคอมพิวเตอร์นี้ก่อน" :
        selectedHost.state !== "online" ? "โฮสต์ยังไม่เชื่อมต่อ" : "";
  async function send(mode: "pair" | "connect") {
    if (unavailable) { show(unavailable); return; }
    setBusy(true);
    try {
      await window.boxFleet.wireless({
        hostId,
        address,
        port: Number(port),
        code,
        mode,
      });
      show(mode === "pair" ? "จับคู่แล้ว ใช้พอร์ตจากหน้าหลักเพื่อเชื่อมต่อ" : "เชื่อมต่อแล้ว");
      await window.boxFleet.refresh();
    } catch (e) {
      show(String(e));
    } finally {
      setCode("");
      setBusy(false);
    }
  }
  return (
    <div className="wireless-content">
      <h3>Android ผ่าน Wi‑Fi</h3>
      <label>
        โฮสต์{" "}
        <select value={hostId} onChange={(e) => setHostId(e.target.value)}>
          {hosts.map((h) => (
            <option value={h.id} key={h.id}>
              {h.name}
            </option>
          ))}
        </select>
      </label>
      <p>ใช้ IP และพอร์ตจากหน้าจอ Wireless debugging บนโทรศัพท์ สำหรับการจับคู่ให้เปิด “จับคู่ด้วยรหัส”</p>
      {unavailable && <p className="muted" role="status">{unavailable}</p>}
      <label>
        ที่อยู่ IP{" "}
        <input value={address} onChange={(e) => setAddress(e.target.value)} />
      </label>
      <label>
        พอร์ต <input value={port} onChange={(e) => setPort(e.target.value)} />
      </label>
      <label>
        รหัสจับคู่{" "}
        <input
          type="password"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      <button
        className="button"
        disabled={busy || !!unavailable || code.length !== 6}
        onClick={() => send("pair")}
      >
        จับคู่
      </button>
      <button
        className="button"
        disabled={busy || !!unavailable || !address || !port}
        onClick={() => send("connect")}
      >
        เชื่อมต่อ
      </button>
      <output>{result}</output>
    </div>
  );
}
