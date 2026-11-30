const MD5_K = new Uint32Array([ 3614090360, 3905402710, 606105819, 3250441966, 4118548399, 1200080426, 2821735955, 4249261313, 1770035416, 2336552879, 4294925233, 2304563134, 1804603682, 4254626195, 2792965006, 1236535329, 4129170786, 3225465664, 643717713, 3921069994, 3593408605, 38016083, 3634488961, 3889429448, 568446438, 3275163606, 4107603335, 1163531501, 2850285829, 4243563512, 1735328473, 2368359562, 4294588738, 2272392833, 1839030562, 4259657740, 2763975236, 1272893353, 4139469664, 3200236656, 681279174, 3936430074, 3572445317, 76029189, 3654602809, 3873151461, 530742520, 3299628645, 4096336452, 1126891415, 2878612391, 4237533241, 1700485571, 2399980690, 4293915773, 2240044497, 1873313359, 4264355552, 2734768916, 1309151649, 4149444226, 3174756917, 718787259, 3951481745 ]);

const MD5_S = [ 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21 ];

const rotl32 = (x, n) => (x << n | x >>> 32 - n) >>> 0;

export function md5Bytes(bytes) {
  const len = bytes.length;
  const bitLenLo = len << 3 >>> 0;
  const bitLenHi = Math.floor(len / 536870912);
  const size = (len + 8 >> 6) + 1 << 6;
  const buf = new Uint8Array(size);
  buf.set(bytes);
  buf[len] = 128;
  const view = new DataView(buf.buffer);
  view.setUint32(size - 8, bitLenLo, true);
  view.setUint32(size - 4, bitLenHi, true);
  let a0 = 1732584193, b0 = 4023233417, c0 = 2562383102, d0 = 271733878;
  for (let off = 0; off < size; off += 64) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) {
        f = b & c | ~b & d;
        g = i;
      } else if (i < 32) {
        f = d & b | ~d & c;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = 7 * i % 16;
      }
      f = f + a + MD5_K[i] + view.getUint32(off + g * 4, true) >>> 0;
      a = d;
      d = c;
      c = b;
      b = b + rotl32(f, MD5_S[i]) >>> 0;
    }
    a0 = a0 + a >>> 0;
    b0 = b0 + b >>> 0;
    c0 = c0 + c >>> 0;
    d0 = d0 + d >>> 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return out;
}

const HEX = "0123456789abcdef";

export function md5hex(str) {
  const bytes = md5Bytes((new TextEncoder).encode(str));
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += HEX[bytes[i] >> 4] + HEX[bytes[i] & 15];
  }
  return out;
}

const SBOX = new Uint8Array([ 99, 124, 119, 123, 242, 107, 111, 197, 48, 1, 103, 43, 254, 215, 171, 118, 202, 130, 201, 125, 250, 89, 71, 240, 173, 212, 162, 175, 156, 164, 114, 192, 183, 253, 147, 38, 54, 63, 247, 204, 52, 165, 229, 241, 113, 216, 49, 21, 4, 199, 35, 195, 24, 150, 5, 154, 7, 18, 128, 226, 235, 39, 178, 117, 9, 131, 44, 26, 27, 110, 90, 160, 82, 59, 214, 179, 41, 227, 47, 132, 83, 209, 0, 237, 32, 252, 177, 91, 106, 203, 190, 57, 74, 76, 88, 207, 208, 239, 170, 251, 67, 77, 51, 133, 69, 249, 2, 127, 80, 60, 159, 168, 81, 163, 64, 143, 146, 157, 56, 245, 188, 182, 218, 33, 16, 255, 243, 210, 205, 12, 19, 236, 95, 151, 68, 23, 196, 167, 126, 61, 100, 93, 25, 115, 96, 129, 79, 220, 34, 42, 144, 136, 70, 238, 184, 20, 222, 94, 11, 219, 224, 50, 58, 10, 73, 6, 36, 92, 194, 211, 172, 98, 145, 149, 228, 121, 231, 200, 55, 109, 141, 213, 78, 169, 108, 86, 244, 234, 101, 122, 174, 8, 186, 120, 37, 46, 28, 166, 180, 198, 232, 221, 116, 31, 75, 189, 139, 138, 112, 62, 181, 102, 72, 3, 246, 14, 97, 53, 87, 185, 134, 193, 29, 158, 225, 248, 152, 17, 105, 217, 142, 148, 155, 30, 135, 233, 206, 85, 40, 223, 140, 161, 137, 13, 191, 230, 66, 104, 65, 153, 45, 15, 176, 84, 187, 22 ]);

const INV_SBOX = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) t[SBOX[i]] = i;
  return t;
})();

const xtime = a => (a << 1 ^ (a & 128 ? 27 : 0)) & 255;

function gfMul(a, b) {
  let r = 0;
  while (b) {
    if (b & 1) r ^= a;
    a = xtime(a);
    b >>= 1;
  }
  return r & 255;
}

