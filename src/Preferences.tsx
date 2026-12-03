import { useState } from "react";
import type { Settings } from "./types";
export function Preferences({
  settings: s,
  save,
  adbKeyConfigured,
  simulator,
  authorization,
  onKeyChanged,
}: {
  settings: Settings;
  save: (v: Partial<Settings>) => void;
  adbKeyConfigured?: boolean;
  simulator?: boolean;
  authorization?: { ready: number; unauthorized: number };
  onKeyChanged?: () => void;
}) {
  const [name, setName] = useState("");
  return (
    <section className="panel">
      <h2>ผังจอและโปรไฟล์</h2>
      <label>
        โปรไฟล์ที่บันทึกไว้{" "}
        <select
          value=""
          onChange={(e) => {
            const profile = s.profiles?.[e.target.value];
            if (profile) save(profile);
          }}
        >
          <option value="">เลือกโปรไฟล์</option>
          {Object.keys(s.profiles || {}).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        หน่วงระหว่างคำสั่ง (ms){" "}
        <input
          key={"delay" + s.delayMs}
          type="number"
          min={0}
          max={60000}
          defaultValue={s.delayMs || 0}
          onBlur={(e) => save({ delayMs: Number(e.target.value) })}
        />
      </label>
      <label>
        เวลารอผล (ms){" "}
        <input
          key={"timeout" + s.timeoutMs}
          type="number"
          min={1000}
          max={120000}
          defaultValue={s.timeoutMs || 15000}
          onBlur={(e) => save({ timeoutMs: Number(e.target.value) })}
        />
      </label>
      <label>
        ชื่อโปรไฟล์{" "}
        <input
          maxLength={50}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button
        className="button"
        disabled={!name.trim()}
        onClick={() =>
          save({
            profiles: {
              ...s.profiles,
              [name.trim()]: {
                maxConcurrent: s.maxConcurrent,
                hostConcurrent: s.hostConcurrent || 4,
                delayMs: s.delayMs || 0,
                timeoutMs: s.timeoutMs || 15000,
                fps: s.fps || 10,
                width: s.width || 540,
                mbps: s.mbps || 2,
              },
            },
          })
        }
      >
        บันทึกภาพและคำสั่งเป็นโปรไฟล์
      </button>
      <label>
        ธีม{" "}
        <select
          value={s.theme}
          onChange={(e) => save({ theme: e.target.value })}
        >
          <option value="dark">กลางคืน</option>
          <option value="light">กลางวัน</option>
        </select>
      </label>
      <label>
        เรียงเครื่อง{" "}
        <select
          value={s.sort || "discovery"}
          onChange={(e) => save({ sort: e.target.value })}
        >
          <option value="discovery">ลำดับที่พบ</option>
          <option value="manual">ผังที่จัดเอง</option>
          <option value="name">ชื่อ</option>
          <option value="location">ช่องกล่อง</option>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={!!s.statusOnly}
          onChange={(e) => save({ statusOnly: e.target.checked })}
        />{" "}
        แสดงเฉพาะสถานะ
      </label>
      {(
        [
          ["fps", "เฟรม/วินาที", [5, 10, 20], 10],
          ["width", "ความกว้างภาพสด (px)", [360, 540, 720], 540],
          ["mbps", "บิตเรต (Mbps)", [1, 2, 4, 8], 2],
        ] as const
      ).map(([k, label, options, def]) => (
        <label key={k}>
          {label}{" "}
          <select
            value={s[k] || def}
            onChange={(e) => save({ [k]: Number(e.target.value) })}
          >
            {options.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          disabled={!s.downloadDir}
          checked={!!s.captureFailures}
          onChange={(e) => save({ captureFailures: e.target.checked })}
        />{" "}
        เก็บภาพเมื่อขั้นตอนพลาดในโฟลเดอร์บันทึก
      </label>
      <label>
        งานต่อโฮสต์{" "}
        <select
          value={s.hostConcurrent || 4}
          onChange={(e) => save({ hostConcurrent: Number(e.target.value) })}
        >
          {[1, 2, 4, 8, 16].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      {Object.entries(s.keys || { home: "h", back: "b", recent: "r" }).map(
        ([k, key]) => (
          <label key={k}>
            {k} · Alt +{" "}
            <input
              aria-label={"คีย์ลัด " + k}
              size={1}
              maxLength={1}
              value={key}
              onChange={(e) =>
                save({
                  keys: {
                    ...{ home: "h", back: "b", recent: "r" },
                    ...s.keys,
                    [k]: e.target.value.toLowerCase(),
                  },
                })
              }
            />
          </label>
        ),
      )}
      <label>
        ข้อความใช้บ่อย (หนึ่งข้อความต่อบรรทัด)
        <textarea
          defaultValue={s.snippets}
          onBlur={(e) => save({ snippets: e.target.value })}
        />
      </label>
      <button className="button" onClick={() => window.boxPhone.saveFolder()}>
        เลือกโฟลเดอร์บันทึก
      </button>{" "}
      {s.downloadDir}
      <details>
        <summary>บอร์ดไร้จอและ ADB key ที่ได้รับอนุญาต</summary>
        <p>{simulator ? "โหมดจำลอง" : adbKeyConfigured ? "พบการตั้งค่า ADB key บนโฮสต์แล้ว ตรวจสถานะ authorization ของแต่ละเครื่องในทะเบียน" : "ยังไม่พบการตั้งค่า ADB key บนโฮสต์"}</p>
        <p>สถานะเครื่อง: อนุญาตแล้ว {authorization?.ready || 0} · รออนุญาต {authorization?.unauthorized || 0}</p>
        <button className="button" disabled={simulator} onClick={async () => {
          try {
            const result = await window.boxPhone.selectAdbKey();
            if (result) onKeyChanged?.();
          } catch (error) { window.alert(String(error)); }
        }}>เลือก ADB key และรีสตาร์ต server</button>
        <ol>
          <li>นำ public key ไปอนุญาตบนบอร์ดด้วยช่องทางจัดการอุปกรณ์ที่ได้รับสิทธิ์ก่อน</li>
          <li>เก็บ private key นอกรีโปในโปรไฟล์ผู้ใช้ หรือกำหนด ADB_VENDOR_KEYS ก่อนเปิดแอป</li>
          <li>รีสตาร์ต ADB server แล้วรีเฟรชทะเบียน ต้องขึ้น “เชื่อมต่อแล้ว” ก่อนส่งคำสั่ง</li>
        </ol>
        <p>เลือก private key ที่เก็บนอกรีโป แอปตรวจรูปแบบ/สิทธิ์ ไม่บันทึก path หรือเนื้อหาลงข้อมูลสำรองและ diagnostics การพบ key ไม่เท่ากับการอนุญาตบนบอร์ด</p>
      </details>
    </section>
  );
}
