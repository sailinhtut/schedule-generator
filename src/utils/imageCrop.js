/**
 * Crop a schedule image data URL to a horizontal percentage strip using Canvas.
 * Helps vision LLMs focus on Date/Time + target staff columns at full sharpness
 * without adjacent-column bleeding or slow oversized uploads.
 */
export function loadImageElement(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for cropping.'));
    img.src = dataUrl;
  });
}

export async function cropImageStrip(
  dataUrl,
  { leftPct = 0, widthPct = 24, maxHeight = 2000 } = {},
) {
  const img = await loadImageElement(dataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const safeLeftPct = Math.max(0, Math.min(90, Number(leftPct) || 0));
  const safeWidthPct = Math.max(8, Math.min(100 - safeLeftPct, Number(widthPct) || 100));

  const sx = Math.round((srcW * safeLeftPct) / 100);
  const sw = Math.max(1, Math.round((srcW * safeWidthPct) / 100));
  const sy = 0;
  const sh = srcH;

  // Keep output sharp for narrow strips (upscale tiny widths up to 640px wide, cap height for speed).
  let scale = 1;
  if (sw < 480) {
    scale = Math.min(2, 640 / sw);
  }
  if (sh * scale > maxHeight) {
    scale = maxHeight / sh;
  }

  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dw, dh);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: dw,
    height: dh,
    originalWidth: srcW,
    originalHeight: srcH,
    leftPct: safeLeftPct,
    widthPct: safeWidthPct,
  };
}
