import * as THREE from "three";

import { createScene } from "./scene.js";
import { createLineAB, createLamina } from "./laminaEngine.js";
import { createSolid } from "./solidFactory.js";
import { applySectionToSolid } from "./sectionEngine.js";
import { APP_CONFIG } from "./config.js";

import { updateAllProjections } from "./projectionManager.js";
import { toEngineeringCoordinateModel } from "./coordinateModel.js";
import { swapDatumOffsetInputs } from "./datumOffsets.js";

const $ = id => document.getElementById(id);

const container = $("sceneContainer");
const scene = createScene(THREE, container);
const leftPanel = document.querySelector(".left-panel");
const sceneWorkspace = $("sceneWorkspace");

$("sceneLoading").remove();

let currentModel = null;

function projectionOverlayOptions() {
  return {
    hp: $("projectObjectHP").checked,
    vp: $("projectObjectVP").checked,
    projectors: $("showPerpendicularProjectors").checked
  };
}

function updateProjectionOverlays(model = currentModel) {
  if (model && scene.projectionOverlays) {
    scene.projectionOverlays.update(model, projectionOverlayOptions());
  }
}

// Keep the desktop 3D canvas as tall as the complete left-panel content.
// The left panel itself remains a fixed-height, independently scrollable
// viewport; only the centre scene receives the full scrollHeight measurement.
function syncSceneHeightToLeftPanelContent() {
  if (!leftPanel || !sceneWorkspace) return;

  if (window.matchMedia("(min-width: 981px)").matches) {
    const fullContentHeight = Math.max(570, Math.ceil(leftPanel.scrollHeight));
    sceneWorkspace.style.setProperty(
      "--left-panel-content-height",
      `${fullContentHeight}px`
    );
  } else {
    sceneWorkspace.style.removeProperty("--left-panel-content-height");
  }
}

let sceneHeightSyncScheduled = false;
function scheduleSceneHeightSync() {
  if (sceneHeightSyncScheduled) return;
  sceneHeightSyncScheduled = true;
  requestAnimationFrame(() => {
    sceneHeightSyncScheduled = false;
    syncSceneHeightToLeftPanelContent();
  });
}

function number(id) {
  return Number($(id).value);
}

function lineEndpointsFromControls() {
  // The geometry engines still use their original internal ordering
  // (Y = distance from VP, Z = height). The UI now exposes the requested
  // engineering convention (Y = height, Z = distance in front of VP),
  // so input is converted once here and the finished model is converted
  // back at the public-model boundary below.
  let A = {
    x: number("pointAX"),
    y: number("pointAZ"),
    z: number("pointAY")
  };
  let B = {
    x: number("pointBX"),
    y: number("pointBZ"),
    z: number("pointBY")
  };

  if ($("lineDefinitionMode").value !== "angles") return { A, B };

  const lineLength = number("lineLength");
  const angleHP = number("lineAngleHP");
  const angleVP = number("lineAngleVP");
  if (!Number.isFinite(lineLength) || lineLength <= 0) {
    throw new Error("True length AB must be greater than zero.");
  }
  if (![angleHP, angleVP].every(Number.isFinite) ||
      angleHP < 0 || angleHP > 90 || angleVP < 0 || angleVP > 90) {
    throw new Error("Line angles with HP and VP must be between 0° and 90°.");
  }

  const hpComponent = lineLength * Math.sin(angleHP * Math.PI / 180);
  const vpComponent = lineLength * Math.sin(angleVP * Math.PI / 180);
  const xSquared = lineLength ** 2 - hpComponent ** 2 - vpComponent ** 2;
  if (xSquared < -1e-7) {
    throw new Error(
      "These HP and VP angles cannot both fit this true length. Choose angles whose sine-squared values add to 1 or less."
    );
  }

  const delta = {
    x: Math.sqrt(Math.max(0, xSquared)) * number("lineDirectionX"),
    y: vpComponent * number("lineDirectionVP"),
    z: hpComponent * number("lineDirectionHP")
  };

  if ($("lineAnchor").value === "A") {
    B = { x: A.x + delta.x, y: A.y + delta.y, z: A.z + delta.z };
    $("pointBX").value = B.x.toFixed(4);
    $("pointBY").value = B.z.toFixed(4);
    $("pointBZ").value = B.y.toFixed(4);
  } else {
    A = { x: B.x - delta.x, y: B.y - delta.y, z: B.z - delta.z };
    $("pointAX").value = A.x.toFixed(4);
    $("pointAY").value = A.z.toFixed(4);
    $("pointAZ").value = A.y.toFixed(4);
  }

  return { A, B };
}

