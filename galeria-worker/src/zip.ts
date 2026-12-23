/**
 * Streaming ZIP archive writer (STORE method 0, data descriptor bit 3, UTF-8 bit 11).
 *
 * Streams R2 objects one-by-one directly into a TransformStream without buffering the
 * archive in Worker RAM (safe well within Cloudflare Workers' 128 MB memory limit).
 * JPEGs are already compressed, so STORE gives zero CPU overhead and maximum speed.
 */

const textEncoder = new TextEncoder();

// Precomputed IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc: number, chunk: Uint8Array): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < chunk.length; i++) {
    c = CRC_TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()): { time: number; date: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosTime =
    ((date.getUTCHours() & 0x1f) << 11) |
    ((date.getUTCMinutes() & 0x3f) << 5) |
    ((date.getUTCSeconds() >>> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getUTCMonth() + 1) & 0x0f) << 5) |
    (date.getUTCDate() & 0x1f);
  return { time: dosTime, date: dosDate };
}

function sanitizeZipEntryName(name: string): string {
  return name.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\.\.\//g, "");
}

export interface StreamingZipEntry {
  name: string;
  openStream: () => Promise<ReadableStream<Uint8Array> | null>;
}

interface CentralEntryMeta {
  nameBytes: Uint8Array;
  crc32: number;
  size: number;
  localHeaderOffset: number;
  dosTime: number;
  dosDate: number;
}

/**
 * Returns a ReadableStream containing a valid ZIP archive, and a completion promise
 * that MUST be passed to `ctx.waitUntil(...)` so the Worker tracks streaming completion.
 */
export function createStreamingZip(entries: StreamingZipEntry[]): {
  readable: ReadableStream<Uint8Array>;
  done: Promise<void>;
} {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();

  const done = (async () => {
    const writer = writable.getWriter();
    const centralDir: CentralEntryMeta[] = [];
    const usedNames = new Set<string>();
    let offset = 0;
    const { time: dtTime, date: dtDate } = dosDateTime();

    try {
      for (const entry of entries) {
        const stream = await entry.openStream();
        if (!stream) continue;

        let safeName = sanitizeZipEntryName(entry.name) || "photo.jpg";
        if (usedNames.has(safeName.toLowerCase())) {
          const dot = safeName.lastIndexOf(".");
          const stem = dot > 0 ? safeName.slice(0, dot) : safeName;
          const ext = dot > 0 ? safeName.slice(dot) : "";
          let n = 2;
          while (usedNames.has(`${stem}_${n}${ext}`.toLowerCase())) n++;
          safeName = `${stem}_${n}${ext}`;
        }
        usedNames.add(safeName.toLowerCase());

        const nameBytes = textEncoder.encode(safeName);
        const localHeaderOffset = offset;

        // Local File Header (30 bytes + filename)
        // Flags: bit 3 (0x0008 = data descriptor follows) | bit 11 (0x0800 = UTF-8)
        const localHeader = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(localHeader.buffer);
        lv.setUint32(0, 0x04034b50, true); // signature
        lv.setUint16(4, 20, true);         // version needed (2.0)
        lv.setUint16(6, 0x0808, true);     // general purpose flags
        lv.setUint16(8, 0, true);          // compression method: 0 (STORE)
        lv.setUint16(10, dtTime, true);
        lv.setUint16(12, dtDate, true);
        lv.setUint32(14, 0, true);         // crc-32 (in data descriptor)
        lv.setUint32(18, 0, true);         // compressed size (in data descriptor)
        lv.setUint32(22, 0, true);         // uncompressed size (in data descriptor)
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);         // extra field len
        localHeader.set(nameBytes, 30);

        await writer.write(localHeader);
        offset += localHeader.length;

        // Stream file body chunk-by-chunk while updating CRC-32
        const reader = stream.getReader();
        let crc = 0;
        let size = 0;
        try {
          while (true) {
            const { value, done: rDone } = await reader.read();
            if (rDone) break;
            if (value && value.byteLength > 0) {
              crc = crc32Update(crc, value);
              size += value.byteLength;
              await writer.write(value);
              offset += value.byteLength;
            }
          }
        } finally {
          reader.releaseLock();
        }

        // Data Descriptor (16 bytes: signature + crc32 + compSize + uncompSize)
        const desc = new Uint8Array(16);
        const dv = new DataView(desc.buffer);
        dv.setUint32(0, 0x08074b50, true);
        dv.setUint32(4, crc >>> 0, true);
        dv.setUint32(8, size >>> 0, true);
        dv.setUint32(12, size >>> 0, true);
        await writer.write(desc);
        offset += desc.length;

        centralDir.push({
          nameBytes,
          crc32: crc >>> 0,
          size: size >>> 0,
          localHeaderOffset,
          dosTime: dtTime,
          dosDate: dtDate,
        });
      }

      const centralDirOffset = offset;
      let centralDirSize = 0;

      for (const meta of centralDir) {
        const ch = new Uint8Array(46 + meta.nameBytes.length);
        const cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true); // central file header signature
        cv.setUint16(4, 20, true);         // version made by
        cv.setUint16(6, 20, true);         // version needed
        cv.setUint16(8, 0x0808, true);     // flags
        cv.setUint16(10, 0, true);         // compression: STORE
        cv.setUint16(12, meta.dosTime, true);
        cv.setUint16(14, meta.dosDate, true);
        cv.setUint32(16, meta.crc32, true);
        cv.setUint32(20, meta.size, true);
        cv.setUint32(24, meta.size, true);
        cv.setUint16(28, meta.nameBytes.length, true);
        cv.setUint16(30, 0, true);         // extra len
        cv.setUint16(32, 0, true);         // comment len
        cv.setUint16(34, 0, true);         // disk start
        cv.setUint16(36, 0, true);         // internal attr
        cv.setUint32(38, 0, true);         // external attr
        cv.setUint32(42, meta.localHeaderOffset >>> 0, true);
        ch.set(meta.nameBytes, 46);
        await writer.write(ch);
        centralDirSize += ch.length;
        offset += ch.length;
      }

      // End of Central Directory (22 bytes)
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, centralDir.length, true);
      ev.setUint16(10, centralDir.length, true);
      ev.setUint32(12, centralDirSize >>> 0, true);
      ev.setUint32(16, centralDirOffset >>> 0, true);
      ev.setUint16(20, 0, true);
      await writer.write(eocd);

      await writer.close();
    } catch (err) {
      await writer.abort(err);
    }
  })();

  return { readable, done };
}
