"use strict";

// Keep extra-photo controls in code for later re-enabling.
const MIN_PHOTOS = 2;
const MAX_PHOTOS = 4;

const photoList = document.querySelector("#photo-list");
const addPhotoButton = document.querySelector("#add-photo");
const photoCount = document.querySelector("#photo-count");
const unitsSelect = document.querySelector("#units");
const actualHeightInput = document.querySelector("#actual-height");
const errorMessage = document.querySelector("#error-message");
const calculatedHeight = document.querySelector("#calculated-height");
const calculatedUnit = document.querySelector("#calculated-unit");
const heightComparison = document.querySelector("#height-comparison");
const heightDifference = document.querySelector("#height-difference");
const percentError = document.querySelector("#percent-error");
const notice = document.querySelector("#notice");
const calibrationLoadStatus = document.querySelector("#calibration-load-status");
const calculatePointButton = document.querySelector("#calculate-point");
const triangulationMessage = document.querySelector("#triangulation-message");
const triangulationResult = document.querySelector("#triangulation-result");
const triangulationDetails = document.querySelector("#triangulation-details");
const photoDialog = document.querySelector("#photo-dialog");
const zoomedPhotoStage = document.querySelector("#zoomed-photo-stage");
const zoomedPhotoContent = document.querySelector("#zoomed-photo-content");
const zoomedPhoto = document.querySelector("#zoomed-photo");
const photoDialogCaption = document.querySelector("#photo-dialog-caption");
const zoomLevel = document.querySelector("#zoom-level");
const zoomInButton = document.querySelector("#zoom-in");
const zoomOutButton = document.querySelector("#zoom-out");
const zoomResetButton = document.querySelector("#zoom-reset");

let nextPhotoId = 1;
let defaultCalibrationProfileId = null;
let selectableCalibrationProfiles = [];
let calibrationProfiles = [];
const photos = Array.from({ length: MIN_PHOTOS }, () => createPhotoSlot());
let noticeTimeout;
let zoomedPhotoId = null;
let activePointDrag = null;
let currentUnits = unitsSelect.value;
let lastTriangulationResults = null;
const MIN_PHOTO_ZOOM = 1;
const MAX_PHOTO_ZOOM = 6;
const UNIT_TO_MILLIMETERS = { cm: 10, in: 25.4, mm: 1 };
const zoomPointers = new Map();
let photoZoomScale = MIN_PHOTO_ZOOM;
let photoZoomX = 0;
let photoZoomY = 0;
let zoomTapCandidate = null;
let zoomPointerMoved = false;

function createPhotoSlot() {
  return {
    id: nextPhotoId++,
    imageUrl: null,
    imageWidth: null,
    imageHeight: null,
    topPoint: null,
    bottomPoint: null,
    calibrationProfileId: defaultCalibrationProfileId,
    activePoint: "top",
    distanceFromPhoto1: "",
  };
}

function cameraIcon() {
  return `
    <span class="camera-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path d="M4 7.5h3l1.5-2h7l1.5 2h3v11H4v-11Z" />
        <circle cx="12" cy="13" r="3.5" />
      </svg>
    </span>`;
}

function renderPointMarker(photo, type) {
  const point = photo[`${type}Point`];
  if (!point || !photo.imageWidth || !photo.imageHeight) {
    return "";
  }

  const label = type === "top" ? "Top" : "Bottom";

  return `<button class="point-marker point-marker-${type}" type="button" data-photo-id="${photo.id}" data-point-marker="${type}" aria-label="${label} point, ${point.x} pixels from the left and ${point.y} pixels from the top"></button>`;
}

function positionPointMarkers(photo, stage) {
  const image = stage?.querySelector("img");
  if (!image || !photo.imageWidth || !photo.imageHeight) {
    return;
  }

  const imageRect = image.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const scale = Math.min(imageRect.width / photo.imageWidth, imageRect.height / photo.imageHeight);
  if (!scale || !stageRect.width || !stageRect.height) {
    return;
  }

  const contentWidth = photo.imageWidth * scale;
  const contentHeight = photo.imageHeight * scale;
  const offsetX = (imageRect.width - contentWidth) / 2;
  const offsetY = (imageRect.height - contentHeight) / 2;

  ["top", "bottom"].forEach((type) => {
    const point = photo[`${type}Point`];
    const marker = stage.querySelector(`[data-point-marker="${type}"]`);
    if (!point || !marker) {
      return;
    }

    marker.style.left = `${((imageRect.left - stageRect.left + offsetX + point.x * scale) / stageRect.width) * 100}%`;
    marker.style.top = `${((imageRect.top - stageRect.top + offsetY + point.y * scale) / stageRect.height) * 100}%`;
  });
}

function renderZoomPhotoMarkers() {
  const photo = photos.find((item) => item.id === zoomedPhotoId);
  if (!photo || !photoDialog.open) {
    return;
  }

  zoomedPhotoContent.querySelectorAll(".point-marker").forEach((marker) => marker.remove());
  zoomedPhotoContent.insertAdjacentHTML("beforeend", `${renderPointMarker(photo, "top")}${renderPointMarker(photo, "bottom")}`);
  positionPointMarkers(photo, zoomedPhotoContent);
  updateZoomPointSelectors(photo);
}

