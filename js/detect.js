// On-device face detection with MediaPipe's BlazeFace model. The library, WASM
// runtime, and model are vendored in vendor/mediapipe and only loaded the first
// time someone opens "Add from photo". Images never leave the device.

import { tileGrid, touchesInnerEdge, dedupe, leftToRight } from './facebox.js';

const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
const MODEL = 'blaze_face_short_range.tflite';
const MIN_CONFIDENCE = 0.65;
// Tiles are drawn at this size before detection; the model downsamples to 128px anyway.
const TILE_PX = 256;

let detectorPromise = null;

function loadDetector() {
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    const { FaceDetector } = await import(`${BASE}vision_bundle.mjs`);
    return FaceDetector.createFromOptions(
      { wasmLoaderPath: `${BASE}vision_wasm_internal.js`, wasmBinaryPath: `${BASE}vision_wasm_internal.wasm` },
      {
        baseOptions: { modelAssetPath: `${BASE}${MODEL}`, delegate: 'CPU' },
        runningMode: 'IMAGE',
        minDetectionConfidence: MIN_CONFIDENCE,
      },
    );
  })();
  // Let a failed load (e.g. offline before the files were cached) be retried.
  detectorPromise.catch(() => (detectorPromise = null));
  return detectorPromise;
}

// Start downloading the model while the user is still picking a photo.
export function preloadDetector() {
  loadDetector().catch(() => {});
}

// Finds faces in a canvas. Returns boxes {x, y, w, h, score, keypoints} in canvas
// pixels, ordered left to right; keypoints holds the eyes and mouth. Runs on the
// whole image and then on three levels of overlapping tiles, so both close-ups
// and small faces in group shots are found.
export async function detectFaces(canvas) {
  const detector = await loadDetector();
  const W = canvas.width;
  const H = canvas.height;
  const found = run(detector, canvas, { x: 0, y: 0, w: W, h: H }, 1);

  const tile = document.createElement('canvas');
  tile.width = tile.height = TILE_PX;
  const ctx = tile.getContext('2d');
  const short = Math.min(W, H);
  for (const size of [short / 2, short / 4, short / 7].map(Math.round)) {
    if (size < 96) break;
    await new Promise((r) => setTimeout(r)); // let the "Finding faces" status paint
    for (const t of tileGrid(W, H, size, Math.round(size / 2))) {
      ctx.drawImage(canvas, t.x, t.y, t.w, t.h, 0, 0, TILE_PX, TILE_PX);
      const boxes = run(detector, tile, t, t.w / TILE_PX);
      found.push(...boxes.filter((b) => !touchesInnerEdge(b, t, W, H)));
    }
  }
  return leftToRight(dedupe(found));
}

// The biggest face in a canvas, or null. Used on stored photos, where the
// person the photo belongs to is almost always the largest face in it.
export async function largestFace(canvas) {
  const boxes = await detectFaces(canvas);
  return boxes.reduce((best, b) => (!best || b.w * b.h > best.w * best.h ? b : best), null);
}

// Detect in `source` and map boxes back to the full image: source pixel * scale + tile origin.
function run(detector, source, origin, scale) {
  return detector.detect(source).detections.map((d) => {
    const b = d.boundingBox;
    // Keypoints come back as fractions of the source: right eye, left eye, nose, mouth, then ears.
    const kp = d.keypoints || [];
    const point = (i) => ({ x: origin.x + kp[i].x * source.width * scale, y: origin.y + kp[i].y * source.height * scale });
    return {
      x: origin.x + b.originX * scale,
      y: origin.y + b.originY * scale,
      w: b.width * scale,
      h: b.height * scale,
      score: d.categories && d.categories[0] ? d.categories[0].score : 0,
      keypoints: kp.length >= 4 ? { rightEye: point(0), leftEye: point(1), mouth: point(3) } : null,
    };
  });
}