function syncLineControls() {
  const angleMode = $("lineDefinitionMode").value === "angles";
  const anchor = $("lineAnchor").value;
  $("lineAngleFields").classList.toggle("hidden", !angleMode);
  ["pointAX", "pointAY", "pointAZ"].forEach(id => {
    $(id).disabled = angleMode && anchor !== "A";
  });
  ["pointBX", "pointBY", "pointBZ"].forEach(id => {
    $(id).disabled = angleMode && anchor !== "B";
  });
}

// The angleVP field has support-plane-specific meaning: on HP it sets the
// base angle to VP; on VP it sets the independent plane inclination to VP.
function baseAngleWithVP() {
  const raw = $("angleVP").value.trim();
  if (raw !== "") return Number(raw);
  return $("laminaSupportPlane").value === "VP" ? 0 : 90;
}

function buildLegacyCoordinateModel() {
  const kind = $("objectType").value;

  // LINE
  if (kind === "line") {
    const { A, B } = lineEndpointsFromControls();
    return createLineAB({ A, B });
  }

  // 3D SOLIDS
  if (kind === "solid") {
    const solidShape = $("solidShape").value;
    const model = createSolid({
      solidShape,

      edgeLength: number(
        solidShape === "cube"
          ? "cubeEdge"
          : "polyhedronEdge"
      ),

      length: number("cuboidLength"),
      breadth: number("cuboidBreadth"),
      height:
        solidShape === "cuboid"
          ? number("cuboidHeight")
          : solidShape === "prism" || solidShape === "pyramid"
            ? number("polygonSolidHeight")
            : number("solidHeight"),

      radius: number("solidRadius"),

      sideCount: number("solidSideCount"),
      sideLength: number("solidSideLength"),

      placementMode: $("solidPlacementMode").value,
      restingCondition: $("solidRestCondition").value,
      supportPlane: $("solidReferencePlane").value,

      positionX: number("solidPositionX"),
      distanceFromVP: number("solidDistanceVP"),
      distanceFromHP: number("solidDistanceHP"),

      rotationX: number("solidRotateX"),
      rotationY: number("solidRotateY"),
      rotationZ: number("solidRotateZ"),
      restingAngleHP: number("solidRestAngleHP"),
      restingAngleVP: number("solidRestAngleVP"),
      baseEdgeOrientation: $("solidBaseEdgeOrientation").value
    });

    if ($("sectionEnabled").checked) {
      return applySectionToSolid(model, {
        referenceMode: $("sectionReference").value,
        referenceOffset: number("sectionHeight"),
        angleHP: number("sectionAngleHP"),
        angleVP: number("sectionAngleVP"),
        riseXDirection: number("sectionRiseX"),
        riseRelativeToVP: $("sectionRiseVP").value,
        retainedSide: $("sectionRetainedSide").value,
        showPlane: $("sectionShowPlane").checked,
        showHatching: $("sectionHatching").checked
      });
    }
    return model;
  }

  // PLANE LAMINA
  return createLamina({
    shape: $("shapeType").value,

    sideCount: number("sideCount"),
    sideLength: number("sideLength"),
    radius: number("circleRadius"),

    contactMode: $("contactMode").value,
    supportPlane: $("laminaSupportPlane").value,

    angleToVP: baseAngleWithVP(),
    angleToHP: number("angleHP"),

    distanceFromVP: number("distanceVP"),
    distanceFromHP: number("distanceHP"),

    inclinationDirection: $("tiltDirection").value
  });
}

function buildModel() {
  return toEngineeringCoordinateModel(buildLegacyCoordinateModel());
}

function updateModel() {
  try {
    const model = buildModel();


// Resize HP and VP to fit the generated object.
scene.planes.fitToModel(model);

currentModel = model;

scene.object.update(model);
updateProjectionOverlays(model);

    // Solids are currently 3D-only.
    updateAllProjections(model);

    $("validationMessage").textContent = "";

    let objectName = "";

    if (model.type === "line") {
      objectName = "Line AB";
    } else if (model.type === "circle-lamina") {
      objectName = "Circle";
    } else if (model.type === "polygon-lamina") {
      objectName = `${model.parameters.sideCount}-sided lamina`;
    } else if (model.type === "solid") {
      const names = {
        cube: "Cube",
        cuboid: "Cuboid",
        cylinder: "Cylinder",
        cone: "Cone",
        prism: `${model.parameters.sideCount}-sided prism`,
        pyramid: `${model.parameters.sideCount}-sided pyramid`,
        tetrahedron: "Tetrahedron",
        octahedron: "Octahedron"
      };

      objectName = names[model.solidType];
    }

    $("readoutObject").textContent = objectName;
    $("readoutPoints").textContent = String(model.vertices.length);
    $("readoutContact").textContent =
      model.contactLabel || "Free placement";

    if (model.type === "line") {
      $("lineComputedLength").textContent = `${model.parameters.length.toFixed(2)} mm`;
      $("lineComputedHP").textContent = `${model.parameters.angleHP.toFixed(2)}°`;
      $("lineComputedVP").textContent = `${model.parameters.angleVP.toFixed(2)}°`;
    }

  } catch (error) {
    $("validationMessage").textContent = error.message;
  }
}

