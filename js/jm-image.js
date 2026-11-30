export function restoreScramble(imageData, num) {
  const {width: w, height: h} = imageData;
  if (!num || num <= 1) return imageData;
  const src = imageData.data;
  const out = new ImageData(w, h);
  const dst = out.data;
  const rowBytes = w * 4;
  const over = h % num;
  for (let i = 0; i < num; i++) {
    let move = Math.floor(h / num);
    let ySrc = h - move * (i + 1) - over;
    let yDst = move * i;
    if (i === 0) {
      move += over;
    } else {
      yDst += over;
    }
    for (let y = 0; y < move; y++) {
      const from = (ySrc + y) * rowBytes;
      const to = (yDst + y) * rowBytes;
      dst.set(src.subarray(from, from + rowBytes), to);
    }
  }
  return out;
}

export async function blobToImageData(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", {
    willReadFrequently: true
  });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return {
    imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
    width: canvas.width,
    height: canvas.height
  };
}

export function imageDataToBlob(imageData, type = "image/jpeg", quality = .92) {
  const canvas = document.createElement("canvas");
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const ctx = canvas.getContext("2d");
  ctx.putImageData(imageData, 0, 0);
  return new Promise(resolve => {
    canvas.toBlob(blob => resolve(blob), type, quality);
  });
}

export async function decodeImage(blob, num, outType) {
  if (!num || num <= 1) {
    return {
      blob,
      width: 0,
      height: 0
    };
  }
  const {imageData, width, height} = await blobToImageData(blob);
  const restored = restoreScramble(imageData, num);
  const output = await imageDataToBlob(restored, outType || "image/jpeg");
  return {
    blob: output,
    width,
    height
  };
}

export function safeFileName(name, maxLength = 80) {
  let s = String(name || "").replace(/[\\/:*?"<>|\r\n\t]/g, "_").trim();
  if (s.length > maxLength) s = s.slice(0, maxLength);
  return s || "untitled";
}
