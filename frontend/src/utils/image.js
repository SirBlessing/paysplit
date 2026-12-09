/**
 * Turn a chosen picture into a small square JPEG (as a data URL) in the browser.
 * Centre-cropped to size x size, so uploads stay around 20-60 KB whatever the original was.
 */
export async function resizeToJpeg(file, size = 256, quality = 0.85) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPEG, PNG or WebP picture.');
  if (file.size > 8 * 1024 * 1024) throw new Error('That picture is too large. Choose one under 8 MB.');

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('That file could not be read as a picture. Try another one.');
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // PNGs with transparency would otherwise turn black in a JPEG
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', quality);
}