// OBJECT TYPE CONTROLS

function syncObjectControls() {
  const kind = $("objectType").value;

  const line = kind === "line";
  const solid = kind === "solid";
  $("lineControls").classList.toggle("hidden", !line);
  $("laminaControls").classList.toggle("hidden", line || solid);
  $("solidControls").classList.toggle("hidden", !solid);
  // The pivot-axis overlay is useful for solids, but has no meaning for
  // laminae or free lines. Keep its solid functionality intact.
  $("imaginaryAxisToggleRow").classList.toggle("hidden", !solid);
  updateModel();
}

// LAMINA CONTROLS

function syncShapeControls() {
  const circle = $("shapeType").value === "circle";

  $("polygonFields").classList.toggle("hidden", circle);
  $("circleFields").classList.toggle("hidden", !circle);
  syncVPBaseAngleDefault();
  syncLaminaSupportControls();
  syncLaminaDirectionControl();

  updateModel();
}

const laminaAngleValues = {
  HP: { angleVP: "", angleHP: "30" },
  VP: { angleVP: "0", angleHP: "90" }
};
let previousLaminaSupportPlane = "HP";
let vpBaseAngleCustomized = false;
let lastAutomaticVPBaseAngle = 90;

function getVPReferenceFeature() {
  if ($("shapeType").value === "circle") return "tangent";
  if ($("contactMode").value === "side") return "AB";

  const sideCount = number("sideCount");
  if (!Number.isInteger(sideCount) || sideCount < 3) return "reference";
  if (sideCount % 2 === 0) {
    return `A${String.fromCharCode(65 + sideCount / 2)}`;
  }
  const start = Math.floor(sideCount / 2);
  const end = Math.ceil(sideCount / 2);
  return `${String.fromCharCode(65 + start)}${String.fromCharCode(65 + end)}`;
}

function getDefaultVPBaseAngle() {
  if ($("shapeType").value === "circle") return 90;
  if ($("contactMode").value === "side") return 90;
  return number("sideCount") % 2 === 0 ? 0 : 90;
}

function syncVPBaseAngleDefault({ force = false } = {}) {
  if ($("laminaSupportPlane").value !== "VP") return;
  const current = Number($("angleHP").value);
  const stillAutomatic = !vpBaseAngleCustomized &&
    (!Number.isFinite(current) || Math.abs(current - lastAutomaticVPBaseAngle) < 1e-8);
  if (force || stillAutomatic) {
    const next = getDefaultVPBaseAngle();
    $("angleHP").value = String(next);
    lastAutomaticVPBaseAngle = next;
    laminaAngleValues.VP.angleHP = String(next);
  }
}

function syncLaminaDirectionControl() {
  const isVPSideContact =
    $("laminaSupportPlane").value === "VP" &&
    $("shapeType").value !== "circle" &&
    $("contactMode").value === "side";

  const label = document.querySelector('label[for="tiltDirection"]');
  const awayOption = $("tiltDirection").querySelector('option[value="away-from-vp"]');
  const towardOption = $("tiltDirection").querySelector('option[value="towards-vp"]');

  label.textContent = isVPSideContact ? "Side orientation" : "Inclination direction";
  awayOption.textContent = isVPSideContact ? "Extend to the right of side AB" : "Rises away from VP";
  towardOption.textContent = isVPSideContact ? "Extend to the left of side AB" : "Rises towards VP";
}