function updateZoomPointSelectors(photo) {
  document.querySelectorAll(".zoom-point-selector").forEach((button) => {
    const isActive = button.dataset.zoomSelectPoint === photo.activePoint;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}

function constrainPhotoZoomOffsets() {
  const maxOffsetX = zoomedPhotoStage.clientWidth * (1 - photoZoomScale);
  const maxOffsetY = zoomedPhotoStage.clientHeight * (1 - photoZoomScale);
  photoZoomX = Math.max(maxOffsetX, Math.min(0, photoZoomX));
  photoZoomY = Math.max(maxOffsetY, Math.min(0, photoZoomY));
}

function applyPhotoZoom() {
  constrainPhotoZoomOffsets();
  zoomedPhotoContent.style.transform =
    `translate(${photoZoomX}px, ${photoZoomY}px) scale(${photoZoomScale})`;
  zoomedPhotoStage.classList.toggle("is-zoomed", photoZoomScale > MIN_PHOTO_ZOOM);
  zoomLevel.value = `${Math.round(photoZoomScale * 100)}%`;
  zoomOutButton.disabled = photoZoomScale <= MIN_PHOTO_ZOOM;
  zoomInButton.disabled = photoZoomScale >= MAX_PHOTO_ZOOM;
}

function setPhotoZoom(scale, anchorX, anchorY, panX, panY) {
  const stageWidth = zoomedPhotoStage.clientWidth;
  const stageHeight = zoomedPhotoStage.clientHeight;
  const centerX = anchorX ?? stageWidth / 2;
  const centerY = anchorY ?? stageHeight / 2;
  const nextScale = Math.max(MIN_PHOTO_ZOOM, Math.min(MAX_PHOTO_ZOOM, scale));
  const scaleRatio = nextScale / photoZoomScale;

  photoZoomX = centerX - (centerX - photoZoomX) * scaleRatio + (panX || 0);
  photoZoomY = centerY - (centerY - photoZoomY) * scaleRatio + (panY || 0);
  photoZoomScale = nextScale;
  applyPhotoZoom();
}

function resetPhotoZoom() {
  photoZoomScale = MIN_PHOTO_ZOOM;
  photoZoomX = 0;
  photoZoomY = 0;
  applyPhotoZoom();
}

function placePhotoPoint(photo, image, clientX, clientY) {
  if (!photo || !image || !photo.imageWidth || !photo.imageHeight) {
    return false;
  }

  const point = pointAtPointer(photo, image, clientX, clientY, false);
  if (!point) {
    return false;
  }

  photo[`${photo.activePoint}Point`] = point;
  refreshCorrectedPoints(photo);
  if (photo.activePoint === "top" && !photo.bottomPoint) {
    photo.activePoint = "bottom";
  }
  renderPhotoCards();
  return true;
}

function handleZoomPointerDown(event) {
  if (event.target instanceof Element && event.target.closest(".point-marker")) {
    return;
  }

  if (event.button !== 0) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  const pointer = {
    x: event.clientX,
    y: event.clientY,
    startX: event.clientX,
    startY: event.clientY,
  };
  zoomPointers.set(event.pointerId, pointer);
  zoomedPhotoStage.setPointerCapture(event.pointerId);

  if (zoomPointers.size === 1) {
    zoomTapCandidate = { pointerId: event.pointerId };
    zoomPointerMoved = false;
  } else {
    zoomTapCandidate = null;
    zoomPointerMoved = true;
  }

  event.preventDefault();
  event.stopPropagation();
}

function handleZoomPointerMove(event) {
  const pointer = zoomPointers.get(event.pointerId);
  if (!pointer) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();

  if (zoomPointers.size >= 2) {
    const activePointers = Array.from(zoomPointers.entries()).slice(0, 2);
    if (!activePointers.some(([pointerId]) => pointerId === event.pointerId)) {
      return;
    }

    const [firstBefore, secondBefore] = activePointers.map(([, position]) => position);
    const centerBefore = {
      x: (firstBefore.x + secondBefore.x) / 2,
      y: (firstBefore.y + secondBefore.y) / 2,
    };
    const distanceBefore = Math.hypot(firstBefore.x - secondBefore.x, firstBefore.y - secondBefore.y);
    zoomPointers.set(event.pointerId, { ...pointer, x: event.clientX, y: event.clientY });
    const [firstAfter, secondAfter] = activePointers.map(([pointerId, position]) =>
      pointerId === event.pointerId ? zoomPointers.get(pointerId) : position
    );
    const centerAfter = {
      x: (firstAfter.x + secondAfter.x) / 2,
      y: (firstAfter.y + secondAfter.y) / 2,
    };
    const distanceAfter = Math.hypot(firstAfter.x - secondAfter.x, firstAfter.y - secondAfter.y);
    const stageRect = zoomedPhotoStage.getBoundingClientRect();

    zoomTapCandidate = null;
    zoomPointerMoved = true;
    if (distanceBefore > 0) {
      setPhotoZoom(
        photoZoomScale * (distanceAfter / distanceBefore),
        centerBefore.x - stageRect.left,
        centerBefore.y - stageRect.top,
        centerAfter.x - centerBefore.x,
        centerAfter.y - centerBefore.y
      );
    }
    return;
  }

  const deltaX = event.clientX - pointer.x;
  const deltaY = event.clientY - pointer.y;
  const movedX = event.clientX - pointer.startX;
  const movedY = event.clientY - pointer.startY;
  zoomPointers.set(event.pointerId, { ...pointer, x: event.clientX, y: event.clientY });

  if (Math.hypot(movedX, movedY) > 4) {
    zoomTapCandidate = null;
    zoomPointerMoved = true;
    if (photoZoomScale > MIN_PHOTO_ZOOM) {
      photoZoomX += deltaX;
      photoZoomY += deltaY;
      zoomedPhotoStage.classList.add("is-panning");
      applyPhotoZoom();
    }
  }
}

function finishZoomPointer(event, allowTap) {
  if (!zoomPointers.has(event.pointerId)) {
    return;
  }

  const shouldPlacePoint =
    allowTap &&
    zoomPointers.size === 1 &&
    zoomTapCandidate?.pointerId === event.pointerId &&
    !zoomPointerMoved;
  zoomPointers.delete(event.pointerId);
  event.preventDefault();
  event.stopPropagation();

  if (shouldPlacePoint) {
    const photo = photos.find((item) => item.id === zoomedPhotoId);
    placePhotoPoint(photo, zoomedPhotoStage.querySelector("img"), event.clientX, event.clientY);
  }

  if (zoomPointers.size === 0) {
    zoomTapCandidate = null;
    zoomPointerMoved = false;
    zoomedPhotoStage.classList.remove("is-panning");
  }
}

function pointAtPointer(photo, image, clientX, clientY, clampToImage) {
  return Calibration.pointFromDisplay(
    clientX,
    clientY,
    image.getBoundingClientRect(),
    photo.imageWidth,
    photo.imageHeight,
    clampToImage
  );
}

function getCalibrationProfile(photo) {
  return calibrationProfiles.find((profile) => profile.profile_id === photo.calibrationProfileId) ?? null;
}

function refreshCorrectedPoints(photo) {
  const profile = getCalibrationProfile(photo);
  photo.calibrationError = null;

  ["topPoint", "bottomPoint"].forEach((key) => {
    const point = photo[key];
    if (!point) {
      return;
    }

    point.undistortedCameraCoordinates = null;
    if (!profile || !photo.imageWidth || !photo.imageHeight) {
      return;
    }

    if (!Calibration.cameraMatrixForImage(profile, photo.imageWidth, photo.imageHeight)) {
      return;
    }

    try {
      point.undistortedCameraCoordinates = {
        profileId: profile.profile_id,
        ...Calibration.undistortPixel(point, profile, photo.imageWidth, photo.imageHeight),
      };
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      photo.calibrationError = error.message;
    }
  });
}

function renderCalibrationControls(photo) {
  const profile = getCalibrationProfile(photo);
  const matrix = profile && photo.imageWidth && photo.imageHeight
    ? Calibration.cameraMatrixForImage(profile, photo.imageWidth, photo.imageHeight)
    : null;
  let status = "Optional: choose the focus setting used for this photo.";

  if (profile && !photo.imageWidth) {
    status = `${profile.display_name}. Reading oriented image dimensions…`;
  } else if (profile && !matrix) {
    status = `${profile.display_name}. Warning: this image (${photo.imageWidth} × ${photo.imageHeight}) has an incompatible aspect ratio; corrected coordinates are unavailable.`;
  } else if (profile) {
    const resolutionNote =
      photo.imageWidth === profile.image_width && photo.imageHeight === profile.image_height
        ? `Using ${photo.imageWidth} × ${photo.imageHeight} calibration dimensions.`
        : `Intrinsic matrix scaled for ${photo.imageWidth} × ${photo.imageHeight}; distortion coefficients are unchanged.`;
    status = `${profile.display_name}. ${resolutionNote}`;
  }

  if (photo.calibrationError) {
    status += ` Correction unavailable: ${photo.calibrationError}`;
  }

  return `
    <div class="calibration-control">
      <label class="calibration-field" for="calibration-${photo.id}">
        Camera calibration
        <select id="calibration-${photo.id}" class="calibration-select" data-calibration-profile="${photo.id}"${selectableCalibrationProfiles.length ? "" : " disabled"}>
          <option value="">No profile selected</option>
          ${selectableCalibrationProfiles.map((item) => `<option value="${item.profile_id}"${item.profile_id === photo.calibrationProfileId ? " selected" : ""}>${item.display_name}</option>`).join("")}
        </select>
      </label>
      <p class="calibration-status${profile && !matrix ? " is-warning" : ""}" data-calibration-status="${photo.id}">${status}</p>
    </div>`;
}

function updatePhotoMarkerPositions(photo) {
  document.querySelectorAll(`.point-marker[data-photo-id="${photo.id}"]`).forEach((marker) => {
    positionPointMarkers(
      photo,
      marker.closest(".zoomed-photo-content") ?? marker.closest("[data-point-stage]")
    );
  });
}

function selectPhotoPoint(photoId, type) {
  const photo = photos.find((item) => item.id === photoId);
  if (photo) {
    photo.activePoint = type;
    renderPhotoCards();
  }
}

function openPhotoZoom(photo) {
  zoomedPhotoId = photo.id;
  zoomedPhotoStage.dataset.pointStage = photo.id;
  zoomedPhoto.src = photo.imageUrl;
  zoomedPhoto.alt = `Photo ${photos.indexOf(photo) + 1}`;
  photoDialogCaption.textContent = `Photo ${photos.indexOf(photo) + 1}`;
  zoomPointers.clear();
  zoomTapCandidate = null;
  zoomPointerMoved = false;
  resetPhotoZoom();
  photoDialog.showModal();
  renderZoomPhotoMarkers();
}

function renderPhotoPointControls(photo, position) {
  if (!photo.imageUrl) {
    return "";
  }

  const pointsReady = Boolean(photo.imageWidth && photo.imageHeight);
  const selectedCount = Number(Boolean(photo.topPoint)) + Number(Boolean(photo.bottomPoint));
  const pointStatus = `${selectedCount} of 2 points selected`;
  const activeLabel = photo.activePoint === "top" ? "Top point" : "Bottom point";

  return `
    <div class="point-selection">
      <div class="point-selectors" role="group" aria-label="Select a point for Photo ${position}">
        <div class="point-row">
          <button class="point-selector point-selector-top${photo.activePoint === "top" ? " is-active" : ""}" type="button" data-photo-id="${photo.id}" data-select-point="top" aria-pressed="${photo.activePoint === "top"}"${pointsReady ? "" : " disabled"}>
            <span class="point-selector-name"><span class="point-color-swatch point-color-swatch-top"></span>Top</span>
            <strong>${photo.topPoint ? "Selected" : "Missing"}</strong>
          </button>
          <button class="delete-point-button" type="button" data-photo-id="${photo.id}" data-delete-point="top" aria-label="Delete top point from Photo ${position}"${photo.topPoint ? "" : " disabled"}>Delete</button>
        </div>
        <div class="point-row">
          <button class="point-selector point-selector-bottom${photo.activePoint === "bottom" ? " is-active" : ""}" type="button" data-photo-id="${photo.id}" data-select-point="bottom" aria-pressed="${photo.activePoint === "bottom"}"${pointsReady ? "" : " disabled"}>
            <span class="point-selector-name"><span class="point-color-swatch point-color-swatch-bottom"></span>Bottom</span>
            <strong>${photo.bottomPoint ? "Selected" : "Missing"}</strong>
          </button>
          <button class="delete-point-button" type="button" data-photo-id="${photo.id}" data-delete-point="bottom" aria-label="Delete bottom point from Photo ${position}"${photo.bottomPoint ? "" : " disabled"}>Delete</button>
        </div>
      </div>
      <p class="active-point">${pointsReady ? `Currently selecting: ${activeLabel}. Tap or click the photo to place or move it.` : "Preparing the photo for point selection…"}</p>
      <div class="point-progress"><span>${pointStatus}</span></div>
    </div>`;
}

function renderPhotoCards() {
  clearTriangulationResults();
  photoList.innerHTML = "";

  photos.forEach((photo, index) => {
    const position = index + 1;
    if (position === 1) {
      photo.distanceFromPhoto1 = "0";
    }

    const card = document.createElement("article");
    card.className = "photo-card";
    card.innerHTML = `
      <div class="photo-card-header">
        <h3 class="photo-title">
          <span class="photo-badge">${position}</span>
          Photo ${position}
        </h3>
        <button class="remove-photo" type="button" data-remove-position="${photo.id}" aria-label="Remove Photo ${position} position"${photos.length <= MIN_PHOTOS ? " hidden" : ""}>
          Remove
        </button>
      </div>
      ${
        photo.imageUrl
          ? `<div class="photo-stage" data-point-stage="${photo.id}">
              <img src="${photo.imageUrl}" data-photo-image="${photo.id}" alt="Photo ${position}" draggable="false">
              ${renderPointMarker(photo, "top")}
              ${renderPointMarker(photo, "bottom")}
              <button class="zoom-label" type="button" data-zoom-photo="${photo.id}" aria-label="Zoom in on Photo ${position}">Tap to zoom</button>
            </div>
            <div class="photo-controls">
              <button class="photo-control-button" type="button" data-select-photo="${photo.id}">Replace</button>
              <button class="photo-control-button delete-photo" type="button" data-delete-photo="${photo.id}">Delete</button>
            </div>`
          : `<button class="capture-placeholder" type="button" data-select-photo="${photo.id}">
              ${cameraIcon()}
              <span class="capture-copy">
                <strong>Choose photo</strong>
                <span>From this device</span>
              </span>
            </button>`
      }
      <input class="photo-input" id="photo-file-${photo.id}" type="file" accept="image/*" aria-label="Choose image for Photo ${position}">
      <div class="photo-position-info">
        ${photo.imageUrl ? renderCalibrationControls(photo) : ""}
        ${
          position === 1
            ? `<div class="baseline-note">Leftmost photo · Starting position</div>`
            : `<label class="distance-field" for="distance-${position}">
              ${position === 2 ? "Horizontal baseline distance (Photo 1 to Photo 2)" : "Distance from Photo 1"}
              <span class="distance-input-wrap">
                <input class="distance-input" id="distance-${position}" name="distance-${position}" data-distance-input="${photo.id}" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 15">
                <span class="distance-unit">${unitsSelect.value}</span>
              </span>
              </label>`
        }
      </div>
      ${photo.imageUrl ? renderPhotoPointControls(photo, position) : ""}`;
    photoList.append(card);
    positionPointMarkers(photo, card.querySelector(".photo-stage"));
    const distanceInput = card.querySelector(".distance-input");
    if (distanceInput) {
      distanceInput.value = photo.distanceFromPhoto1;
    }
  });

  photoCount.textContent = `${photos.length} photo positions`;
  addPhotoButton.disabled = photos.length >= MAX_PHOTOS;
  updateUnits();
  updatePointSelectionSummary();
  renderZoomPhotoMarkers();
}

function updatePointSelectionSummary() {
  const summary = document.querySelector("#point-selection-summary");
  const uploadedPhotos = photos.filter((photo) => photo.imageUrl);
  const completedPhotos = uploadedPhotos.filter((photo) => photo.topPoint && photo.bottomPoint);
  const isComplete = uploadedPhotos.length === MIN_PHOTOS && completedPhotos.length === uploadedPhotos.length;

  summary.classList.toggle("is-complete", isComplete);
  if (uploadedPhotos.length !== MIN_PHOTOS) {
    summary.textContent = `Upload ${MIN_PHOTOS} photos to continue (${uploadedPhotos.length} of ${MIN_PHOTOS} uploaded).`;
  } else if (isComplete) {
    summary.textContent = "Point selection complete for both photos.";
  } else {
    summary.textContent = `${completedPhotos.length} of ${MIN_PHOTOS} photos have both points selected.`;
  }
}

function getPhotoMeasurementData() {
  return photos
    .map((photo, index) => ({ photo, position: index + 1 }))
    .filter(({ photo }) => photo.imageUrl)
    .map(({ photo, position }) => ({
      id: photo.id,
      position,
      imageWidth: photo.imageWidth,
      imageHeight: photo.imageHeight,
      calibrationProfileId: photo.calibrationProfileId,
      calibrationProfileName: getCalibrationProfile(photo)?.display_name ?? null,
      calibrationCompatible: Boolean(
        getCalibrationProfile(photo) &&
        Calibration.cameraMatrixForImage(getCalibrationProfile(photo), photo.imageWidth, photo.imageHeight)
      ),
      topPoint: copyPoint(photo.topPoint),
      bottomPoint: copyPoint(photo.bottomPoint),
      distanceFromPhoto1: position === 1
        ? 0
        : photo.distanceFromPhoto1 === "" ? null : Number(photo.distanceFromPhoto1),
    }));
}

function copyPoint(point) {
  if (!point) {
    return null;
  }

  return {
    x: point.x,
    y: point.y,
    undistortedCameraCoordinates: point.undistortedCameraCoordinates
      ? {
          profileId: point.undistortedCameraCoordinates.profileId,
          normalized: { ...point.undistortedCameraCoordinates.normalized },
          pixel: { ...point.undistortedCameraCoordinates.pixel },
        }
      : null,
  };
}

function clearTriangulationResults() {
  lastTriangulationResults = null;
  triangulationMessage.hidden = true;
  triangulationMessage.textContent = "";
  triangulationDetails.hidden = true;
  triangulationDetails.open = false;
  triangulationResult.hidden = true;
  triangulationResult.replaceChildren();
  calculatedHeight.textContent = "—";
  calculatedUnit.textContent = unitsSelect.value;
  heightComparison.hidden = true;
  heightDifference.textContent = "";
  percentError.textContent = "";
  updateActualHeightMessage();
}

function getTriangulationInputs() {
  const units = unitsSelect.value;
  if (!UNIT_TO_MILLIMETERS[units]) {
    return { error: "Select a supported unit (cm, in, or mm) before calculating." };
  }

  const photoData = getPhotoMeasurementData();
  if (photoData.length !== MIN_PHOTOS) {
    return { error: `Upload exactly ${MIN_PHOTOS} photos before calculating height.` };
  }

  const first = photoData.find((photo) => photo.position === 1);
  const second = photoData.find((photo) => photo.position === 2);
  if (!first || !second) {
    return { error: "Upload photos in both the Photo 1 and Photo 2 positions to calculate a 3D point." };
  }

  for (const [position, photo] of [[1, first], [2, second]]) {
    for (const type of ["top", "bottom"]) {
      if (!photo[`${type}Point`]) {
        return { error: `Select the ${type} point in Photo ${position}.` };
      }
    }
  }

  if (!first.calibrationProfileId || !second.calibrationProfileId) {
    return { error: "Select a calibration profile for both Photo 1 and Photo 2." };
  }
  if (first.calibrationProfileId !== second.calibrationProfileId) {
    return { error: "Photo 1 and Photo 2 must use the same calibration profile for this two-photo model." };
  }

  const profile = calibrationProfiles.find((item) => item.profile_id === first.calibrationProfileId);
  if (!profile) {
    return { error: "The selected calibration profile is unavailable. Check that the profile data loaded correctly." };
  }

  if (!first.imageWidth || !first.imageHeight || !second.imageWidth || !second.imageHeight) {
    return { error: "Wait for both photos to finish loading before calculating." };
  }

  const cameraMatrix = Calibration.cameraMatrixForImage(profile, first.imageWidth, first.imageHeight);
  const secondCameraMatrix = Calibration.cameraMatrixForImage(profile, second.imageWidth, second.imageHeight);
  if (!cameraMatrix || !secondCameraMatrix) {
    return { error: "One or both photo resolutions are incompatible with this calibration profile." };
  }

  for (const [position, photo] of [[1, first], [2, second]]) {
    for (const type of ["top", "bottom"]) {
      const corrected = photo[`${type}Point`].undistortedCameraCoordinates;
      if (!corrected || corrected.profileId !== profile.profile_id || !corrected.normalized) {
        return {
          error: `Distortion-corrected ${type} coordinates are unavailable for Photo ${position}. Check its profile and image compatibility.`,
        };
      }
    }
    if (photo.topPoint.y >= photo.bottomPoint.y) {
      return { error: `The top and bottom selections appear reversed or overlapping in Photo ${position}.` };
    }
  }

  return {
    first,
    second,
    profile,
    cameraMatrix,
    baseline: second.distanceFromPhoto1,
    units,
  };
}

function makeResultLine(label, value) {
  const line = document.createElement("p");
  const labelElement = document.createElement("strong");
  labelElement.textContent = `${label}: `;
  const valueElement = document.createElement("span");
  valueElement.textContent = value;
  line.append(labelElement, valueElement);
  return line;
}

function formatTriangulationNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function renderTriangulationResults(inputs, top, bottom) {
  const { first, second, profile } = inputs;
  const unit = inputs.units;
  const results = document.createDocumentFragment();
  const profileLine = document.createElement("p");
  profileLine.className = "triangulation-profile";
  profileLine.textContent = `Calibration profile: ${profile.display_name}`;
  results.append(profileLine);

  [["Top point", first.topPoint, second.topPoint, top], ["Bottom point", first.bottomPoint, second.bottomPoint, bottom]]
    .forEach(([title, firstPoint, secondPoint, calculation]) => {
      const card = document.createElement("section");
      card.className = "triangulation-point";
      const heading = document.createElement("h4");
      heading.textContent = title;
      card.append(heading);
      card.append(
        makeResultLine("Photo 1 original pixels", `(${firstPoint.x}, ${firstPoint.y}) px`),
        makeResultLine("Photo 2 original pixels", `(${secondPoint.x}, ${secondPoint.y}) px`),
        makeResultLine(
          "Corrected horizontal disparity (Photo 1 pixel scale)",
          `${formatTriangulationNumber(calculation.disparity)} px`
        ),
        makeResultLine("X", `${formatTriangulationNumber(calculation.X)} ${unit}`),
        makeResultLine("Y", `${formatTriangulationNumber(calculation.Y)} ${unit}`),
        makeResultLine("Z / depth", `${formatTriangulationNumber(calculation.Z)} ${unit}`)
      );
      results.append(card);
    });

  triangulationResult.replaceChildren(results);
  triangulationResult.hidden = false;
  triangulationDetails.hidden = false;
  triangulationDetails.open = false;
}

function calculateTriangulatedPoints() {
  clearTriangulationResults();
  const inputs = getTriangulationInputs();
  if (inputs.error) {
    triangulationMessage.textContent = inputs.error;
    triangulationMessage.hidden = false;
    return;
  }

  try {
    const calculate = (firstPoint, secondPoint) => Triangulation.calculatePoint({
      cameraMatrix: inputs.cameraMatrix,
      normalizedPoint1: firstPoint.undistortedCameraCoordinates.normalized,
      normalizedPoint2: secondPoint.undistortedCameraCoordinates.normalized,
      baseline: inputs.baseline,
    });
    const top = calculate(inputs.first.topPoint, inputs.second.topPoint);
    const bottom = calculate(inputs.first.bottomPoint, inputs.second.bottomPoint);
    lastTriangulationResults = { top, bottom, units: inputs.units };
    renderTriangulationResults(inputs, top, bottom);
    updateActualHeightMessage();
  } catch (error) {
    if (!(error instanceof RangeError) && !(error instanceof TypeError)) {
      throw error;
    }
    triangulationMessage.textContent = error.message;
    triangulationMessage.hidden = false;
  }
}

function showNotice(message) {
  window.clearTimeout(noticeTimeout);
  notice.textContent = message;
  notice.classList.add("is-visible");
  noticeTimeout = window.setTimeout(() => {
    notice.classList.remove("is-visible");
  }, 3200);
}

window.getPhotoMeasurementData = getPhotoMeasurementData;

function updateUnits() {
  const unit = unitsSelect.value;
  calculatedUnit.textContent = unit;
  document.querySelector("#actual-unit").textContent = unit;
  document.querySelectorAll(".distance-unit").forEach((label) => {
    label.textContent = unit;
  });
}

function handleUnitsChange() {
  const nextUnit = unitsSelect.value;
  const sourceScale = UNIT_TO_MILLIMETERS[currentUnits];
  const targetScale = UNIT_TO_MILLIMETERS[nextUnit];

  if (sourceScale && targetScale && nextUnit !== currentUnits) {
    const conversionFactor = sourceScale / targetScale;
    photos.forEach((photo) => {
      if (photo.distanceFromPhoto1 !== "") {
        const distance = Number(photo.distanceFromPhoto1);
        if (Number.isFinite(distance)) {
          photo.distanceFromPhoto1 = String(distance * conversionFactor);
        }
      }

      const input = photoList.querySelector(`[data-distance-input="${photo.id}"]`);
      if (input) {
        input.value = photo.distanceFromPhoto1;
      }
    });

    const actualHeightValue = actualHeightInput.value.trim();
    if (actualHeightValue !== "" && Number.isFinite(Number(actualHeightValue))) {
      actualHeightInput.value = String(Number(actualHeightValue) * conversionFactor);
    }
    currentUnits = nextUnit;
  }

  updateUnits();
  clearTriangulationResults();
}

function updateActualHeightMessage() {
  errorMessage.classList.remove("is-error");
  heightComparison.hidden = true;

  const value = actualHeightInput.value.trim();
  const hasActualHeight = value !== "";
  const parsedActualHeight = hasActualHeight ? Number(value) : null;
  const actualHeightIsInvalid =
    actualHeightInput.validity.badInput ||
    (hasActualHeight && (!Number.isFinite(parsedActualHeight) || parsedActualHeight <= 0));

  if (!UNIT_TO_MILLIMETERS[unitsSelect.value]) {
    calculatedHeight.textContent = "—";
    errorMessage.textContent = "Select a supported unit (cm, in, or mm).";
    errorMessage.classList.add("is-error");
    return;
  }

  if (!lastTriangulationResults) {
    calculatedHeight.textContent = "—";
    calculatedUnit.textContent = unitsSelect.value;
    if (actualHeightIsInvalid) {
      errorMessage.textContent = "Enter a valid actual object height greater than zero.";
      errorMessage.classList.add("is-error");
    } else if (hasActualHeight) {
      errorMessage.textContent = "Calculate both 3D points before comparing with the actual height.";
    } else {
      errorMessage.textContent = "";
    }
    return;
  }

  if (lastTriangulationResults.units !== unitsSelect.value) {
    calculatedHeight.textContent = "—";
    errorMessage.textContent = "The selected units do not match the triangulation results. Recalculate both points.";
    errorMessage.classList.add("is-error");
    return;
  }

  let comparison;
  try {
    comparison = Triangulation.calculateHeight({
      top: lastTriangulationResults.top,
      bottom: lastTriangulationResults.bottom,
      actualHeight: actualHeightIsInvalid ? null : parsedActualHeight,
    });
  } catch (error) {
    if (!(error instanceof RangeError) && !(error instanceof TypeError)) {
      throw error;
    }
    calculatedHeight.textContent = "—";
    errorMessage.textContent = error.message;
    errorMessage.classList.add("is-error");
    return;
  }

  calculatedHeight.textContent = formatTriangulationNumber(comparison.height);
  calculatedUnit.textContent = lastTriangulationResults.units;

  if (actualHeightIsInvalid) {
    errorMessage.textContent = "Enter a valid actual object height greater than zero.";
    errorMessage.classList.add("is-error");
    return;
  }

  if (!hasActualHeight) {
    errorMessage.textContent = "";
    return;
  }

  heightDifference.textContent =
    `${formatTriangulationNumber(comparison.absoluteDifference)} ${lastTriangulationResults.units}`;
  percentError.textContent = `${formatTriangulationNumber(comparison.percentError)}%`;
  heightComparison.hidden = false;
  errorMessage.textContent = "";
}

  zoomedPhotoStage.addEventListener("pointerdown", handleZoomPointerDown);
  zoomedPhotoStage.addEventListener("pointermove", handleZoomPointerMove);
  zoomedPhotoStage.addEventListener("pointerup", (event) => finishZoomPointer(event, true));
  zoomedPhotoStage.addEventListener("pointercancel", (event) => finishZoomPointer(event, false));
  zoomedPhotoStage.addEventListener("wheel", (event) => {
    const stageRect = zoomedPhotoStage.getBoundingClientRect();
    const scaleFactor = Math.exp(-event.deltaY * 0.0015);
    setPhotoZoom(
      photoZoomScale * scaleFactor,
      event.clientX - stageRect.left,
      event.clientY - stageRect.top
    );
    event.preventDefault();
  }, { passive: false });

  zoomInButton.addEventListener("click", () => {
    setPhotoZoom(photoZoomScale * 1.25);
  });

  zoomOutButton.addEventListener("click", () => {
    setPhotoZoom(photoZoomScale / 1.25);
  });

  zoomResetButton.addEventListener("click", resetPhotoZoom);

document.addEventListener("pointerdown", (event) => {
  if (!(event.target instanceof Element)) {
    return;
  }

  const stage = event.target.closest("[data-point-stage]");
  if (!stage) {
    return;
  }

  const photoId = Number(stage.dataset.pointStage);
  const photo = photos.find((item) => item.id === photoId);
  const marker = event.target.closest(".point-marker");
  if (marker && photo) {
    const type = marker.dataset.pointMarker;
    photo.activePoint = type;
    activePointDrag = {
      photo,
      type,
      pointerId: event.pointerId,
      image: stage.querySelector("img"),
    };
    stage.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }

  if (event.target.closest("button")) {
    return;
  }

  const image = stage.querySelector("img");
  placePhotoPoint(photo, image, event.clientX, event.clientY);
});

document.addEventListener("pointermove", (event) => {
  if (!activePointDrag || event.pointerId !== activePointDrag.pointerId) {
    return;
  }

  const { photo, type, image } = activePointDrag;
  const point = pointAtPointer(photo, image, event.clientX, event.clientY, true);
  if (!point) {
    return;
  }

  const previousPoint = photo[`${type}Point`];
  if (
    lastTriangulationResults &&
    previousPoint &&
    (previousPoint.x !== point.x || previousPoint.y !== point.y)
  ) {
    clearTriangulationResults();
  }
  photo[`${type}Point`] = point;
  refreshCorrectedPoints(photo);
  updatePhotoMarkerPositions(photo);
});

function finishPointDrag(event) {
  if (!activePointDrag || event.pointerId !== activePointDrag.pointerId) {
    return;
  }

  activePointDrag = null;
  renderPhotoCards();
}

document.addEventListener("pointerup", finishPointDrag);
document.addEventListener("pointercancel", finishPointDrag);

photoList.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target.closest("button") : null;
  if (!target) {
    return;
  }

  if (target.dataset.selectPoint) {
    const photo = photos.find((item) => item.id === Number(target.dataset.photoId));
    if (photo) {
      photo.activePoint = target.dataset.selectPoint;
      renderPhotoCards();
    }
    return;
  }

  if (target.dataset.pointMarker) {
    selectPhotoPoint(Number(target.dataset.photoId), target.dataset.pointMarker);
    return;
  }

  if (target.dataset.deletePoint) {
    const photo = photos.find((item) => item.id === Number(target.dataset.photoId));
    if (photo) {
      photo[`${target.dataset.deletePoint}Point`] = null;
      photo.activePoint = target.dataset.deletePoint;
      refreshCorrectedPoints(photo);
      renderPhotoCards();
    }
    return;
  }

  const photoId = Number(
    target.dataset.selectPhoto ??
    target.dataset.zoomPhoto ??
    target.dataset.deletePhoto ??
    target.dataset.removePosition
  );
  const photo = photos.find((item) => item.id === photoId);

  if (target.dataset.selectPhoto && photo) {
    document.querySelector(`#photo-file-${photo.id}`).click();
    return;
  }

  if (target.dataset.zoomPhoto && photo?.imageUrl) {
    openPhotoZoom(photo);
    return;
  }

  if (target.dataset.deletePhoto && photo?.imageUrl) {
    URL.revokeObjectURL(photo.imageUrl);
    photo.imageUrl = null;
    photo.imageWidth = null;
    photo.imageHeight = null;
    photo.topPoint = null;
    photo.bottomPoint = null;
    photo.calibrationError = null;
    photo.activePoint = "top";
    renderPhotoCards();
    showNotice("Photo deleted.");
    return;
  }

  if (target.dataset.removePosition && photo) {
    if (photos.length <= MIN_PHOTOS) {
      showNotice(`Exactly ${MIN_PHOTOS} photo positions are required.`);
      return;
    }

    const removedIndex = photos.indexOf(photo);
    if (removedIndex === 0) {
      const newBaselineDistance = photos[1].distanceFromPhoto1;
      const baselineIsValid = newBaselineDistance !== "" && Number.isFinite(Number(newBaselineDistance));
      photos.slice(2).forEach((remainingPhoto) => {
        const distance = remainingPhoto.distanceFromPhoto1;
        if (baselineIsValid && distance !== "" && Number.isFinite(Number(distance)) && Number(distance) >= Number(newBaselineDistance)) {
          remainingPhoto.distanceFromPhoto1 = String(Number(distance) - Number(newBaselineDistance));
        } else {
          remainingPhoto.distanceFromPhoto1 = "";
        }
      });
    }

    if (photo.imageUrl) {
      URL.revokeObjectURL(photo.imageUrl);
    }
    photos.splice(removedIndex, 1);
    renderPhotoCards();
    showNotice("Position removed. Review the remaining distances.");
  }
});

