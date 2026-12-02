"use strict";

const Triangulation = (() => {
  const MIN_MEANINGFUL_DISPARITY_PX = 0.5;
  const MAX_VERTICAL_DISPARITY_NORMALIZED = 0.02;

  function calculatePoint({ cameraMatrix, normalizedPoint1, normalizedPoint2, baseline }) {
    if (
      !Array.isArray(cameraMatrix) ||
      cameraMatrix.length !== 3 ||
      cameraMatrix.some((row) => !Array.isArray(row) || row.length !== 3)
    ) {
      throw new TypeError("The selected calibration profile has no valid 3 × 3 camera matrix.");
    }

    const fx = cameraMatrix[0][0];
    const fy = cameraMatrix[1][1];
    const cx = cameraMatrix[0][2];
    const cy = cameraMatrix[1][2];
    if (![fx, fy, cx, cy].every(Number.isFinite)) {
      throw new TypeError("The calibration profile must provide finite fx, fy, cx, and cy values.");
    }
    if (fx <= 0 || fy <= 0) {
      throw new RangeError("The calibration profile's fx and fy values must be positive and nonzero.");
    }

    if (typeof baseline !== "number" || !Number.isFinite(baseline) || baseline <= 0) {
      throw new RangeError("Enter a positive numeric horizontal baseline in the selected units.");
    }

    if (
      !normalizedPoint1 ||
      !normalizedPoint2 ||
      ![normalizedPoint1.x, normalizedPoint1.y, normalizedPoint2.x, normalizedPoint2.y]
        .every(Number.isFinite)
    ) {
      throw new TypeError("Distortion-corrected point coordinates are missing or invalid.");
    }

    // Calibration.undistortPixel has already removed lens distortion. Its normalized
    // camera coordinates have optical-center origin, +x right, and +y down. Project
    // both rays into Photo 1's pixel grid so disparity is comparable across compatible
    // image resolutions; do not apply the distortion model a second time.
    const u1 = fx * normalizedPoint1.x + cx;
    const v1 = fy * normalizedPoint1.y + cy;
    const u2 = fx * normalizedPoint2.x + cx;
    const v2 = fy * normalizedPoint2.y + cy;
    const disparity = u1 - u2;

    // Clicked points are stored at whole-pixel precision; sub-half-pixel disparity
    // cannot be meaningfully distinguished and would imply an unbounded depth.
    if (Math.abs(disparity) <= MIN_MEANINGFUL_DISPARITY_PX) {
      throw new RangeError("Horizontal disparity is zero or too close to zero (0.5 px or less). Check the corresponding points.");
    }
    if (disparity < 0) {
      throw new RangeError("Horizontal disparity is negative. Check that Photo 2 is to the right of Photo 1 and that the points correspond.");
    }
    // With horizontal-only motion and no rotation, corresponding rays should have
    // nearly equal normalized y; this loose bound catches gross mismatches, not all.
    if (Math.abs(normalizedPoint1.y - normalizedPoint2.y) > MAX_VERTICAL_DISPARITY_NORMALIZED) {
      throw new RangeError("The corresponding points have inconsistent vertical positions. Check the selections and camera orientation.");
    }

    const Z = (fx * baseline) / disparity;
    const X = ((u1 - cx) * Z) / fx;
    const Y = ((v1 - cy) * Z) / fy;
    if (![X, Y, Z].every(Number.isFinite)) {
      throw new RangeError("The selected points and baseline do not produce finite 3D coordinates.");
    }

    return { u1, v1, u2, v2, disparity, fx, fy, cx, cy, baseline, X, Y, Z };
  }

  function calculateHeight({ top, bottom, actualHeight = null }) {
    const pointHasFiniteCoordinates = (point) =>
      point &&
      ["X", "Y", "Z"].every((coordinate) =>
        typeof point[coordinate] === "number" && Number.isFinite(point[coordinate])
      );
    if (!pointHasFiniteCoordinates(top) || !pointHasFiniteCoordinates(bottom)) {
      throw new TypeError("Both triangulated points must contain finite X, Y, and Z coordinates.");
    }

    const height = Math.abs(top.Y - bottom.Y);
    if (!Number.isFinite(height)) {
      throw new RangeError("The triangulated points do not produce a finite height.");
    }

    if (actualHeight === null || actualHeight === "") {
      return { height, actualHeight: null, absoluteDifference: null, percentError: null };
    }
    if (typeof actualHeight !== "number" || !Number.isFinite(actualHeight) || actualHeight <= 0) {
      throw new RangeError("Enter a valid actual object height greater than zero.");
    }

    const absoluteDifference = Math.abs(height - actualHeight);
    const percentError = (absoluteDifference / actualHeight) * 100;
    if (!Number.isFinite(absoluteDifference) || !Number.isFinite(percentError)) {
      throw new RangeError("The height comparison does not produce finite results.");
    }

    return { height, actualHeight, absoluteDifference, percentError };
  }

  return { calculatePoint, calculateHeight };
})();

if (typeof window !== "undefined") {
  window.Triangulation = Triangulation;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = Triangulation;
}
