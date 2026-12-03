import { useState } from "react";
import type { Device, Snapshot } from "./types";
type Props = {
  snapshot: Snapshot;
  selected: string[];
  message: (msg: string) => void;
  send: (
    a: Record<string, unknown>,
    values?: Record<string, string>,
  ) => Promise<void>;
};
export function FleetActions({ snapshot, selected, send, message }: Props) {
  const [appId, setAppId] = useState("");
  const [text, setText] = useState(""),
    [selector, setSelector] = useState(""),
    [by, setBy] = useState("resource-id"),
    [tag, setTag] = useState(""),
    [group, setGroup] = useState(""),
    [old, setOld] = useState(""),
    [next, setNext] = useState("");
  const targets = snapshot.devices.filter((d) => selected.includes(d.id));
  const label = (d: Device) =>
    (d.name || d.deviceName || d.model) + " · " + d.serial;
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      message(String(e));
    }
  };
  return (
    <details className="panel">
      <summary>เครื่องที่เลือกและทะเบียน</summary>
      <ol>
        {targets.map((d) => (
          <li key={d.id}>{label(d)}</li>
        ))}
      </ol>
      {targets.length === 2 &&
        targets.some((d) => d.source === "DeviceFarmer STF") && (
          <div>
            <p>ถ้าทั้งสองรายการเป็นโทรศัพท์เครื่องเดียวกัน ให้เลือกเส้นทางหลักที่จะรับคำสั่ง</p>
            {targets.map((d) => (
              <button
                key={d.id}
                className="button"
                onClick={() =>
                  run(() => window.boxPhone.linkRoutes(selected, d.id))
                }
              >
                {d.source} · {d.providerName || d.serial}
              </button>
            ))}
          </div>
        )}
      <label>
        ข้อความแยกรายเครื่อง ตามลำดับด้านบน
        <textarea value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <button
        className="button"
        disabled={!targets.length || text.split("\n").length !== targets.length}
        onClick={() =>
          send(
            { type: "text" },
            Object.fromEntries(
              targets.map((d, i) => [d.id, text.split("\n")[i]]),
            ),
          )
        }
      >
        ส่งข้อความรายเครื่อง
      </button>
      <label>
        เปิดแอปด้วย package หรือ bundle ID{" "}
        <input value={appId} onChange={(e) => setAppId(e.target.value)} />
      </label>
      <button
        className="button"
        onClick={() => send({ type: "launch", package: appId })}
      >
        เปิดแอปเป็นชุด
      </button>
      <label>
        เลือกองค์ประกอบจาก{" "}
        <select value={by} onChange={(e) => setBy(e.target.value)}>
          {["resource-id", "text", "content-desc"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <label>
        ค่าที่ตรงกัน{" "}
        <input value={selector} onChange={(e) => setSelector(e.target.value)} />
      </label>
      <button
        className="button"
        onClick={() =>
          send({ type: "element", selector: { by, value: selector } })
        }
      >
        แตะองค์ประกอบ
      </button>
      <button
        className="button"
        disabled={!targets.length}
        onClick={() =>
          run(async () => {
            if (
              window.confirm(
                "จับภาพเครื่องต่อไปนี้?\n" + targets.map(label).join("\n"),
              )
            ) {
              const result = await window.boxPhone.captureMany(selected);
              if (result) message(result.join("\n"));
            }
          })
        }
      >
        บันทึกภาพเป็นชุด
      </button>
      <label>
        กลุ่ม{" "}
        <select value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">ไม่เปลี่ยนกลุ่ม</option>
          {snapshot.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        แท็กที่จะเพิ่ม <input value={tag} onChange={(e) => setTag(e.target.value)} />
      </label>
      <button
        className="button"
        onClick={() =>
          run(async () => {
            if (!confirm("แก้ข้อมูล " + targets.map(label).join("\n"))) return;
            for (const d of targets)
              await window.boxPhone.setDevice({
                id: d.id,
                ...(group ? { groupId: group } : {}),
                ...(tag
                  ? { tags: [...new Set([...(d.tags || []), tag])] }
                  : {}),
              });
            message("บันทึกทะเบียนแล้ว");
          })
        }
      >
        แก้ข้อมูลที่เลือก
      </button>
      <div>
        <label>
          ทะเบียนเดิม{" "}
          <select value={old} onChange={(e) => setOld(e.target.value)}>
            <option />
            {snapshot.devices
              .filter((d) => d.state === "disconnected")
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {label(d)} {d.location}
                </option>
              ))}
          </select>
        </label>
        <label>
          เครื่องที่เสียบใหม่{" "}
          <select value={next} onChange={(e) => setNext(e.target.value)}>
            <option />
            {snapshot.devices
              .filter((d) => d.state === "device")
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {label(d)} {d.usbPath}
                </option>
              ))}
          </select>
        </label>
        <button
          className="button"
          disabled={!old || !next}
          onClick={() =>
            run(async () => {
              if (
                confirm(
                  "ยืนยันว่าเป็นโทรศัพท์เครื่องเดิม? ตรวจ serial โฮสต์ และช่องก่อนจับคู่",
                )
              )
                await window.boxPhone.reconcile(old, next);
            })
          }
        >
          จับคู่ทะเบียนเดิม
        </button>
      </div>
    </details>
  );
}
