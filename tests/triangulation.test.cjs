"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const Triangulation = require("../triangulation.js");

const sampleCameraMatrix = [
  [1000, 0, 600],
  [0, 1000, 400],
  [0, 0, 1],
];

test("calculates the requested example using distortion-corrected normalized points", () => {
  const result = Triangulation.calculatePoint({
    cameraMatrix: sampleCameraMatrix,
    normalizedPoint1: { x: 0.1, y: -0.05 },
    normalizedPoint2: { x: 0.05, y: -0.05 },
    baseline: 100,
  });

  assert.equal(result.disparity, 50);
  assert.equal(result.Z, 2000);
  assert.equal(result.X, 200);
  assert.equal(result.Y, -100);
});

test("rejects a missing or invalid principal point", () => {
  const matrix = sampleCameraMatrix.map((row) => [...row]);
  matrix[0][2] = Number.NaN;

  assert.throws(
    () => Triangulation.calculatePoint({
      cameraMatrix: matrix,
      normalizedPoint1: { x: 0.1, y: -0.05 },
      normalizedPoint2: { x: 0.05, y: -0.05 },
      baseline: 100,
    }),
    /finite fx, fy, cx, and cy/
  );
});

test("rejects a zero focal length", () => {
  const matrix = sampleCameraMatrix.map((row) => [...row]);
  matrix[1][1] = 0;

  assert.throws(
    () => Triangulation.calculatePoint({
      cameraMatrix: matrix,
      normalizedPoint1: { x: 0.1, y: -0.05 },
      normalizedPoint2: { x: 0.05, y: -0.05 },
      baseline: 100,
    }),
    /fx and fy values must be positive and nonzero/
  );
});

test("rejects missing, nonnumeric, zero, or negative baselines", () => {
  [undefined, "not a number", Number.NaN, 0, -1].forEach((baseline) => {
    assert.throws(
      () => Triangulation.calculatePoint({
        cameraMatrix: sampleCameraMatrix,
        normalizedPoint1: { x: 0.1, y: -0.05 },
        normalizedPoint2: { x: 0.05, y: -0.05 },
        baseline,
      }),
      /positive numeric horizontal baseline/
    );
  });
});

test("rejects near-zero and negative disparity", () => {
  assert.throws(
    () => Triangulation.calculatePoint({
      cameraMatrix: sampleCameraMatrix,
      normalizedPoint1: { x: 0.1, y: -0.05 },
      normalizedPoint2: { x: 0.0999, y: -0.05 },
      baseline: 100,
    }),
    /too close to zero/
  );
  assert.throws(
    () => Triangulation.calculatePoint({
      cameraMatrix: sampleCameraMatrix,
      normalizedPoint1: { x: 0.05, y: -0.05 },
      normalizedPoint2: { x: 0.1, y: -0.05 },
      baseline: 100,
    }),
    /disparity is negative/
  );
});

test("rejects inconsistent vertical correspondences and missing point coordinates", () => {
  assert.throws(
    () => Triangulation.calculatePoint({
      cameraMatrix: sampleCameraMatrix,
      normalizedPoint1: { x: 0.1, y: -0.05 },
      normalizedPoint2: { x: 0.05, y: 0 },
      baseline: 100,
    }),
    /inconsistent vertical positions/
  );
  assert.throws(
    () => Triangulation.calculatePoint({
      cameraMatrix: sampleCameraMatrix,
      normalizedPoint1: null,
      normalizedPoint2: { x: 0.05, y: -0.05 },
      baseline: 100,
    }),
    /coordinates are missing or invalid/
  );
});
