import { useEffect, useState, useRef } from "react";
import type { Settings } from "./types";
export function Live({
  deviceId,
  connectionId,
  boxSession,
  onWheel,
  settings,
  rotation,
  openFocus,
  closeCard,
  details,
  startGesture,
  endGesture,
  count,
}: {
  deviceId: string;
  connectionId?: string;
  boxSession?: string;
  onWheel?: (e: React.WheelEvent<HTMLImageElement>) => void;
  settings: Settings;
  rotation: number;
  count: React.Dispatch<React.SetStateAction<number>>;
  openFocus?: () => void;
  closeCard?: () => void;
  details?: React.ReactNode;
  startGesture?: (e: React.PointerEvent<HTMLImageElement>) => void;
  endGesture?: (e: React.PointerEvent<HTMLImageElement>) => void;
}) {
  const [image, setImage] = useState(""),
    [issue, setIssue] = useState(""),
    [last, setLast] = useState(0);
  const [received, setReceived] = useState(0),
    [sequenceNumber, setSequenceNumber] = useState(0),
    [actualFps, setActualFps] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const arrivals = useRef<number[]>([]);
  const firstArrival = useRef(0),
    openedAt = useRef(0);
  const canvas = useRef<HTMLCanvasElement>(null),
    recorder = useRef<MediaRecorder | null>(null),
    closedView = useRef(false);
  const [recording, setRecording] = useState(false),
    [note, setNote] = useState(""),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    closedView.current = false;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      closedView.current = true;
      clearInterval(timer);
      recorder.current?.stop();
    };
  }, []);
  async function record() {
    if (recorder.current) {
      recorder.current.stop();
      return;
    }
    if (!canvas.current) return;
    let openedId: string | null = null;
    try {
      const id = await window.boxFleet.videoFile({ op: "open", deviceId, connectionId, boxSession });
      if (!id) return;
      openedId = id;
      if (closedView.current) {
        await window.boxFleet.videoFile({ op: "cancel", id });
        openedId = null;
        return;
      }
      const stream = canvas.current.captureStream(settings.fps || 10);
      const rec = new MediaRecorder(stream, {
        mimeType: "video/webm;codecs=vp8",
      });
      recorder.current = rec;
      let writes = Promise.resolve();
      let failed = false;
      rec.ondataavailable = (e) => {
        if (e.data.size)
          writes = writes
            .then(async () => {
              await window.boxFleet.videoFile({
                op: "append",
                id,
                bytes: new Uint8Array(await e.data.arrayBuffer()),
              });
            })
            .catch((err) => {
              failed = true;
              setNote(String(err));
              if (rec.state !== "inactive") rec.stop();
            });
      };
      rec.onerror = () => {
        failed = true;
        if (rec.state !== "inactive") rec.stop();
      };
      rec.onstop = async () => {
        recorder.current = null;
        stream.getTracks().forEach((t) => t.stop());
        await writes;
        try {
          if (failed || closedView.current) {
            await window.boxFleet.videoFile({ op: "cancel", id });
            if (failed) setNote("บันทึกวิดีโอไม่ครบ");
            return;
          }
          await window.boxFleet.videoFile({ op: "finish", id });
          setNote("บันทึกวิดีโอแล้ว");
        } catch (e) {
          setNote(String(e));
        } finally { setRecording(false); }
      };
      rec.start(1000);
      openedId = null;
      setRecording(true);
    } catch (e) {
      if (openedId) await window.boxFleet.videoFile({ op: "cancel", id: openedId }).catch(() => {});
      setNote(String(e));
    }
  }
  const fresh = !!image && now - received <= 4000;
  useEffect(() => {
    if (!fresh) return;
    count((n) => n + 1);
    return () => count((n) => n - 1);
  }, [fresh, count]);
  useEffect(() => {
    setImage("");
    setIssue("");
    setStopped(false);
    setLast(0);
    setActualFps(0);
    arrivals.current = [];
    firstArrival.current = 0;
    openedAt.current = Date.now();

    let closed = false,
      handle = "",
      timer: ReturnType<typeof setTimeout>,
      sequence = 0;
    async function fail(error: unknown) {
      if (closed) return;
      setImage("");
      if (handle) {
        const previous = handle;
        handle = "";
        await window.boxFleet.media({ op: "stop", handle: previous }).catch(() => {});
      }
      if (closed) return;
      const message = error instanceof Error ? error.message : String(error);
      setIssue(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""));
      setStopped(true);
    }
    async function poll() {
      try {
        const frame = await window.boxFleet.media({
          op: "read",
          handle,
          after: sequence,
        });
        if (closed) return;
        setIssue(frame.networkDelayed ? "กำลังรอการเชื่อมต่อ Agent เดิม" : "");
        if (frame.image && frame.sequence > sequence) {
          const at = Date.now();
          arrivals.current = [...arrivals.current.filter((time) => at - time <= 5000), at];
          const sample = arrivals.current;
          setActualFps(sample.length > 1
            ? Math.round((sample.length - 1) * 1000 / (at - sample[0])) : 0);
          firstArrival.current ||= Date.now();
          setReceived(Date.now());
          setImage(frame.image);
          setLast(frame.time);
          sequence = frame.sequence;
          setSequenceNumber(sequence);
        }
        timer = setTimeout(poll, 1000 / (settings.fps || 10));
      } catch (e) {
        await fail(e);
      }
    }
    async function open() {
      try {
        const session = await window.boxFleet.media({
          op: "open",
          deviceId,
          connectionId,
          boxSession,
          profile: {
            fps: settings.fps,
            width: settings.width,
            mbps: settings.mbps,
          },
        });
        handle = session.handle;
        if (closed) {
          await window.boxFleet.media({ op: "stop", handle });
          return;
        }
        await poll();
      } catch (e) {
        await fail(e);
      }
    }
    open();
    return () => {
      closed = true;

      clearTimeout(timer);
      if (handle) window.boxFleet.media({ op: "stop", handle }).catch(() => {});
    };
  }, [
    deviceId,
    connectionId,
    boxSession,
    settings.fps,
    settings.width,
    settings.mbps,
    attempt,
  ]);
  const frameImage = (
    <img
      src={image}
      data-device={deviceId}
      data-connection={connectionId || ""}
      data-session={boxSession || ""}
      data-fresh={fresh}
      data-frame-time={last}
      data-first-ms={firstArrival.current - openedAt.current}
      data-sequence={sequenceNumber}
      onWheel={(e) => {
        if (Date.now() - received <= 4000) onWheel?.(e);
      }}
      draggable={false}
      style={{
        transform: "rotate(" + rotation + "deg)",
        touchAction: "none",
      }}
      onPointerDown={(e) => {
        if (Date.now() - received <= 4000) startGesture?.(e);
      }}
      onPointerUp={(e) => {
        if (Date.now() - received <= 4000) endGesture?.(e);
      }}
      alt="จอสด"
      onLoad={(e) => {
        const c = canvas.current,
          img = e.currentTarget;
        if (c) {
          if (c.width !== img.naturalWidth || c.height !== img.naturalHeight) {
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
          }
          c.getContext("2d")?.drawImage(img, 0, 0);
        }
      }}
    />
  );
  const recordButton = (
    <button className="button" disabled={!recording && !fresh} onClick={record}>
        {recording ? "หยุดบันทึก WebM" : "อัดจอสด WebM"}
      </button>
  );
  const [expanded, setExpanded] = useState(false);
  const retryButton = stopped && <button className="button" onClick={() => setAttempt(n => n + 1)}>เปิดจอสดอีกครั้ง</button>;
  if (openFocus) {
    const state = stopped ? "stopped" : !image ? "waiting" : fresh ? "live" : "stale";
    return <div className="live-view compact-stream" data-frame-state={state}>
      <canvas hidden ref={canvas} />
      <button className="stream-open" aria-label="เปิดเครื่องจากจอสด" onClick={openFocus}>
        {image ? frameImage : <span>{stopped ? "ไม่มีภาพจากเครื่อง" : "กำลังรอภาพ"}</span>}
      </button>
      <div className="live-status">
        <strong role="status">{stopped ? "จอสดหยุดแล้ว" : state === "waiting" ? "รอเฟรมแรก" : fresh ? "● จอสด" : "Ⅱ เฟรมค้าง"}</strong>
        <time>{last ? new Date(last).toLocaleTimeString("th", {hour12:false}) : "—"}</time>
        <span>{last ? (fresh ? actualFps : 0) : "—"} fps</span>
      </div>
      {state === "stale" && <p className="live-hint">พักการแตะจนกว่าจะได้รับเฟรมใหม่</p>}
      {issue && <p role="alert" className="live-hint">{issue}</p>}
      {retryButton}
      <div className="live-tools">
        <button className="button" aria-label="โฟกัสเครื่องนี้" onClick={openFocus}>⛶ โฟกัส</button>
        <button className="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "ย่อรายละเอียด" : "รายละเอียด"}
        </button>
      </div>
      {expanded && <div className="live-options">
        {details}
        <button className="button" onClick={closeCard}>ปิดจอสดในการ์ด</button>
        {!recording && recordButton}
      </div>}
      {recording && recordButton}
      {note && <p role="status">{note}</p>}
    </div>;
  }
  return (
    <div className="live-view">
      <canvas hidden ref={canvas} />
      {image && frameImage}
      {image && !fresh && <strong className="stale-frame" role="status">เฟรมค้าง · หยุดแตะจนกว่าจะมีภาพใหม่</strong>}
      {recordButton}
      {retryButton}
      <span>{note}</span>
      <p role="status">
        {issue ||
          (last
            ? (!fresh ? "ไม่มีเฟรมใหม่เกิน 4 วินาที · " : "") +
              new Date(last).toLocaleTimeString("th") +
              ` · ได้รับ ${fresh ? actualFps : 0} fps / เป้าหมาย ${settings.fps || 10} fps`
            : "กำลังรอเฟรมแรก")}
      </p>
    </div>
  );
}