function syncLaminaSupportControls({ restoreValues = false } = {}) {
  const plane = $("laminaSupportPlane").value;
  const isVP = plane === "VP";
  const activePlane = previousLaminaSupportPlane;
  if (activePlane && activePlane !== plane) {
    // Move the existing offsets with the object when its selected support
    // plane changes. For example HP (VP=30, HP=0) becomes VP (VP=0, HP=30).
    swapDatumOffsetInputs($("distanceVP"), $("distanceHP"));
    laminaAngleValues[activePlane] = {
      angleVP: $("angleVP").value,
      angleHP: $("angleHP").value
    };
  }

  if (restoreValues || activePlane !== plane) {
    const values = laminaAngleValues[plane];
    $("angleVP").value = values.angleVP;
    $("angleHP").value = values.angleHP;
  }

  previousLaminaSupportPlane = plane;
  if (isVP) syncVPBaseAngleDefault({ force: activePlane !== plane && !vpBaseAngleCustomized });

  const feature = getVPReferenceFeature();
  const isVPCorner = isVP && $("shapeType").value !== "circle" && $("contactMode").value === "corner";
  const isEvenCorner = isVPCorner && number("sideCount") % 2 === 0;
  const hpBaseLabel = feature === "tangent"
    ? "Tangent reference angle with HP"
    : isEvenCorner
      ? `Diagonal ${feature} alignment with HP`
      : isVPCorner
        ? `Opposite side ${feature} angle with HP`
        : `Base ${feature} angle with HP`;

  $("angleVPFieldLabel").innerHTML = isVP
    ? 'Plane inclination to VP <span>°</span>'
    : 'Base angle with VP <span>°</span>';
  $("angleHPFieldLabel").innerHTML = isVP
    ? `${hpBaseLabel} <span>°</span>`
    : 'Plane inclination to HP <span>°</span>';

  $("angleVPFieldHint").textContent = isVP
    ? "This angle lifts or inclines the lamina away from VP. It does not change the selected reference-base alignment."
    : "Set the final angle of the base with VP (the XY reference line). Leave it empty to retain the initial position.";
  $("angleHPFieldHint").textContent = isVP
    ? isEvenCorner
      ? `The VP/front projection of diagonal ${feature} is aligned to this angle with HP. The plane inclines independently while corner A remains on VP.`
      : `This rotates ${feature === "tangent" ? "the tangent reference" : isVPCorner ? `the opposite side ${feature}` : `the base ${feature}`} to the specified angle with HP. The VP inclination is applied independently.`
    : "This angle inclines the plane about its selected HP support feature.";

  $("laminaContactLabel").textContent = `Contact with ${plane}`;
  $("circleContactLabel").textContent = `Contact with ${plane}`;
  $("laminaContactHint").textContent = isVP
    ? "Side contact uses AB as the support base. For odd-sided corner contact, the opposite side is the reference base (CD for a pentagon). For even-sided corner contact, the opposite diagonal is used (AD for a hexagon)."
    : "The selected side, corner or circle tangent point remains the HP support reference while the plane rotates.";
  $("laminaDistanceHint").textContent = isVP
    ? "Minimum distance from VP and minimum height above HP are applied independently after orientation."
    : "Minimum clearance of the lamina above HP and in front of VP.";
  $("angleVP").max = "90";
  $("angleVP").placeholder = isVP
    ? "Enter plane inclination (0–90°)"
    : "Enter final base angle (0–90°)";
  $("angleHP").max = isVP ? "90" : "89";
  $("angleHP").min = "0";
  $("distanceVP").min = "0";
  syncLaminaDirectionControl();
}

// SOLID CONTROLS

let previousSolidSupportPlane = $("solidReferencePlane").value;

function handleSolidSupportPlaneChange() {
  const plane = $("solidReferencePlane").value;
  if (plane !== previousSolidSupportPlane) {
    swapDatumOffsetInputs($("solidDistanceVP"), $("solidDistanceHP"));
    previousSolidSupportPlane = plane;
  }
  syncSolidControls();
}

function syncSolidControls() {
  const shape = $("solidShape").value;

  $("cubeFields").classList.toggle("hidden", shape !== "cube");
  $("cuboidFields").classList.toggle("hidden", shape !== "cuboid");

  const round = shape === "cylinder" || shape === "cone";

  $("roundSolidFields").classList.toggle("hidden", !round);

  const polygon = shape === "prism" || shape === "pyramid";

  $("polygonSolidFields").classList.toggle("hidden", !polygon);

  const polyhedron =
    shape === "tetrahedron" || shape === "octahedron";

  $("polyhedronFields").classList.toggle("hidden", !polyhedron);

  const free = $("solidPlacementMode").value === "free";
  const plane = $("solidReferencePlane").value;

  $("solidFreeControls").classList.toggle("hidden", !free);
  $("solidRestControls").classList.toggle("hidden", free);
  $("solidBaseEdgeOrientationField").classList.toggle(
    "hidden",
    free || !(shape === "prism" || shape === "pyramid")
  );
  $("solidRotationHint").textContent = plane === "VP"
    ? "VP reference: X and Y rotate about fixed global axes. Z rotates around a global-Z line through the nearest VP-side point, not the solid centre."
    : "HP reference: X and Z rotate about fixed global axes. Y rotates around the vertical axis through the lowest HP-side point.";
  $("solidRestingHint").textContent = plane === "VP"
    ? "Choose base, side face, edge or vertex contact with VP. Positive VP inclination moves the right side away from VP; negative VP inclination moves the left side away from VP. Positive HP inclination raises the right side; negative HP inclination raises the left side, viewed from the front."
    : "Choose base, side face, edge or vertex contact with HP. Positive HP inclination raises the right side; negative HP inclination raises the left side. Positive VP inclination moves the right side away from VP; negative VP inclination moves the left side away, viewed from the front.";

  updateModel();
}

