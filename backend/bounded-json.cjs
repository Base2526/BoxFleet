const MAX_DIAGNOSTIC_RESPONSE_BYTES = 2 * 1024 * 1024;

async function readBoundedJson(response, maxBytes = MAX_DIAGNOSTIC_RESPONSE_BYTES) {
  if (!response.body?.getReader) throw Error("Agent response has no readable body");
  const declared = Number(response.headers?.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.cancel().catch(() => {});
    throw Error("Agent response exceeds diagnostic limit");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw Error("Agent response exceeds diagnostic limit");
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
}

module.exports = { readBoundedJson, MAX_DIAGNOSTIC_RESPONSE_BYTES };