photoList.addEventListener("input", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.classList.contains("distance-input")) {
    return;
  }

  const photo = photos.find((item) => item.id === Number(input.dataset.distanceInput));
  if (photo) {
    photo.distanceFromPhoto1 = input.value;
    clearTriangulationResults();
  }
});

photoList.addEventListener("load", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.dataset.photoImage) {
    return;
  }

  const photo = photos.find((item) => item.id === Number(image.dataset.photoImage));
  if (!photo || photo.imageWidth === image.naturalWidth && photo.imageHeight === image.naturalHeight) {
    return;
  }

  photo.imageWidth = image.naturalWidth;
  photo.imageHeight = image.naturalHeight;
  refreshCorrectedPoints(photo);
  renderPhotoCards();
}, true);

photoList.addEventListener("change", (event) => {
  const input = event.target;
  if (input instanceof HTMLSelectElement && input.dataset.calibrationProfile) {
    const photo = photos.find((item) => item.id === Number(input.dataset.calibrationProfile));
    if (photo) {
      photo.calibrationProfileId = input.value || null;
      refreshCorrectedPoints(photo);
      renderPhotoCards();
    }
    return;
  }

  if (!(input instanceof HTMLInputElement) || !input.classList.contains("photo-input")) {
    return;
  }

  const file = input.files[0];
  if (!file) {
    return;
  }

  if (!file.type.startsWith("image/")) {
    showNotice("Choose an image file.");
    return;
  }

  const photoId = Number(input.id.replace("photo-file-", ""));
  const photo = photos.find((item) => item.id === photoId);
  if (!photo) {
    return;
  }

  const previousImageUrl = photo.imageUrl;
  const imageUrl = URL.createObjectURL(file);
  photo.imageUrl = imageUrl;
  photo.imageWidth = null;
  photo.imageHeight = null;
  photo.topPoint = null;
  photo.bottomPoint = null;
  photo.activePoint = "top";

  if (previousImageUrl) {
    URL.revokeObjectURL(previousImageUrl);
  }

  const image = new Image();
  image.onload = () => {
    if (photo.imageUrl !== imageUrl) {
      URL.revokeObjectURL(imageUrl);
      return;
    }
    photo.imageWidth = image.naturalWidth;
    photo.imageHeight = image.naturalHeight;
    refreshCorrectedPoints(photo);
    renderPhotoCards();
    showNotice("Photo selected. Select its top and bottom points.");
  };
  image.onerror = () => {
    if (photo.imageUrl !== imageUrl) {
      URL.revokeObjectURL(imageUrl);
      return;
    }
    URL.revokeObjectURL(imageUrl);
    photo.imageUrl = null;
    photo.imageWidth = null;
    photo.imageHeight = null;
    photo.calibrationError = null;
    renderPhotoCards();
    showNotice("The selected image could not be loaded. Choose another image.");
  };
  image.src = imageUrl;
  renderPhotoCards();
});