function syncSectionControls() {
  const enabled = $("sectionEnabled").checked;
  $("sectionControls").classList.toggle("hidden", !enabled);
  const reference = $("sectionReference").value;
  const usesHeight = reference === "height-bottom" || reference === "height-top";
  $("sectionHeightField").classList.toggle("hidden", !usesHeight);
  $("sectionHeightLabel").innerHTML = reference === "height-top"
    ? 'Distance below top <span>mm</span>'
    : 'Height above bottom <span>mm</span>';
}

$("sectionEnabled").addEventListener("change", () => {
  syncSectionControls();
  updateModel();
});
$("sectionReference").addEventListener("change", () => {
  syncSectionControls();
  updateModel();
});

// EVENT LISTENERS

$("objectType").addEventListener("change", syncObjectControls);
$("shapeType").addEventListener("change", syncShapeControls);
$("contactMode").addEventListener("change", () => {
  syncVPBaseAngleDefault();
  syncLaminaSupportControls();
  syncLaminaDirectionControl();
  updateModel();
});
$("sideCount").addEventListener("change", () => {
  syncVPBaseAngleDefault();
  syncLaminaSupportControls();
  updateModel();
});

$("solidShape").addEventListener("change", syncSolidControls);
$("solidPlacementMode").addEventListener("change", syncSolidControls);
$("solidReferencePlane").addEventListener("change", handleSolidSupportPlaneChange);
$("solidBaseEdgeOrientation").addEventListener("change", updateModel);
$("laminaSupportPlane").addEventListener("change", () => {
  syncLaminaSupportControls();
  updateModel();
});

$("lineDefinitionMode").addEventListener("change", () => {
  syncLineControls();
  updateModel();
});
$("lineAnchor").addEventListener("change", () => {
  syncLineControls();
  updateModel();
});

// Existing line and lamina numeric controls.
[
  "pointAX", "pointAY", "pointAZ",
  "pointBX", "pointBY", "pointBZ",
  "lineLength", "lineAngleHP", "lineAngleVP",

  "sideCount", "sideLength",
  "circleRadius",
  "distanceVP", "distanceHP",
  "tiltDirection"
 ].forEach(id => {
  $(id).addEventListener("input", updateModel);
  $(id).addEventListener("change", updateModel);
});

["angleVP", "angleHP"].forEach(id => {
  const handleAngleChange = () => {
    if ($("laminaSupportPlane").value === "VP") {
      laminaAngleValues.VP = {
        angleVP: $("angleVP").value,
        angleHP: $("angleHP").value
      };
      if (id === "angleHP") {
        vpBaseAngleCustomized = true;
        const entered = Number($("angleHP").value);
        if (Number.isFinite(entered)) lastAutomaticVPBaseAngle = entered;
      }
    } else {
      laminaAngleValues.HP = {
        angleVP: $("angleVP").value,
        angleHP: $("angleHP").value
      };
    }
    updateModel();
  };
  $(id).addEventListener("input", handleAngleChange);
  $(id).addEventListener("change", handleAngleChange);
});

// Solid numeric controls.
// Change events avoid rebuilding the geometry halfway through typing.
[
  "cubeEdge",
  "cuboidLength", "cuboidBreadth", "cuboidHeight",
  "solidRadius", "solidHeight",
  "solidSideCount", "solidSideLength", "polygonSolidHeight",
  "polyhedronEdge",

  "solidPositionX", "solidDistanceVP", "solidDistanceHP",
  "solidRotateX", "solidRotateY", "solidRotateZ",
  "solidRestAngleHP", "solidRestAngleVP",
  "lineDirectionX", "lineDirectionVP", "lineDirectionHP",
  "sectionHeight", "sectionAngleHP", "sectionAngleVP",
  "sectionRiseX", "sectionRiseVP", "sectionRetainedSide", "sectionShowPlane", "sectionHatching",

  "solidRestCondition"
].forEach(id => {
  $(id).addEventListener("change", updateModel);
});

// REFERENCE PLANES

$("toggleHP").addEventListener("change", e => {
  scene.planes.setHPVisible(e.target.checked);
});

$("toggleVP").addEventListener("change", e => {
  scene.planes.setVPVisible(e.target.checked);
});

$("toggleCoordinateAxes").addEventListener("change", e => {
  scene.axes.visible = e.target.checked;
});

["projectObjectHP", "projectObjectVP", "showPerpendicularProjectors"].forEach(id => {
  $(id).addEventListener("change", () => updateProjectionOverlays());
});

$("toggleImaginaryAxis").addEventListener("change", e => {
  scene.object.setImaginaryAxisVisible(e.target.checked);
});

// CAMERA

const cameraPresetButtons = [
  ...document.querySelectorAll("[data-camera-view]")
];

