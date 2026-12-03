/* global window, document */
// Login is restricted to the disposable local STF test system.
module.exports = async function labLogin(app, w) {
  const next = app.waitForEvent("window");
  await w.getByRole("button", { name: "เข้าสู่ระบบควบคุม STF" }).click();
  const auth = await next;
  await auth.waitForURL("http://127.0.0.1:17101/auth/mock/**");
  await auth.evaluate(async () => {
    const r = await fetch("/auth/api/v1/mock", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-xsrf-token": decodeURIComponent(
          document.cookie.match(/XSRF-TOKEN=([^;]+)/)?.[1] || "",
        ),
      },
      body: JSON.stringify({ name: "boxqa", email: "boxqa@example.test" }),
    });
    const j = await r.json();
    if (!j.success) throw Error("STF lab login refused");
    window.location.assign(j.redirect);
  });
  await w.getByText("พร้อมควบคุมผ่าน STF แล้ว", { exact: true }).waitFor();
};
