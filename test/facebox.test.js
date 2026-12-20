import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tileGrid, touchesInnerEdge, overlapRatio, dedupe, leftToRight, cropBox, faceChip } from '../js/facebox.js';

test('crop is a padded square centered a bit below the face', () => {
  const c = cropBox({ x: 450, y: 450, w: 100, h: 100 }, 2000, 2000);
  assert.deepEqual(c, { x: 380, y: 405, w: 240, h: 240 });
});

test('crop uses the longer side of a tall face box', () => {
  const c = cropBox({ x: 500, y: 500, w: 80, h: 100 }, 2000, 2000);
  assert.equal(c.w, 240);
  assert.equal(c.h, 240);
});

test('crop near the top-left corner slides inside instead of shrinking', () => {
  const c = cropBox({ x: 5, y: 5, w: 100, h: 100 }, 2000, 2000);
  assert.deepEqual(c, { x: 0, y: 0, w: 240, h: 240 });
});

test('crop near the bottom-right corner slides inside instead of shrinking', () => {
  const c = cropBox({ x: 1890, y: 1890, w: 100, h: 100 }, 2000, 2000);
  assert.deepEqual(c, { x: 1760, y: 1760, w: 240, h: 240 });
});

test('crop shrinks to the short side when the face nearly fills a wide image', () => {
  const c = cropBox({ x: 300, y: 50, w: 300, h: 300 }, 1000, 400);
  assert.deepEqual(c, { x: 250, y: 0, w: 400, h: 400 });
});

test('crop never leaves the image for a fractional face box', () => {
  const c = cropBox({ x: 997.6, y: 0.3, w: 2.2, h: 2.9 }, 1000, 700);
  assert.ok(c.x >= 0 && c.y >= 0);
  assert.ok(c.x + c.w <= 1000);
  assert.ok(c.y + c.h <= 700);
});

test('tile grid covers the image edge to edge with the requested overlap', () => {
  const tiles = tileGrid(1000, 500, 500, 250);
  assert.deepEqual(
    tiles.map((t) => [t.x, t.y]),
    [
      [0, 0],
      [250, 0],
      [500, 0],
    ],
  );
  assert.equal(tiles[2].x + tiles[2].w, 1000);
});

test('tile grid spreads tiles evenly when the step does not divide the image', () => {
  const xs = tileGrid(1100, 400, 400, 200).map((t) => t.x);
  assert.deepEqual(xs, [0, 175, 350, 525, 700]);
});

test('tile grid is a single tile when a square image is smaller than a tile', () => {
  assert.deepEqual(tileGrid(300, 300, 500, 100), [{ x: 0, y: 0, w: 300, h: 300 }]);
});

test('a box cut by an inner tile edge is flagged', () => {
  const tile = { x: 500, y: 0, w: 500, h: 500 };
  assert.equal(touchesInnerEdge({ x: 500, y: 100, w: 40, h: 60 }, tile, 2000, 2000), true);
  assert.equal(touchesInnerEdge({ x: 960, y: 100, w: 40, h: 60 }, tile, 2000, 2000), true);
});

test('a box against the image border is not flagged', () => {
  const tile = { x: 0, y: 0, w: 500, h: 500 };
  assert.equal(touchesInnerEdge({ x: 0, y: 0, w: 40, h: 60 }, tile, 2000, 2000), false);
});

test('a box well inside its tile is not flagged', () => {
  const tile = { x: 500, y: 500, w: 500, h: 500 };
  assert.equal(touchesInnerEdge({ x: 700, y: 700, w: 50, h: 50 }, tile, 2000, 2000), false);
});

test('overlap ratio is 1 for a box inside another and 0 for disjoint boxes', () => {
  assert.equal(overlapRatio({ x: 0, y: 0, w: 100, h: 100 }, { x: 20, y: 20, w: 30, h: 30 }), 1);
  assert.equal(overlapRatio({ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 50, w: 10, h: 10 }), 0);
});

test('dedupe keeps the higher-scoring box of an overlapping pair', () => {
  const kept = dedupe([
    { x: 100, y: 100, w: 50, h: 50, score: 0.7 },
    { x: 105, y: 102, w: 48, h: 50, score: 0.9 },
  ]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].score, 0.9);
});

test('dedupe drops a partial box sitting inside a full detection', () => {
  const kept = dedupe([
    { x: 100, y: 100, w: 60, h: 60, score: 0.9 },
    { x: 130, y: 110, w: 25, h: 40, score: 0.8 },
  ]);
  assert.deepEqual(kept.map((b) => b.w), [60]);
});

test('dedupe keeps neighbors that only touch', () => {
  const kept = dedupe([
    { x: 100, y: 100, w: 50, h: 50, score: 0.9 },
    { x: 140, y: 100, w: 50, h: 50, score: 0.8 },
  ]);
  assert.equal(kept.length, 2);
});

test('faces are ordered left to right by their centers', () => {
  const ordered = leftToRight([
    { x: 300, y: 50, w: 40, h: 40, id: 'c' },
    { x: 10, y: 400, w: 40, h: 40, id: 'a' },
    { x: 120, y: 10, w: 200, h: 200, id: 'b' },
  ]);
  assert.deepEqual(ordered.map((b) => b.id), ['a', 'b', 'c']);
});

test('face chip for level eyes is untilted and centered just below the eyes-and-mouth centroid', () => {
  const chip = faceChip({ x: 0, y: 0, w: 100, h: 100, keypoints: { rightEye: { x: 30, y: 40 }, leftEye: { x: 70, y: 40 }, mouth: { x: 50, y: 85 } } });
  const eyeToMouth = Math.hypot(20, 45);
  assert.equal(chip.angle, 0);
  assert.ok(Math.abs(chip.side - eyeToMouth / 0.45) < 1e-9);
  assert.equal(chip.cx, 50);
  assert.ok(Math.abs(chip.cy - (55 + 0.07 * chip.side)) < 1e-9);
});

test('face chip follows a tilted head and pushes the center along the tilt', () => {
  // Eyes on a 45 degree line: the face is rotated clockwise in the image.
  const chip = faceChip({ x: 0, y: 0, w: 100, h: 100, keypoints: { rightEye: { x: 40, y: 40 }, leftEye: { x: 60, y: 60 }, mouth: { x: 30, y: 70 } } });
  assert.ok(Math.abs(chip.angle - Math.PI / 4) < 1e-9);
  assert.ok(chip.cx < (40 + 60 + 30) / 3, 'center moves left, toward the chin');
  assert.ok(chip.cy > (40 + 60 + 70) / 3, 'and down');
});

test('face chip does not care which eye the detector called left', () => {
  const a = faceChip({ x: 0, y: 0, w: 100, h: 100, keypoints: { rightEye: { x: 30, y: 40 }, leftEye: { x: 70, y: 42 }, mouth: { x: 50, y: 85 } } });
  const b = faceChip({ x: 0, y: 0, w: 100, h: 100, keypoints: { rightEye: { x: 70, y: 42 }, leftEye: { x: 30, y: 40 }, mouth: { x: 50, y: 85 } } });
  assert.deepEqual(a, b);
});

test('face chip without keypoints falls back to the box', () => {
  const chip = faceChip({ x: 10, y: 20, w: 100, h: 80 });
  assert.deepEqual([chip.cx, chip.cy, chip.angle], [60, 60, 0]);
  assert.ok(Math.abs(chip.side - 110) < 1e-9);
});
