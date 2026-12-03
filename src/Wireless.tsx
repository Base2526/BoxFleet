import { useState } from "react";
import type { Host } from "./types";
export function Wireless({ hosts }: { hosts: Host[] }) {
  const [hostId, setHostId] = useState("local");
  const [address, setAddress] = useState(""),
    [port, setPort] = useState(""),
    [code, setCode] = useState(""),
    [result, show] = useState(""),
    [busy, setBusy] = useState(false);
  async function send(mode: "pair" | "connect") {
    setBusy(true);
    try {
      await window.boxPhone.wireless({
        hostId,
        address,
        port: Number(port),
        code,
        mode,
      });
      show(mode === "pair" ? "จับคู่แล้ว ใช้พอร์ตจากหน้าหลักเพื่อเชื่อมต่อ" : "เชื่อมต่อแล้ว");
      await window.boxPhone.refresh();
    } catch (e) {
      show(String(e));
    } finally {
      setCode("");
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Android ผ่าน Wi-Fi</h2>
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
      <p>ใช้ IP และพอร์ตจากโทรศัพท์ สำหรับการจับคู่ให้เปิด “จับคู่ด้วยรหัส”</p>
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
        disabled={busy || code.length !== 6}
        onClick={() => send("pair")}
      >
        จับคู่
      </button>
      <button
        className="button"
        disabled={busy}
        onClick={() => send("connect")}
      >
        เชื่อมต่อ
      </button>
      <output>{result}</output>
    </section>
  );
}
