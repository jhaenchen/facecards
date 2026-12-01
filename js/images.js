// Shrink uploaded photos before storing them, and cache object URLs for display.

import { store } from './db.js';

const MAX_EDGE = 800;
const QUALITY = 0.85;

// Resize to at most MAX_EDGE on the long side and re-encode as JPEG.
// createImageBitmap applies EXIF orientation, so phone photos come out upright.
export async function resizeImage(file) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    source = await loadImageElement(file);
  }
  const w = source.width;
  const h = source.height;
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  if (source.close) source.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), 'image/jpeg', QUALITY),
  );
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read image'));
    };
    img.src = url;
  });
}

const urlCache = new Map();

export async function photoUrl(photoId) {
  if (!photoId) return null;
  if (urlCache.has(photoId)) return urlCache.get(photoId);
  const row = await store.get('photos', photoId);
  if (!row) return null;
  const url = URL.createObjectURL(row.blob);
  urlCache.set(photoId, url);
  return url;
}

export function forgetPhoto(photoId) {
  const url = urlCache.get(photoId);
  if (url) URL.revokeObjectURL(url);
  urlCache.delete(photoId);
}

export function forgetAllPhotos() {
  for (const id of [...urlCache.keys()]) forgetPhoto(id);
}
