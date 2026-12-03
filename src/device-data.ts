export function parseDeviceData(text: string): Record<string, Record<string, string>> {
  const source = text.replace(/^\uFEFF/, "");
  const delimiter = source.split(/\r?\n/, 1)[0].includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"') {
      if (quoted && source[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === delimiter && !quoted) {
      row.push(cell); cell = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (quoted) throw Error("CSV มีเครื่องหมายคำพูดไม่ครบ");
  row.push(cell);
  if (row.some(Boolean)) rows.push(row);
  const [headers, ...data] = rows;
  if (!headers || headers[0] !== "deviceId" || headers.length < 2 || headers.length > 51 || data.length > 200)
    throw Error("ต้องมีหัวตาราง deviceId และคอลัมน์ข้อมูล 1–50 ช่อง สูงสุด 200 เครื่อง");
  if (new Set(headers).size !== headers.length || headers.slice(1).some((h) =>
    !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(h) ||
    ["serial", "name", "location", "model", "platform", "constructor"].includes(h)))
    throw Error("ชื่อคอลัมน์ซ้ำหรือไม่ถูกต้อง");
  const result: Record<string, Record<string, string>> = Object.create(null);
  for (const values of data) {
    const deviceId = values[0];
    if (!deviceId || Object.hasOwn(result, deviceId) || values.length > headers.length)
      throw Error("deviceId ซ้ำหรือจำนวนคอลัมน์ไม่ตรง");
    const entry: Record<string, string> = Object.create(null);
    for (let i = 1; i < headers.length; i++) {
      const value = values[i] || "";
      if (value.length > 2000) throw Error("ข้อมูลรายเครื่องยาวเกิน 2000 ตัวอักษร");
      entry[headers[i]] = value;
    }
    result[deviceId] = entry;
  }
  return result;
}