addPhotoButton.addEventListener("click", () => {
  if (photos.length < MAX_PHOTOS) {
    photos.push(createPhotoSlot());
    renderPhotoCards();
  }
});

document.querySelector("#close-photo-dialog").addEventListener("click", () => {
  photoDialog.close();
});

photoDialog.addEventListener("click", (event) => {
  const selector = event.target instanceof Element
    ? event.target.closest("[data-zoom-select-point]")
    : null;
  if (selector) {
    selectPhotoPoint(zoomedPhotoId, selector.dataset.zoomSelectPoint);
    return;
  }

  const marker = event.target instanceof Element ? event.target.closest(".point-marker") : null;
  if (marker) {
    selectPhotoPoint(Number(marker.dataset.photoId), marker.dataset.pointMarker);
  }
});

photoDialog.addEventListener("click", (event) => {
  if (event.target === photoDialog) {
    photoDialog.close();
  }
});

photoDialog.addEventListener("close", () => {
  zoomedPhotoId = null;
  zoomPointers.clear();
  zoomTapCandidate = null;
  zoomPointerMoved = false;
  zoomedPhotoStage.classList.remove("is-panning");
});

calculatePointButton.addEventListener("click", calculateTriangulatedPoints);
unitsSelect.addEventListener("change", handleUnitsChange);
actualHeightInput.addEventListener("input", updateActualHeightMessage);

