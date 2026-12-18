export const STUDIO_VIDEO_MAX_SECONDS = 45;
const MiB = 1024 * 1024;

export function readStudioVideoDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    const failure = new Error('تعذّر قراءة مدة الفيديو. اختر ملف MP4 صالحًا وقابلًا للتشغيل.');
    let settled = false;
    const finish = (duration?: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      video.onloadedmetadata = null;
      video.onerror = null;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {
        // Cleanup must not prevent the upload check from settling.
      } finally {
        URL.revokeObjectURL(url);
      }
      if (duration === undefined) reject(failure);
      else resolve(duration);
    };
    const timeout = setTimeout(() => finish(), 8000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => finish(video.videoWidth > 0 && video.videoHeight > 0 ? video.duration : undefined);
    video.onerror = () => finish();
    try { video.src = url; } catch { finish(); }
  });
}

export async function validateContentFile(
  file: File,
  video: boolean,
  readDuration: (file: File) => Promise<number> = readStudioVideoDuration,
) {
  const type = file.type.toLowerCase();
  if (video) {
    if (file.size <= 0) throw new Error('ملف الفيديو فارغ.');
    if (file.size > 20 * MiB) throw new Error('حجم الفيديو يتجاوز 20 ميغابايت.');
    // Some mobile file pickers return a generic MIME type for real MP4s.
    // Generic files still need an MP4 signature and playable video metadata.
    if (type !== 'video/mp4' && type !== '' && type !== 'application/octet-stream') {
      throw new Error('صيغة الفيديو غير مدعومة. اختر ملف MP4.');
    }
  } else if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || file.size <= 0 || file.size > 5 * MiB) {
    throw new Error('اختر صورة JPG أو PNG أو WebP بحجم أقصى 5 ميجابايت.');
  }
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  const valid = video ? ascii(4, 8) === 'ftyp'
    : type === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : type === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)
    : type === 'image/webp' && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
  if (!valid) throw new Error('محتوى الملف لا يطابق نوعه.');
  if (!video) return;

  const duration = await readDuration(file);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('تعذّر التحقق من مدة الفيديو.');
  if (duration > STUDIO_VIDEO_MAX_SECONDS) throw new Error('مدة الفيديو يجب ألا تتجاوز 45 ثانية.');
}

// Keep JPEG format and orientation. Do not flatten animated WebP/PNG or change transparency.
export async function optimizeStudioImage(file: File): Promise<Blob> {
  if (file.type !== 'image/jpeg' || file.size < 500 * 1024 || typeof createImageBitmap !== 'function') return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return encoded?.type === file.type && encoded.size > 0 && encoded.size < file.size ? encoded : file;
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
