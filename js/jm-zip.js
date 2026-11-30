const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 4294967295;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ c >>> 8;
  }
  return (c ^ 4294967295) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const time = date.getHours() << 11 | date.getMinutes() << 5 | Math.floor(date.getSeconds() / 2) & 31;
  const day = year - 1980 << 9 | date.getMonth() + 1 << 5 | date.getDate();
  return {
    time: time & 65535,
    date: day & 65535
  };
}

export class ZipWriter {
  constructor() {
    this.entries = [];
    this.parts = [];
    this.offset = 0;
    this.encoder = new TextEncoder;
  }
  add(name, data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const nameBytes = this.encoder.encode(name);
    const crc = crc32(bytes);
    const offset = this.offset;
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 67324752, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 2048, true);
    lv.setUint16(8, 0, true);
    const {time, date} = dosDateTime(new Date);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, bytes.length, true);
    lv.setUint32(22, bytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    this.parts.push(local, bytes);
    this.offset += local.length + bytes.length;
    this.entries.push({
      nameBytes,
      crc,
      size: bytes.length,
      offset
    });
    return this;
  }
  generate() {
    const central = [];
    let centralSize = 0;
    for (const e of this.entries) {
      const header = new Uint8Array(46 + e.nameBytes.length);
      const cv = new DataView(header.buffer);
      cv.setUint32(0, 33639248, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 2048, true);
      cv.setUint16(10, 0, true);
      const {time, date} = dosDateTime(new Date);
      cv.setUint16(12, time, true);
      cv.setUint16(14, date, true);
      cv.setUint32(16, e.crc, true);
      cv.setUint32(20, e.size, true);
      cv.setUint32(24, e.size, true);
      cv.setUint16(28, e.nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, e.offset, true);
      header.set(e.nameBytes, 46);
      central.push(header);
      centralSize += header.length;
    }
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 101010256, true);
    ev.setUint16(8, this.entries.length, true);
    ev.setUint16(10, this.entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, this.offset, true);
    return new Blob([ ...this.parts, ...central, eocd ], {
      type: "application/zip"
    });
  }
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
}
