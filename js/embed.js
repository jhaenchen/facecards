// On-device face recognition for "Add from photo". Turns a detected face into a
// 128-number fingerprint that is close for photos of the same person. Uses dlib's
// ResNet face model through face-api and TensorFlow.js, vendored in
// vendor/face-api and loaded only when "Add from photo" opens. Images never
// leave the device.

import { store } from './db.js';
import { decodeImage } from './images.js';
import { largestFace } from './detect.js';
import { faceChip } from './facebox.js';
import { normalize } from './match.js';

const BASE = new URL('../vendor/face-api/', import.meta.url).href;
// Stored with each embedding, so a future model change knows which ones to redo.
export const MODEL_ID = 'dlib-resnet-v1';
const CHIP_PX = 150;

let netPromise = null;

function loadNet() {
  if (netPromise) return netPromise;
  netPromise = (async () => {
    const faceapi = await import(`${BASE}face-api.esm.js`);
    // Pick the backend ourselves: the bundle also registers a WASM backend whose files aren't vendored.
    let ok = false;
    try {
      ok = await faceapi.tf.setBackend('webgl');
    } catch {}
    if (!ok) await faceapi.tf.setBackend('cpu');
    await faceapi.tf.ready();
    await faceapi.nets.faceRecognitionNet.loadFromUri(BASE);
    return faceapi.nets.faceRecognitionNet;
  })();
  netPromise.catch(() => (netPromise = null));
  return netPromise;
}

// Start downloading the model while the user is still picking a photo.
export function preloadEmbedder() {
  loadNet().catch(() => {});
}

// Embedding for one face found by detectFaces, as a unit-length Float32Array.
export async function embedFace(canvas, face) {
  const net = await loadNet();
  const chip = drawChip(canvas, face);
  return normalize(await net.computeFaceDescriptor(chip));
}

// The face, upright and filling a CHIP_PX square, the way the model expects it.
function drawChip(canvas, face) {
  const { cx, cy, side, angle } = faceChip(face);
  const chip = document.createElement('canvas');
  chip.width = chip.height = CHIP_PX;
  const ctx = chip.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(CHIP_PX / 2, CHIP_PX / 2);
  ctx.scale(CHIP_PX / side, CHIP_PX / side);
  ctx.rotate(-angle);
  ctx.translate(-cx, -cy);
  ctx.drawImage(canvas, 0, 0);
  return chip;
}

// Everyone's stored photos as [{personId, vector}], for matching. Photos saved
// before matching existed, or restored from a backup (which leaves embeddings
// out), get embedded here once: the largest face in the photo is taken to be the
// person's, and photos with no face are remembered as such. Results are saved on
// the photo record as `face: {model, vector}`. onProgress(done, total) reports
// the catch-up work; it stops early, without error, once keepGoing() is false.
export async function loadGallery(people, { onProgress = () => {}, keepGoing = () => true } = {}) {
  const owner = new Map();
  for (const p of people) for (const id of p.photoIds || []) owner.set(id, p.id);
  const photos = (await store.list('photos')).filter((ph) => owner.has(ph.id));
  const todo = photos.filter((ph) => !ph.face || ph.face.model !== MODEL_ID);
  for (let i = 0; i < todo.length && keepGoing(); i++) {
    onProgress(i, todo.length);
    const ph = todo[i];
    try {
      const canvas = await blobToCanvas(ph.blob);
      const face = await largestFace(canvas);
      ph.face = { model: MODEL_ID, vector: face ? await embedFace(canvas, face) : null };
      await store.put('photos', ph);
    } catch (err) {
      // Left unmarked, so it's tried again next time.
      console.warn('Could not embed photo', ph.id, err);
    }
  }
  onProgress(todo.length, todo.length);
  return photos
    .filter((ph) => ph.face && ph.face.model === MODEL_ID && ph.face.vector)
    .map((ph) => ({ personId: owner.get(ph.id), vector: ph.face.vector }));
}

async function blobToCanvas(blob) {
  const source = await decodeImage(blob);
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext('2d').drawImage(source, 0, 0);
  if (source.close) source.close();
  return canvas;
}
