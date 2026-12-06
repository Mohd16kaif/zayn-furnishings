import assert from "node:assert/strict";
import {
  clampFocal,
  cropMetrics,
  focalFromWindowPosition,
  focalToWindowPosition,
  frameAspectRatio,
  moveFocalByPixels,
} from "../src/lib/imageFocus.ts";

let checks = 0;

function pass(label) {
  checks += 1;
  console.log(`PASS ${label}`);
}

assert.equal(clampFocal(-40), 0);
assert.equal(clampFocal(140), 100);
assert.equal(clampFocal(44.6), 45);
pass("clamps focal values and rounds to integers");

assert.equal(frameAspectRatio("4 / 5"), 0.8);
assert.equal(frameAspectRatio("16 / 9"), 16 / 9);
assert.equal(frameAspectRatio("bad"), 1);
pass("reads frame aspect ratios with a safe fallback");

const squareInCard = cropMetrics(1000, 1000, 4 / 5);
assert.equal(squareInCard.windowWidth, 800);
assert.equal(squareInCard.windowHeight, 1000);
assert.equal(squareInCard.overflowX, 200);
assert.equal(squareInCard.overflowY, 0);
pass("a square photo overflows only the card's width");

const squareInSquare = cropMetrics(1000, 1000, 1);
assert.deepEqual(squareInSquare, {
  windowWidth: 1000,
  windowHeight: 1000,
  overflowX: 0,
  overflowY: 0,
});
pass("a photo that exactly fits both axes has no overflow");

const widePhotoInWideFrame = cropMetrics(1500, 1000, 16 / 9);
assert.equal(widePhotoInWideFrame.overflowX, 0);
assert.ok(widePhotoInWideFrame.overflowY > 0);
pass("a landscape photo in a wider frame overflows only vertically");

const portraitPhotoInWideFrame = cropMetrics(500, 1000, 16 / 9);
assert.equal(portraitPhotoInWideFrame.overflowX, 0);
assert.ok(portraitPhotoInWideFrame.overflowY > 0);
pass("a portrait photo in a wide frame overflows only vertically");

const landscapePhotoInTallFrame = cropMetrics(1000, 500, 4 / 5);
assert.ok(landscapePhotoInTallFrame.overflowX > 0);
assert.equal(landscapePhotoInTallFrame.overflowY, 0);
pass("a landscape photo in a tall frame overflows only horizontally");

const leftAtZero = focalToWindowPosition(0, 50, 1000, 1000, 4 / 5);
const leftAtHundred = focalToWindowPosition(100, 50, 1000, 1000, 4 / 5);
assert.equal(leftAtZero.left, 0);
assert.equal(leftAtHundred.left, 200);
assert.equal(leftAtZero.top, 0);
pass("maps focal percents to window pixels");

assert.deepEqual(
  focalFromWindowPosition(0, 0, 1000, 1000, 4 / 5),
  { x: 0, y: 50 },
);
assert.deepEqual(
  focalFromWindowPosition(200, 0, 1000, 1000, 4 / 5),
  { x: 100, y: 50 },
);
assert.deepEqual(
  focalFromWindowPosition(100, 0, 1000, 1000, 4 / 5),
  { x: 50, y: 50 },
);
pass("maps window pixels back to focal percents");

const clamped = moveFocalByPixels(50, 50, 10000, -10000, 1000, 1000, 4 / 5);
assert.equal(clamped.x, 0);
assert.equal(clamped.y, 50);
pass("clamps a drag inside the photo");

const exactFitDrag = moveFocalByPixels(30, 70, 40, -40, 1000, 1000, 1);
assert.deepEqual(exactFitDrag, { x: 30, y: 70 });
pass("a photo that fits both axes does not move");

const verticalOnlyDrag = moveFocalByPixels(
  50,
  50,
  100,
  -50,
  500,
  1000,
  16 / 9,
);
assert.equal(verticalOnlyDrag.x, 50);
assert.ok(verticalOnlyDrag.y > 50);
pass("a portrait photo in a wide frame moves only vertically");

const horizontalOnlyDrag = moveFocalByPixels(
  50,
  50,
  -50,
  100,
  1000,
  500,
  4 / 5,
);
assert.ok(horizontalOnlyDrag.x > 50);
assert.equal(horizontalOnlyDrag.y, 50);
pass("a landscape photo in a tall frame moves only horizontally");

const roundTrip = focalFromWindowPosition(
  focalToWindowPosition(37, 64, 1000, 500, 4 / 5).left,
  focalToWindowPosition(37, 64, 1000, 500, 4 / 5).top,
  1000,
  500,
  4 / 5,
);
assert.equal(roundTrip.x, 37);
assert.equal(roundTrip.y, 50);
pass("round-trips the overflowing axis and centers a fully visible axis");

console.log(`PASS: image focus math (${checks} checks).`);