const skipIntroButton = $("skipIntroButton");
const replayIntroButton = $("replayIntroButton");

function syncIntroControls(isRunning) {
  skipIntroButton.classList.toggle("hidden", !isRunning);
  replayIntroButton.classList.toggle("hidden", isRunning);
  skipIntroButton.disabled = !isRunning;
  replayIntroButton.disabled = isRunning;
}

function playCameraReveal() {
  syncIntroControls(true);
  const started = scene.playCameraIntro(1800, () => {
    syncIntroControls(false);
    clearCameraPresetState();
  });

  // Reduced-motion preferences skip the movement and return false.
  if (!started) syncIntroControls(false);
}

function clearCameraPresetState() {
  cameraPresetButtons.forEach(button => {
    button.classList.remove("active");
    button.setAttribute("aria-pressed", "false");
  });
}

cameraPresetButtons.forEach(button => {
  button.addEventListener("click", () => {
    const view = button.dataset.cameraView;
    if (!scene.setCameraView(view)) return;

    clearCameraPresetState();
    button.classList.add("active");
    button.setAttribute("aria-pressed", "true");
  });
});

// A manual OrbitControls gesture clears the preset indicator. The user is
// always free to orbit, pan and zoom after choosing a camera shortcut.
scene.controls.addEventListener("start", clearCameraPresetState);

function resetCameraToDefault() {
  scene.resetCamera();
  syncIntroControls(false);
  clearCameraPresetState();
}

$("homeCamera").addEventListener("click", resetCameraToDefault);
$("fullscreenCameraReset").addEventListener("click", resetCameraToDefault);

skipIntroButton.addEventListener("click", () => {
  scene.skipCameraIntro();
});

replayIntroButton.addEventListener("click", () => {
  playCameraReveal();
});

// FULLSCREEN 3D VIEW + OPTIONAL 2D PROJECTION PANEL
const projectionWorkspace = $("projectionWorkspace");
const projectionSlot = $("fullscreenProjectionSlot");
const fullscreenButton = $("fullscreenToggle");
const projectionToggleButton = $("fullscreenProjectionToggle");

// Keep an anchor so the existing projection panel can be moved into the
// fullscreen side dock and then returned to its original location.
const projectionHomeAnchor = document.createComment("projection-workspace-home");
projectionWorkspace.parentNode.insertBefore(
  projectionHomeAnchor,
  projectionWorkspace
);

let fallbackFullscreen = false;
let fullscreenProjectionsVisible = false;

function fullscreenIsActive() {
  return document.fullscreenElement === sceneWorkspace || fallbackFullscreen;
}

function restoreProjectionPanelHome() {
  projectionWorkspace.classList.add("hidden");
  projectionWorkspace.classList.remove("fullscreen-projection-panel");
  if (projectionHomeAnchor.parentNode) {
    projectionHomeAnchor.parentNode.insertBefore(
      projectionWorkspace,
      projectionHomeAnchor
    );
  }
  fullscreenProjectionsVisible = false;
  sceneWorkspace.classList.remove("has-projections");
  projectionToggleButton.setAttribute("aria-pressed", "false");
  projectionToggleButton.setAttribute("aria-label", "Show 2D projections");
  projectionToggleButton.title = "Show 2D projections";
  projectionToggleButton.textContent = "SHOW 2D";
}

function syncFullscreenUI() {
  const active = fullscreenIsActive();
  sceneWorkspace.classList.toggle("fullscreen-active", active);
  document.body.classList.toggle("trace-fullscreen-mode", active);
  fullscreenButton.setAttribute("aria-pressed", String(active));
  fullscreenButton.setAttribute(
    "aria-label",
    active ? "Exit fullscreen" : "Enter fullscreen"
  );
  fullscreenButton.title = active ? "Exit fullscreen" : "Enter fullscreen";

  if (!active) {
    restoreProjectionPanelHome();
  }

  requestAnimationFrame(() => scene.resize());
}

async function enterFullscreen() {
  try {
    if (sceneWorkspace.requestFullscreen) {
      await sceneWorkspace.requestFullscreen();
      syncFullscreenUI();
    } else {
      fallbackFullscreen = true;
      syncFullscreenUI();
    }
  } catch (error) {
    // CSS fullscreen remains available if the browser blocks the Fullscreen API.
    fallbackFullscreen = true;
    syncFullscreenUI();
  }
}

async function exitFullscreen() {
  if (document.fullscreenElement === sceneWorkspace) {
    try {
      await document.exitFullscreen();
    } catch (error) {
      fallbackFullscreen = false;
      syncFullscreenUI();
    }
  } else {
    fallbackFullscreen = false;
    syncFullscreenUI();
  }
}

fullscreenButton.addEventListener("click", () => {
  if (fullscreenIsActive()) exitFullscreen();
  else enterFullscreen();
});

