// Geometry for "Add from photo": tiling a big photo for the detector, merging
// the detections, and turning a face box into a head-and-shoulders crop.
// Pure functions, no DOM. Boxes are {x, y, w, h} in pixels, plus score when detected.

// Overlapping square tiles covering a w×h image. Small faces in a group photo
// vanish when the whole image is shrunk to the detector's input size, so we
// also run it on tiles. Overlap should exceed the largest face we expect a tile
// to find, so every face lands whole inside at least one tile.
export function tileGrid(w, h, size, overlap) {
  size = Math.min(size, w, h);
  const starts = (len) => {
    if (len <= size) return [0];
    const step = Math.max(1, size - overlap);
    const n = Math.ceil((len - size) / step);
    // Spread the tiles evenly so the last one ends exactly at the edge.
    return Array.from({ length: n + 1 }, (_, i) => Math.round((i * (len - size)) / n));
  };
  const tiles = [];
  for (const y of starts(h)) for (const x of starts(w)) tiles.push({ x, y, w: size, h: size });
  return tiles;
}

// A face cut off by a tile's edge comes back as a partial, off-center box.
// Drop those; the overlapping neighbor tile sees the whole face. Edges that are
// also the image's edges don't count, since no other tile can do better there.
export function touchesInnerEdge(box, tile, imgW, imgH, margin = 2) {
  return (
    (tile.x > 0 && box.x <= tile.x + margin) ||
    (tile.y > 0 && box.y <= tile.y + margin) ||
    (tile.x + tile.w < imgW && box.x + box.w >= tile.x + tile.w - margin) ||
    (tile.y + tile.h < imgH && box.y + box.h >= tile.y + tile.h - margin)
  );
}

function intersection(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

// Share of the smaller box covered by the other. Unlike IoU this is 1 when a
// small box sits inside a big one, which is what a duplicate from a different
// tile or scale usually looks like.
export function overlapRatio(a, b) {
  const smaller = Math.min(a.w * a.h, b.w * b.h);
  return smaller > 0 ? intersection(a, b) / smaller : 0;
}

// Keep the best-scoring box from each cluster of overlapping detections.
export function dedupe(boxes, threshold = 0.5) {
  const kept = [];
  const ranked = [...boxes].sort((a, b) => (b.score || 0) - (a.score || 0) || b.w * b.h - a.w * a.h);
  for (const box of ranked) if (!kept.some((k) => overlapRatio(k, box) > threshold)) kept.push(box);
  return kept;
}

// Naming order: left to right by the center of each face. Rows in a group
// photo are rarely level, so a strict left-to-right sweep is the most predictable.
export function leftToRight(boxes) {
  return [...boxes].sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2));
}

// Square crop around a face with room for hair and some shoulders: SCALE times
// the face size, nudged down because shoulders are below the face, not above it.
const CROP_SCALE = 2.4;
const CROP_SHIFT_DOWN = 0.25;

// Pads the face box into a square crop and fits it inside the image. Near an
// edge the square slides inward rather than shrinking; it only shrinks when the
// image itself is narrower than the square.
export function cropBox(face, imgW, imgH) {
  const side = Math.floor(Math.min(Math.max(face.w, face.h) * CROP_SCALE, imgW, imgH));
  const cx = face.x + face.w / 2;
  const cy = face.y + face.h / 2 + face.h * CROP_SHIFT_DOWN;
  const x = Math.round(clamp(cx - side / 2, 0, imgW - side));
  const y = Math.round(clamp(cy - side / 2, 0, imgH - side));
  return { x, y, w: side, h: side };
}

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

// The square the face recognizer looks at, from the eye and mouth keypoints:
// rotated so the eyes are level and scaled so faces of any size fill it the
// same way. Proportions follow dlib's alignment, which the model was trained on.
// Returns {cx, cy, side, angle}: the square's center, edge length, and tilt in
// radians, all in image pixels. Without keypoints, falls back to the box.
const CHIP_EYE_MOUTH = 0.45; // eye-to-mouth distance as a share of the square
const CHIP_CENTER_Y = 0.43; // where the eyes-and-mouth centroid sits, from the top

export function faceChip(face) {
  const k = face.keypoints;
  if (!k) return { cx: face.x + face.w / 2, cy: face.y + face.h / 2, side: Math.max(face.w, face.h) * 1.1, angle: 0 };
  const [left, right] = k.leftEye.x <= k.rightEye.x ? [k.leftEye, k.rightEye] : [k.rightEye, k.leftEye];
  const angle = Math.atan2(right.y - left.y, right.x - left.x);
  const dist = (p) => Math.hypot(k.mouth.x - p.x, k.mouth.y - p.y);
  const side = (dist(left) + dist(right)) / 2 / CHIP_EYE_MOUTH;
  const mx = (left.x + right.x + k.mouth.x) / 3;
  const my = (left.y + right.y + k.mouth.y) / 3;
  // The centroid sits above the square's center; push the center "down" along the tilted face.
  const down = (0.5 - CHIP_CENTER_Y) * side;
  return { cx: mx - Math.sin(angle) * down, cy: my + Math.cos(angle) * down, side, angle };
}
