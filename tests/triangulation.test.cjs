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

test("calculates vertical-coordinate height and optional percent error from existing points", () => {
  const top = { X: 20, Y: -100, Z: 2000 };
  const bottom = { X: 22, Y: 100, Z: 2100 };

  const withoutActualHeight = Triangulation.calculateHeight({ top, bottom });
  assert.equal(withoutActualHeight.height, 200);
  assert.equal(withoutActualHeight.percentError, null);
  assert.equal(
    Triangulation.calculateHeight({ top, bottom, actualHeight: "" }).percentError,
    null
  );

  const comparison = Triangulation.calculateHeight({ top, bottom, actualHeight: 210 });
  assert.equal(comparison.height, 200);
  assert.equal(comparison.actualHeight, 210);
  assert.equal(comparison.absoluteDifference, 10);
  assert.ok(Math.abs(comparison.percentError - (10 / 210) * 100) < 1e-12);
});

test("rejects invalid actual height and incomplete 3D coordinates", () => {
  const top = { X: 20, Y: -100, Z: 2000 };
  const bottom = { X: 22, Y: 100, Z: 2100 };

  [0, -1, Number.NaN, "invalid"].forEach((actualHeight) => {
    assert.throws(
      () => Triangulation.calculateHeight({ top, bottom, actualHeight }),
      /valid actual object height/
    );
  });
  ["X", "Y", "Z"].forEach((coordinate) => {
    const incompleteTop = { ...top, [coordinate]: undefined };
    const nonnumericTop = { ...top, [coordinate]: "invalid" };
    [incompleteTop, nonnumericTop].forEach((invalidTop) => {
      assert.throws(
        () => Triangulation.calculateHeight({ top: invalidTop, bottom }),
        /finite X, Y, and Z coordinates/
      );
    });
  });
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