document.addEventListener("fullscreenchange", () => {
  // The user may also leave native fullscreen with Escape or browser controls.
  if (document.fullscreenElement !== sceneWorkspace) {
    fallbackFullscreen = false;
  }
  syncFullscreenUI();
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && scene.skipCameraIntro()) {
    event.preventDefault();
    return;
  }

  if (event.key === "Escape" && fallbackFullscreen) {
    fallbackFullscreen = false;
    syncFullscreenUI();
  }
});

projectionToggleButton.addEventListener("click", () => {
  if (!fullscreenIsActive()) return;

  fullscreenProjectionsVisible = !fullscreenProjectionsVisible;

  if (fullscreenProjectionsVisible) {
    projectionSlot.appendChild(projectionWorkspace);
    projectionWorkspace.classList.remove("hidden");
    projectionWorkspace.classList.add("fullscreen-projection-panel");
    sceneWorkspace.classList.add("has-projections");
    if (currentModel) updateAllProjections(currentModel);
  } else {
    restoreProjectionPanelHome();
  }

  projectionToggleButton.setAttribute(
    "aria-pressed",
    String(fullscreenProjectionsVisible)
  );
  projectionToggleButton.setAttribute(
    "aria-label",
    fullscreenProjectionsVisible ? "Hide 2D projections" : "Show 2D projections"
  );
  projectionToggleButton.title = fullscreenProjectionsVisible
    ? "Hide 2D projections"
    : "Show 2D projections";
  projectionToggleButton.textContent = fullscreenProjectionsVisible
    ? "HIDE 2D"
    : "SHOW 2D";

  requestAnimationFrame(() => scene.resize());
});

// LANDING PAGE -> PLAYGROUND

$("enterPlayground").addEventListener("click", event => {
  const landing = $("landingPage");
  const app = $("playgroundApp");
  const button = event.currentTarget;

  if (!landing || !app || button.disabled) return;

  button.disabled = true;
  document.body.classList.add("playground-active");
  landing.classList.add("is-leaving");
  app.classList.remove("hidden");
  app.classList.add("is-entering");

  // The renderer is initialized while its wrapper is hidden. Resize only
  // after the playground becomes visible so its camera aspect is valid.
  requestAnimationFrame(() => {
    syncSceneHeightToLeftPanelContent();
    scene.resize();
    scene.controls.update();
    playCameraReveal();
  });

  const removeLandingAfterExit = animationEvent => {
    if (animationEvent.target !== landing) return;
    landing.removeEventListener("animationend", removeLandingAfterExit);
    landing.remove();
  };
  landing.addEventListener("animationend", removeLandingAfterExit);

  app.addEventListener("animationend", animationEvent => {
    if (animationEvent.target === app) {
      app.classList.remove("is-entering");
    }
  }, { once: true });
});

// RESET — reset orientation angles without changing the selected object or geometry.

$("resetButton").addEventListener("click", () => {
  const kind = $("objectType").value;

  if (kind === "solid") {
    // Return the currently selected solid to its unrotated/default orientation.
    $("solidRotateX").value = 0;
    $("solidRotateY").value = 0;
    $("solidRotateZ").value = 0;
    $("solidRestAngleHP").value = 0;
    $("solidRestAngleVP").value = 0;
  } else if (kind === "lamina") {
    if ($("laminaSupportPlane").value === "VP") {
      // Restore the geometry-specific VP reference alignment: even-sided
      // corner contact aligns the opposite diagonal with XY (0°), while
      // side contact and odd-sided corner contact use a perpendicular base
      // (90°). The separate VP inclination resets to the parallel state.
      const defaultBaseAngle = getDefaultVPBaseAngle();
      $("angleHP").value = String(defaultBaseAngle);
      $("angleVP").value = 0;
      vpBaseAngleCustomized = false;
      lastAutomaticVPBaseAngle = defaultBaseAngle;
      laminaAngleValues.VP = {
        angleVP: "0",
        angleHP: String(defaultBaseAngle)
      };
    } else {
      $("angleHP").value = 30;
      $("angleVP").value = "";
      laminaAngleValues.HP = { angleVP: "", angleHP: "30" };
    }
  } else if (kind === "line") {
    $("lineAngleHP").value = 0;
    $("lineAngleVP").value = 0;
  }

  updateModel();
});

// WORKSPACE TABS

function switchWorkspace(projections) {
  $("sceneWorkspace").classList.toggle("hidden", projections);
  $("projectionWorkspace").classList.toggle("hidden", !projections);

  $("tab3d").classList.toggle("active", !projections);
  $("tabProjections").classList.toggle("active", projections);

  $("tab3d").setAttribute("aria-selected", String(!projections));
  $("tabProjections").setAttribute("aria-selected", String(projections));

  $("workspaceTitle").textContent = projections
    ? "Orthographic projections"
    : "3D spatial model";

  if (!projections) {
    scene.resize();
  }

  if (projections && currentModel) {
  updateAllProjections(currentModel);
  }
}

