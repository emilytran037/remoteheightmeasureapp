"use strict";

const Calibration = (() => {
  function validateProfiles(profiles) {
    if (!Array.isArray(profiles) || profiles.length === 0) {
      throw new TypeError("Expected at least one calibration profile.");
    }

    const ids = new Set();
    profiles.forEach((profile) => {
      if (!profile.profile_id || ids.has(profile.profile_id)) {
        throw new TypeError("Calibration profile IDs must be present and unique.");
      }
      ids.add(profile.profile_id);

      if (
        !profile.profile_name ||
        !profile.display_name ||
        !profile.camera ||
        !profile.lens ||
        !profile.focus_distance_label ||
        profile.status !== "provisional" ||
        !Number.isFinite(profile.rms_reprojection_error) ||
        !Number.isInteger(profile.image_width) ||
        !Number.isInteger(profile.image_height) ||
        profile.image_width <= 0 ||
        profile.image_height <= 0 ||
        !Array.isArray(profile.camera_matrix) ||
        profile.camera_matrix.length !== 3 ||
        profile.camera_matrix.some((row) =>
          !Array.isArray(row) || row.length !== 3 || row.some((value) => !Number.isFinite(value))
        )
      ) {
        throw new TypeError(`Calibration profile "${profile.profile_id}" is incomplete.`);
      }

      if (
        profile.distortion_model !== "opencv-radtan-5" ||
        !Array.isArray(profile.distortion_coefficients) ||
        profile.distortion_coefficients.length !== 5 ||
        profile.distortion_coefficients.some((value) => !Number.isFinite(value))
      ) {
        throw new TypeError(`Calibration profile "${profile.profile_id}" has unsupported distortion coefficients.`);
      }
    });

    return profiles;
  }

  function cameraMatrixForImage(profile, imageWidth, imageHeight) {
    if (!profile || !Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth <= 0 || imageHeight <= 0) {
      return null;
    }

    const expectedAspectRatio = profile.image_width / profile.image_height;
    const imageAspectRatio = imageWidth / imageHeight;
    if (Math.abs(imageAspectRatio - expectedAspectRatio) > expectedAspectRatio * 1e-6) {
      return null;
    }

    const scaleX = imageWidth / profile.image_width;
    const scaleY = imageHeight / profile.image_height;
    return [
      profile.camera_matrix[0].map((value) => value * scaleX),
      profile.camera_matrix[1].map((value) => value * scaleY),
      [...profile.camera_matrix[2]],
    ];
  }

  function distortNormalizedPoint(x, y, coefficients) {
    const [k1, k2, p1, p2, k3] = coefficients;
    const radiusSquared = x * x + y * y;
    const radiusFourth = radiusSquared * radiusSquared;
    const radial =
      1 +
      k1 * radiusSquared +
      k2 * radiusFourth +
      k3 * radiusFourth * radiusSquared;

    return {
      x: x * radial + 2 * p1 * x * y + p2 * (radiusSquared + 2 * x * x),
      y: y * radial + p1 * (radiusSquared + 2 * y * y) + 2 * p2 * x * y,
    };
  }

  function distortionJacobian(x, y, coefficients) {
    const [k1, k2, p1, p2, k3] = coefficients;
    const radiusSquared = x * x + y * y;
    const radial =
      1 +
      k1 * radiusSquared +
      k2 * radiusSquared * radiusSquared +
      k3 * radiusSquared * radiusSquared * radiusSquared;
    const radialDerivative =
      k1 +
      2 * k2 * radiusSquared +
      3 * k3 * radiusSquared * radiusSquared;

    return [
      [
        radial + 2 * x * x * radialDerivative + 2 * p1 * y + 6 * p2 * x,
        2 * x * y * radialDerivative + 2 * p1 * x + 2 * p2 * y,
      ],
      [
        2 * x * y * radialDerivative + 2 * p1 * x + 2 * p2 * y,
        radial + 2 * y * y * radialDerivative + 6 * p1 * y + 2 * p2 * x,
      ],
    ];
  }

  function undistortPixel(point, profile, imageWidth, imageHeight) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new TypeError("The distorted image point must contain finite pixel coordinates.");
    }

    const matrix = cameraMatrixForImage(profile, imageWidth, imageHeight);
    if (!matrix) {
      throw new RangeError("The image dimensions are incompatible with this calibration profile.");
    }

    // Input pixels use the browser's EXIF-oriented, top-left-origin image frame.
    // Output normalized coordinates use the optical center as origin, +x right,
    // +y down, normalized by focal length; ideal pixel coordinates remain available too.
    // OpenCV's five coefficients are ordered k1, k2, p1, p2, k3.
    const [k1, k2, p1, p2, k3] = profile.distortion_coefficients;
    const determinant = matrix[0][0] * matrix[1][1] - matrix[0][1] * matrix[1][0];
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-15) {
      throw new RangeError("The calibration camera matrix is not invertible.");
    }

    const pixelX = point.x - matrix[0][2];
    const pixelY = point.y - matrix[1][2];
    const distortedX = (matrix[1][1] * pixelX - matrix[0][1] * pixelY) / determinant;
    const distortedY = (matrix[0][0] * pixelY - matrix[1][0] * pixelX) / determinant;
    let x = distortedX;
    let y = distortedY;

    // Invert OpenCV's k1,k2,p1,p2,k3 radial/tangential model in normalized
    // camera coordinates. Newton iterations solve forwardDistort(x,y)=(xd,yd).
    for (let iteration = 0; iteration < 50; iteration += 1) {
      const projected = distortNormalizedPoint(x, y, [k1, k2, p1, p2, k3]);
      const residualX = projected.x - distortedX;
      const residualY = projected.y - distortedY;
      if (Math.max(Math.abs(residualX), Math.abs(residualY)) < 1e-12) {
        break;
      }

      const jacobian = distortionJacobian(x, y, [k1, k2, p1, p2, k3]);
      const jacobianDeterminant =
        jacobian[0][0] * jacobian[1][1] - jacobian[0][1] * jacobian[1][0];
      if (!Number.isFinite(jacobianDeterminant) || Math.abs(jacobianDeterminant) < 1e-15) {
        throw new RangeError("Lens distortion inversion did not converge for this point.");
      }

      const stepX =
        (jacobian[1][1] * residualX - jacobian[0][1] * residualY) /
        jacobianDeterminant;
      const stepY =
        (jacobian[0][0] * residualY - jacobian[1][0] * residualX) /
        jacobianDeterminant;
      x -= stepX;
      y -= stepY;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new RangeError("Lens distortion inversion did not converge for this point.");
      }
    }

    const finalProjection = distortNormalizedPoint(x, y, profile.distortion_coefficients);
    if (
      Math.max(Math.abs(finalProjection.x - distortedX), Math.abs(finalProjection.y - distortedY)) >=
      1e-9
    ) {
      throw new RangeError("Lens distortion inversion did not converge for this point.");
    }

    return {
      normalized: { x, y },
      pixel: {
        x: matrix[0][0] * x + matrix[0][1] * y + matrix[0][2],
        y: matrix[1][0] * x + matrix[1][1] * y + matrix[1][2],
      },
    };
  }

  function pointFromDisplay(clientX, clientY, imageRect, imageWidth, imageHeight, clampToImage) {
    if (
      !imageRect ||
      !imageWidth ||
      !imageHeight ||
      !imageRect.width ||
      !imageRect.height
    ) {
      return null;
    }

    const scale = Math.min(imageRect.width / imageWidth, imageRect.height / imageHeight);
    const width = imageWidth * scale;
    const height = imageHeight * scale;
    const left = imageRect.left + (imageRect.width - width) / 2;
    const top = imageRect.top + (imageRect.height - height) / 2;
    let offsetX = clientX - left;
    let offsetY = clientY - top;

    if (!clampToImage && (offsetX < 0 || offsetY < 0 || offsetX >= width || offsetY >= height)) {
      return null;
    }

    offsetX = Math.max(0, Math.min(offsetX, width));
    offsetY = Math.max(0, Math.min(offsetY, height));
    return {
      x: Math.min(imageWidth - 1, Math.round(offsetX / scale)),
      y: Math.min(imageHeight - 1, Math.round(offsetY / scale)),
    };
  }

  return {
    validateProfiles,
    cameraMatrixForImage,
    distortNormalizedPoint,
    undistortPixel,
    pointFromDisplay,
  };
})();

if (typeof window !== "undefined") {
  window.Calibration = Calibration;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = Calibration;
}
