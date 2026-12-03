const api = window.boxFleetDetached;
const screen = document.getElementById("screen");
const message = document.getElementById("message");
const status = document.getElementById("state");
let handle = "", sequence = 0, closed = false, pointer = null;
function report(value) { message.textContent = String(value || ""); }
async function send(action) {
  try { await api.action(action); report("ส่งคำสั่งแล้ว ตรวจผลบนจอ"); }
  catch (error) { report(error); }
}
function coordinate(event) {
  const rect = screen.getBoundingClientRect();
  const width = screen.naturalWidth || 360, height = screen.naturalHeight || 800;
  const ratio = Math.min(rect.width / width, rect.height / height);
  const left = rect.left + (rect.width - width * ratio) / 2;
  const top = rect.top + (rect.height - height * ratio) / 2;
  return { x: Math.max(0, Math.min(width - 1, Math.round((event.clientX - left) / ratio))),
    y: Math.max(0, Math.min(height - 1, Math.round((event.clientY - top) / ratio))) };
}
screen.addEventListener("pointerdown", (event) => { pointer = { ...coordinate(event), at: Date.now() }; screen.setPointerCapture(event.pointerId); });
screen.addEventListener("pointerup", (event) => {
  if (!pointer) return;
  const start = pointer; pointer = null;
  const end = coordinate(event), duration = Date.now() - start.at;
  if (Math.hypot(end.x - start.x, end.y - start.y) < 12)
    send({ type: "tap", x: start.x, y: start.y });
  else send({ type: "swipe", x: start.x, y: start.y, x2: end.x, y2: end.y,
    duration: Math.max(100, Math.min(5000, duration)) });
});
for (const button of document.querySelectorAll("[data-action]"))
  button.addEventListener("click", () => send({ type: button.dataset.action }));
document.getElementById("text-form").addEventListener("submit", (event) => {
  event.preventDefault(); const field = document.getElementById("text");
  if (field.value) send({ type: "text", text: field.value });
});
async function poll() {
  if (closed) return;
  try {
    const frame = await api.media({ op: "read", handle, after: sequence });
    if (frame.image && frame.sequence > sequence) {
      sequence = frame.sequence; screen.src = frame.image;
      status.textContent = new Date(frame.time).toLocaleTimeString("th-TH");
    }
    if (frame.error) report(frame.error);
  } catch (error) { report(error); return; }
  setTimeout(poll, 100);
}
async function start() {
  try {
    const device = await api.snapshot();
    document.getElementById("name").textContent = `${device.name} · ${device.id}`;
    for (const button of document.querySelectorAll("[data-action]"))
      button.disabled = !device.capabilities.includes(button.dataset.action);
    handle = (await api.media({ op: "open", profile: { fps: 20, width: 540, mbps: 2 } })).handle;
    poll();
  } catch (error) { report(error); }
}
window.addEventListener("beforeunload", () => { closed = true; if (handle) api.media({ op: "stop", handle }).catch(() => {}); });
start();