function expandKey256(key) {
  const Nk = 8;
  const total = 60;
  const w = new Uint32Array(total);
  for (let i = 0; i < Nk; i++) {
    w[i] = (key[i * 4] << 24 | key[i * 4 + 1] << 16 | key[i * 4 + 2] << 8 | key[i * 4 + 3]) >>> 0;
  }
  let rcon = 1;
  for (let i = Nk; i < total; i++) {
    let t = w[i - 1];
    if (i % Nk === 0) {
      const s = (SBOX[t >>> 24 & 255] << 24 | SBOX[t >>> 16 & 255] << 16 | SBOX[t >>> 8 & 255] << 8 | SBOX[t & 255]) >>> 0;
      t = ((s << 8 | s >>> 24) >>> 0 ^ rcon << 24) >>> 0;
      rcon = xtime(rcon);
    } else if (i % Nk === 4) {
      t = (SBOX[t >>> 24 & 255] << 24 | SBOX[t >>> 16 & 255] << 16 | SBOX[t >>> 8 & 255] << 8 | SBOX[t & 255]) >>> 0;
    }
    w[i] = (w[i - Nk] ^ t) >>> 0;
  }
  return w;
}

export function aes256EcbDecrypt(cipher, keyBytes) {
  if (cipher.length % 16 !== 0) {
    throw new Error("AES-ECB 密文长度必须是 16 的倍数");
  }
  const w = expandKey256(keyBytes);
  const out = new Uint8Array(cipher.length);
  const s = new Uint8Array(16);
  const tmp = new Uint8Array(16);
  for (let off = 0; off < cipher.length; off += 16) {
    for (let c = 0; c < 4; c++) {
      const wk = w[56 + c];
      for (let r = 0; r < 4; r++) {
        s[r + 4 * c] = cipher[off + 4 * c + r] ^ wk >>> 24 - 8 * r & 255;
      }
    }
    for (let round = 13; round >= 1; round--) {
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) tmp[r + 4 * c] = s[r + 4 * ((c - r + 4) % 4)];
      }
      s.set(tmp);
      for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
      for (let c = 0; c < 4; c++) {
        const wk = w[round * 4 + c];
        for (let r = 0; r < 4; r++) s[r + 4 * c] ^= wk >>> 24 - 8 * r & 255;
      }
      for (let c = 0; c < 4; c++) {
        const i = 4 * c;
        const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
        s[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
        s[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
        s[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
        s[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
      }
    }
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) tmp[r + 4 * c] = s[r + 4 * ((c - r + 4) % 4)];
    }
    s.set(tmp);
    for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
    for (let c = 0; c < 4; c++) {
      const wk = w[c];
      for (let r = 0; r < 4; r++) s[r + 4 * c] ^= wk >>> 24 - 8 * r & 255;
    }
    out.set(s, off);
  }
  return out;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function base64ToBytes(b64) {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const lookup = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64_CHARS.length; i++) lookup[B64_CHARS.charCodeAt(i)] = i;
  let len = clean.length;
  while (len > 0 && clean[len - 1] === "=") len--;
  const byteLen = Math.floor(len * 3 / 4);
  const out = new Uint8Array(byteLen);
  let acc = 0;
  let bits = 0;
  let p = 0;
  for (let i = 0; i < len; i++) {
    const v = lookup[clean.charCodeAt(i)];
    if (v < 0) continue;
    acc = acc << 6 | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[p++] = acc >> bits & 255;
    }
  }
  return p === byteLen ? out : out.subarray(0, p);
}

export function bytesToBase64(bytes) {
  let out = "";
  const len = bytes.length;
  const remain = len % 3;
  const limit = len - remain;
  for (let i = 0; i < limit; i += 3) {
    const n = bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2];
    out += B64_CHARS[n >> 18 & 63] + B64_CHARS[n >> 12 & 63] + B64_CHARS[n >> 6 & 63] + B64_CHARS[n & 63];
  }
  if (remain === 1) {
    const n = bytes[limit];
    out += B64_CHARS[n >> 2 & 63] + B64_CHARS[n << 4 & 63] + "==";
  } else if (remain === 2) {
    const n = bytes[limit] << 8 | bytes[limit + 1];
    out += B64_CHARS[n >> 10 & 63] + B64_CHARS[n >> 4 & 63] + B64_CHARS[n << 2 & 63] + "=";
  }
  return out;
}

export function decodeJmResponse(bodyText, ts, secret) {
  const outer = JSON.parse(bodyText);
  if (outer.code !== 200) {
    throw new Error(outer.errorMsg || outer.msg || `接口返回异常 code=${outer.code}`);
  }
  if (typeof outer.data !== "string" || outer.data.length === 0) {
    return null;
  }
  const keyHex = md5hex(`${ts}${secret}`);
  const keyBytes = (new TextEncoder).encode(keyHex);
  const plain = aes256EcbDecrypt(base64ToBytes(outer.data), keyBytes);
  const pad = plain[plain.length - 1];
  if (pad < 1 || pad > 16 || pad > plain.length) {
    throw new Error("响应解密失败（padding 异常）");
  }
  const json = (new TextDecoder).decode(plain.subarray(0, plain.length - pad));
  return JSON.parse(json);
}