$("tab3d").addEventListener("click", () => switchWorkspace(false));

$("tabProjections").addEventListener("click", () => {
  switchWorkspace(true);
});

// RESPONSIVE SCENE

const observer = new ResizeObserver(() => scene.resize());

observer.observe(container);

// Content sections in the left panel expand/collapse as object types and
// geometry modes change. Re-measure their full height without altering the
// panel's independent scrollbar or any camera/projection logic.
const leftPanelContentObserver = new MutationObserver(scheduleSceneHeightSync);
if (leftPanel) {
  leftPanelContentObserver.observe(leftPanel, {
    subtree: true,
    childList: true,
    attributes: true
  });
}
window.addEventListener("resize", scheduleSceneHeightSync, { passive: true });

window.addEventListener("beforeunload", () => {
  observer.disconnect();
  leftPanelContentObserver.disconnect();
  window.removeEventListener("resize", scheduleSceneHeightSync);
});

// FEEDBACK
const feedbackDialog = $("feedbackDialog");
$("openFeedback").addEventListener("click", () => feedbackDialog.showModal());
$("closeFeedback").addEventListener("click", () => feedbackDialog.close());
$("cancelFeedback").addEventListener("click", () => feedbackDialog.close());

$("feedbackForm").addEventListener("submit", async event => {
  event.preventDefault();
  const submitButton = $("feedbackForm").querySelector('[type="submit"]');
  const feedback = {
    category: $("feedbackType").value,
    name: $("feedbackName").value.trim(),
    message: $("feedbackMessage").value.trim(),
    rating: $("feedbackForm").querySelector('input[name="rating"]:checked')?.value || "",
    email: $("feedbackEmail").value.trim(),
    page: window.location.href,
    submittedAt: new Date().toISOString(),
    appVersion: "2.3.5"
  };
  if (!feedback.rating) {
    $("feedbackStatus").textContent = "Please select a star rating before submitting.";
    return;
  }
  if (!feedback.message) {
    $("feedbackStatus").textContent = "Please enter a message before submitting.";
    return;
  }

  submitButton.disabled = true;
  $("feedbackStatus").textContent = "Submitting feedback…";
  try {
    if (APP_CONFIG.feedbackEndpoint) {
      // Formspree's browser-AJAX flow expects FormData plus an Accept: application/json header.
      // Do not set Content-Type manually; the browser adds the multipart boundary.
      const formData = new FormData($("feedbackForm"));
      formData.set("category", feedback.category);
      formData.set("name", feedback.name);
      formData.set("message", feedback.message);
      formData.set("rating", feedback.rating);
      formData.set("email", feedback.email);
      formData.set("page", feedback.page);
      formData.set("submittedAt", feedback.submittedAt);
      formData.set("appVersion", feedback.appVersion);
      formData.set("_subject", `[TRACE X] ${feedback.category}`);

      const response = await fetch(APP_CONFIG.feedbackEndpoint, {
        method: "POST",
        headers: { "Accept": "application/json" },
        body: formData
      });
      let result = {};
      try { result = await response.json(); } catch { /* non-JSON error response */ }
      if (!response.ok) {
        const detail = Array.isArray(result.errors)
          ? result.errors.map(item => item.message).filter(Boolean).join(" ")
          : `Feedback service returned ${response.status}.`;
        throw new Error(detail || `Feedback service returned ${response.status}.`);
      }
      $("feedbackStatus").textContent = "Thank you! Your feedback has been submitted.";
      $("feedbackForm").reset();
    } else {
      const blob = new Blob([JSON.stringify(feedback, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `trace-x-feedback-${Date.now()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $("feedbackStatus").textContent = "Feedback destination isn't configured yet. A feedback file was downloaded instead; configure feedbackEndpoint in js/config.js to receive submissions online.";
    }
  } catch (error) {
    $("feedbackStatus").textContent = `Could not submit feedback: ${error.message}`;
  } finally {
    submitButton.disabled = false;
  }
});

// Privacy-focused aggregate analytics is enabled only after the site owner
// adds the exact production domain in js/config.js.
if (APP_CONFIG.plausibleDomain) {
  const analytics = document.createElement("script");
  analytics.defer = true;
  analytics.dataset.domain = APP_CONFIG.plausibleDomain;
  analytics.src = "https://plausible.io/js/script.js";
  document.head.appendChild(analytics);
}

// INITIALIZE

syncIntroControls(false);
syncLaminaSupportControls({ restoreValues: true });
syncLineControls();
syncSectionControls();
syncObjectControls();
syncShapeControls();
syncSolidControls();