"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Calibration = require("../calibration.js");

const profileData = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "calibration-profiles.json"), "utf8")
);
const profiles = Calibration.validateProfiles(profileData.profiles);

test("keeps the original profiles and selects the shared 1.5 m calibration by default", () => {
  assert.deepEqual(
    profiles.map((profile) => profile.profile_id),
    [
      "iphone-xs-wide-0.5m-trial4",
      "iphone-xs-wide-1.5m-trial4",
      "iphone-xs-wide-3.0m-trial4",
      "iphone-xs-wide-1x-unified",
    ]
  );
  assert.deepEqual(profileData.selectable_profile_ids, ["iphone-xs-wide-1x-unified"]);
  assert.equal(profileData.default_profile_id, "iphone-xs-wide-1x-unified");
  assert.equal(profiles[3].display_name, "iPhone XS Wide 1x");
  assert.equal(profiles[3].source_profile_id, profiles[1].profile_id);
  assert.equal(profiles[3].image_width, profiles[1].image_width);
  assert.equal(profiles[3].image_height, profiles[1].image_height);
  assert.deepEqual(profiles[3].camera_matrix, profiles[1].camera_matrix);
  assert.deepEqual(profiles[3].distortion_coefficients, profiles[1].distortion_coefficients);
  profiles.forEach((profile) => {
    assert.equal(profile.camera_matrix.length, 3);
    assert.ok(profile.camera_matrix.every((row) => row.length === 3));
    assert.equal(profile.distortion_model, "opencv-radtan-5");
    assert.equal(profile.distortion_coefficients.length, 5);
    assert.equal(profile.status, "provisional");
  });
  assert.match(profiles[0].source_file, /without_IMG_6486/);
});

test("inverts OpenCV radial and tangential distortion for each profile", () => {
  profiles.forEach((profile) => {
    const expected = { x: 0.15, y: -0.12 };
    const distorted = Calibration.distortNormalizedPoint(
      expected.x,
      expected.y,
      profile.distortion_coefficients
    );
    const matrix = profile.camera_matrix;
    const distortedPixel = {
      x: matrix[0][0] * distorted.x + matrix[0][1] * distorted.y + matrix[0][2],
      y: matrix[1][0] * distorted.x + matrix[1][1] * distorted.y + matrix[1][2],
    };

    const corrected = Calibration.undistortPixel(
      distortedPixel,
      profile,
      profile.image_width,
      profile.image_height
    );
    assert.ok(Math.abs(corrected.normalized.x - expected.x) < 1e-10);
    assert.ok(Math.abs(corrected.normalized.y - expected.y) < 1e-10);
  });
});

test("converts browser display positions to the same original pixels at different preview sizes", () => {
  const sourcePoint = { x: 1008, y: 756 };
  const atHalfSize = Calibration.pointFromDisplay(
    10 + sourcePoint.x / 6.72,
    20 + sourcePoint.y / 6.72,
    { left: 10, top: 20, width: 600, height: 450 },
    4032,
    3024,
    false
  );
  const atFullSize = Calibration.pointFromDisplay(
    30 + sourcePoint.x / 3.36,
    40 + sourcePoint.y / 3.36,
    { left: 30, top: 40, width: 1200, height: 900 },
    4032,
    3024,
    false
  );

  assert.deepEqual(atHalfSize, sourcePoint);
  assert.deepEqual(atFullSize, sourcePoint);
});

test("converts points consistently when zoom and pan transform the displayed image", () => {
  const sourcePoint = { x: 1008, y: 756 };
  const atDefaultZoom = Calibration.pointFromDisplay(
    20 + sourcePoint.x / 3.36,
    30 + sourcePoint.y / 3.36,
    { left: 20, top: 30, width: 1200, height: 900 },
    4032,
    3024,
    false
  );
  const atZoomWithPan = Calibration.pointFromDisplay(
    -180 + sourcePoint.x / 1.68,
    75 + sourcePoint.y / 1.68,
    { left: -180, top: 75, width: 2400, height: 1800 },
    4032,
    3024,
    false
  );

  assert.deepEqual(atDefaultZoom, sourcePoint);
  assert.deepEqual(atZoomWithPan, sourcePoint);
});

test("scales only the intrinsic matrix for a same-aspect-ratio image", () => {
  const profile = profiles[0];
  const scaled = Calibration.cameraMatrixForImage(profile, 2016, 1512);

  assert.equal(scaled[0][0], profile.camera_matrix[0][0] / 2);
  assert.equal(scaled[0][2], profile.camera_matrix[0][2] / 2);
  assert.equal(scaled[1][1], profile.camera_matrix[1][1] / 2);
  assert.equal(scaled[1][2], profile.camera_matrix[1][2] / 2);

  const expected = { x: 0.1, y: -0.2 };
  const distorted = Calibration.distortNormalizedPoint(
    expected.x,
    expected.y,
    profile.distortion_coefficients
  );
  const point = {
    x: scaled[0][0] * distorted.x + scaled[0][2],
    y: scaled[1][1] * distorted.y + scaled[1][2],
  };
  const corrected = Calibration.undistortPixel(point, profile, 2016, 1512);
  assert.ok(Math.abs(corrected.normalized.x - expected.x) < 1e-10);
  assert.ok(Math.abs(corrected.normalized.y - expected.y) < 1e-10);
  assert.equal(Calibration.cameraMatrixForImage(profile, 3024, 4032), null);
});