renderPhotoCards();
updateUnits();
updateActualHeightMessage();

async function loadCalibrationProfiles() {
  try {
    const response = await fetch("./calibration-profiles.json");
    if (!response.ok) {
      throw new Error(`Profile request failed with HTTP ${response.status}.`);
    }

    const data = await response.json();
    calibrationProfiles = Calibration.validateProfiles(data.profiles);
    if (
      !Array.isArray(data.selectable_profile_ids) ||
      data.selectable_profile_ids.length === 0 ||
      new Set(data.selectable_profile_ids).size !== data.selectable_profile_ids.length
    ) {
      throw new TypeError("Calibration profile selection must contain unique profile IDs.");
    }

    selectableCalibrationProfiles = data.selectable_profile_ids.map((profileId) => {
      const profile = calibrationProfiles.find((item) => item.profile_id === profileId);
      if (!profile) {
        throw new TypeError(`Selectable calibration profile "${profileId}" is unavailable.`);
      }
      return profile;
    });

    defaultCalibrationProfileId = data.default_profile_id;
    if (!selectableCalibrationProfiles.some((profile) => profile.profile_id === defaultCalibrationProfileId)) {
      throw new TypeError("The default calibration profile must be selectable.");
    }

    photos.forEach((photo) => {
      photo.calibrationProfileId = defaultCalibrationProfileId;
      refreshCorrectedPoints(photo);
    });
    calibrationLoadStatus.textContent =
      `${selectableCalibrationProfiles.length} iPhone XS Wide 1x calibration profile${selectableCalibrationProfiles.length === 1 ? "" : "s"} available.`;
  } catch (error) {
    console.error("Unable to load calibration profiles.", error);
    calibrationLoadStatus.textContent =
      "Calibration profiles could not be loaded. Photo upload and point selection remain available, but corrected coordinates are unavailable.";
    calibrationLoadStatus.classList.add("is-warning");
  }

  renderPhotoCards();
}

loadCalibrationProfiles();
