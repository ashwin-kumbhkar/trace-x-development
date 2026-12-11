import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createSolid } from "./solidFactory.js";
import { applySectionToSolid } from "./sectionEngine.js";
import { toEngineeringCoordinateModel } from "./coordinateModel.js";
import { projectPoint } from "./coordinates.js";
import { drawProjection, classifyModelEdges } from "./viewRenderer.js";
import { createProjectionOverlays } from "./projectionOverlays.js";
import { createLamina } from "./laminaEngine.js";
import { swapDatumOffsetInputs } from "./datumOffsets.js";

const EPS = 1e-6;

function bounds(values, key) {
  const coordinates = values.map(value => value[key]);
  return {
    min: Math.min(...coordinates),
    max: Math.max(...coordinates),
    span: Math.max(...coordinates) - Math.min(...coordinates)
  };
}

function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x
  };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function multiplyMatrices(a, b) {
  return a.map((row, rowIndex) => b[0].map((_, columnIndex) =>
    row.reduce((sum, value, innerIndex) => sum + value * b[innerIndex][columnIndex], 0)
  ));
}

function rotationY(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
}

function rotationZ(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

function assertMatrixClose(actual, expected, message) {
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      assert.ok(Math.abs(actual[row][column] - expected[row][column]) < 1e-10,
        `${message} (row ${row}, column ${column})`);
    }
  }
}

// The legacy-to-engineering conversion swaps Y and Z. This reflection has
// determinant -1, so active right-hand rotation signs reverse under mapping.
const swapYZ = [[1, 0, 0], [0, 0, 1], [0, 1, 0]];
const matrixAngle = 0.37;
assertMatrixClose(
  multiplyMatrices(multiplyMatrices(swapYZ, rotationY(matrixAngle)), swapYZ),
  rotationZ(-matrixAngle),
  "Legacy +Y rotation must map to the opposite-signed engineering Z rotation"
);
assertMatrixClose(
  multiplyMatrices(multiplyMatrices(swapYZ, rotationZ(matrixAngle)), swapYZ),
  rotationY(-matrixAngle),
  "Legacy +Z rotation must map to the opposite-signed engineering Y rotation"
);

function average(points) {
  return points.reduce((sum, p) => ({
    x: sum.x + p.x / points.length,
    y: sum.y + p.y / points.length,
    z: sum.z + p.z / points.length
  }), { x: 0, y: 0, z: 0 });
}

function assertOutwardFaceWinding(model, label) {
  const interior = average(model.vertices);
  for (let faceIndex = 0; faceIndex < model.faces.length; faceIndex += 1) {
    const face = model.faces[faceIndex];
    assert.ok(face.length >= 3, `${label}: face ${faceIndex} has fewer than 3 vertices`);
    const a = model.vertices[face[0]];
    const b = model.vertices[face[1]];
    const c = model.vertices[face[2]];
    const normal = cross(subtract(b, a), subtract(c, a));
    const faceCenter = average(face.map(index => model.vertices[index]));
    assert.ok(
      dot(normal, subtract(faceCenter, interior)) > EPS,
      `${label}: face ${faceIndex} normal is not outward after coordinate conversion`
    );
  }
}

function renderView(model, view, label, requireHidden = false) {
  const container = { innerHTML: "" };
  drawProjection(container, model.vertices, view, model);
  assert.match(container.innerHTML, /<svg[\s\S]*<\/svg>/, `${label}: ${view} SVG did not render`);
  assert.match(container.innerHTML, /stroke="#26364d"/, `${label}: ${view} has no visible solid edges`);
  if (requireHidden) {
    assert.match(container.innerHTML, /stroke="#64748b"/, `${label}: ${view} should include hidden edges from this oblique orientation`);
  }
}

const cases = [
  ["cube", { edgeLength: 30 }],
  ["cuboid", { length: 40, breadth: 30, height: 50 }],
  ["cylinder", { radius: 15, height: 45 }],
  ["cone", { radius: 15, height: 45 }],
  ["prism", { sideCount: 5, sideLength: 18, height: 45 }],
  ["pyramid", { sideCount: 5, sideLength: 18, height: 45 }],
  ["tetrahedron", { edgeLength: 30 }],
  ["octahedron", { edgeLength: 30 }]
];

for (const [solidShape, dimensions] of cases) {
  const legacy = createSolid({
    solidShape,
    ...dimensions,
    placementMode: "free",
    positionX: 0,
    distanceFromVP: 30,
    distanceFromHP: 0
  });
  const model = toEngineeringCoordinateModel(legacy);
  const label = solidShape;

  assert.ok(Math.abs(bounds(model.vertices, "y").min) < EPS, `${label}: bottom is not on HP (y=0)`);
  assert.ok(Math.abs(bounds(model.vertices, "z").min - 30) < EPS, `${label}: front clearance is not measured from VP (z=0)`);
  assertOutwardFaceWinding(model, label);

  for (const view of ["plan", "elevation", "side"]) {
    renderView(model, view, label);
  }
}

// The axis convention is checked with a non-square cuboid so swapped depth and
// height cannot accidentally pass as a visually similar cube.
const cuboid = toEngineeringCoordinateModel(createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  distanceFromVP: 30,
  distanceFromHP: 0
}));
assert.ok(Math.abs(bounds(cuboid.vertices, "x").span - 40) < EPS, "Cuboid X span must equal length");
assert.ok(Math.abs(bounds(cuboid.vertices, "y").span - 50) < EPS, "Cuboid Y span must equal height");
assert.ok(Math.abs(bounds(cuboid.vertices, "z").span - 30) < EPS, "Cuboid Z span must equal breadth/depth");

const plan = cuboid.vertices.map(point => projectPoint(point, "plan"));
const elevation = cuboid.vertices.map(point => projectPoint(point, "elevation"));
const side = cuboid.vertices.map(point => projectPoint(point, "side"));
assert.ok(Math.abs(bounds(plan, "x").span - 40) < EPS && Math.abs(bounds(plan, "y").span - 30) < EPS, "Top view must show X-Z footprint");
assert.ok(Math.abs(bounds(elevation, "x").span - 40) < EPS && Math.abs(bounds(elevation, "y").span - 50) < EPS, "Front view must show X-Y elevation");
assert.ok(Math.abs(bounds(side, "x").span - 30) < EPS && Math.abs(bounds(side, "y").span - 50) < EPS, "Right-side view must show Z-Y profile");

// Resting and angled solids retain the requested datum clearances.
for (const restingCondition of ["base", "face", "edge", "vertex"]) {
  const restingLegacy = createSolid({
    solidShape: "cube",
    edgeLength: 30,
    placementMode: "resting",
    restingCondition,
    distanceFromVP: 25,
    distanceFromHP: 0
  });
  const resting = toEngineeringCoordinateModel(restingLegacy);
  assert.ok(Math.abs(bounds(resting.vertices, "y").min) < EPS, `Cube resting on ${restingCondition}: HP contact incorrect`);
  assert.ok(Math.abs(bounds(resting.vertices, "z").min - 25) < EPS, `Cube resting on ${restingCondition}: VP clearance incorrect`);
  assertOutwardFaceWinding(resting, `cube resting-${restingCondition}`);
}

const tiltedLegacy = createSolid({
  solidShape: "prism",
  sideCount: 5,
  sideLength: 18,
  height: 45,
  placementMode: "resting",
  restingCondition: "face",
  restingAngleHP: 18,
  restingAngleVP: 22,
  distanceFromVP: 17,
  distanceFromHP: 4
});
const tilted = toEngineeringCoordinateModel(tiltedLegacy);
assert.ok(Math.abs(bounds(tilted.vertices, "y").min - 4) < EPS, "Tilted prism HP clearance incorrect");
assert.ok(Math.abs(bounds(tilted.vertices, "z").min - 17) < EPS, "Tilted prism VP clearance incorrect");
assertOutwardFaceWinding(tilted, "tilted prism");
for (const view of ["plan", "elevation", "side"]) renderView(tilted, view, "tilted prism");

const obliqueCuboid = toEngineeringCoordinateModel(createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  distanceFromVP: 30,
  distanceFromHP: 0,
  rotationX: 20,
  rotationY: 30,
  rotationZ: 15
}));
for (const view of ["plan", "elevation", "side"]) {
  renderView(obliqueCuboid, view, "oblique cuboid", true);
}

// A non-solid model keeps its existing face/triangle data and plane conversion.
const planeFixture = {
  type: "polygon-lamina",
  vertices: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { x: 7, y: 8, z: 9 }],
  faces: [[0, 1, 2]],
  triangles: [0, 1, 2]
};
const convertedPlane = toEngineeringCoordinateModel(planeFixture);
assert.deepEqual(convertedPlane.faces, planeFixture.faces, "Plane face order must remain untouched");
assert.deepEqual(convertedPlane.triangles, planeFixture.triangles, "Plane triangle order must remain untouched");
assert.deepEqual(convertedPlane.vertices[0], { x: 1, y: 3, z: 2 }, "Plane coordinate conversion must remain unchanged");

// Section geometry is produced in the original internal basis, then receives
// the same winding correction at the public coordinate boundary.
const sectionLegacy = applySectionToSolid(createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  distanceFromVP: 30,
  distanceFromHP: 0
}), {
  referenceMode: "centroid",
  angleHP: 30,
  angleVP: 90,
  retainedSide: "below",
  showPlane: true,
  showHatching: true
});
const sectioned = toEngineeringCoordinateModel(sectionLegacy);
assertOutwardFaceWinding(sectioned, "sectioned cuboid");
for (const view of ["plan", "elevation", "side"]) renderView(sectioned, view, "sectioned cuboid");

// A perpendicular-to-HP cut is positioned by signed distance from the
// volume-centroid vertical axis, independent of the other reference selector.
const offsetSectionBase = createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  distanceFromVP: 30,
  distanceFromHP: 0
});
const offsetAxisCenter = average(offsetSectionBase.vertices);
const offsetSectionOptions = {
  referenceMode: "center",
  angleHP: 90,
  angleVP: 90,
  retainedSide: "below",
  showPlane: true,
  showHatching: true
};
const positiveOffsetSection = applySectionToSolid(offsetSectionBase, {
  ...offsetSectionOptions,
  axisOffset: 8
});
const negativeOffsetSection = applySectionToSolid(offsetSectionBase, {
  ...offsetSectionOptions,
  axisOffset: -8
});
const signedPlaneDistance = section => dot(
  section.section.plane.normal,
  subtract(offsetAxisCenter, section.section.plane.point)
);
assert.ok(Math.abs(signedPlaneDistance(positiveOffsetSection) + 8) < EPS,
  "Positive offset must shift the vertical cut plane eight units along its normal from the central axis");
assert.ok(Math.abs(signedPlaneDistance(negativeOffsetSection) - 8) < EPS,
  "Negative offset must shift the vertical cut plane eight units opposite its normal from the central axis");
assert.ok(Math.abs(
  positiveOffsetSection.section.capPolygon[0].x -
  negativeOffsetSection.section.capPolygon[0].x
) > 1,
"Opposite signed offsets must produce different section locations");
for (const [offset, section] of [[8, positiveOffsetSection], [-8, negativeOffsetSection]]) {
  const publicSection = toEngineeringCoordinateModel(section);
  assertOutwardFaceWinding(publicSection, `section offset ${offset}`);
  for (const view of ["plan", "elevation", "side"]) {
    renderView(publicSection, view, `section offset ${offset}`);
  }
}
assert.ok(
  JSON.stringify(toEngineeringCoordinateModel(positiveOffsetSection).projections.plan) !==
    JSON.stringify(toEngineeringCoordinateModel(negativeOffsetSection).projections.plan),
  "Plan projection coordinates must change with the signed section offset"
);
const nonPerpendicularOffsetSection = applySectionToSolid(createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  distanceFromVP: 30,
  distanceFromHP: 0
}), {
  ...offsetSectionOptions,
  referenceMode: "centroid",
  angleHP: 30,
  axisOffset: 12
});
assert.deepEqual(nonPerpendicularOffsetSection.vertices, sectionLegacy.vertices,
  "The new central-axis offset must not change cuts at other HP angles");

// A VP-oriented solid remains sectionable and retains both datum clearances.
const vpSectionedLegacy = applySectionToSolid(createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  placementMode: "resting",
  restingCondition: "base",
  supportPlane: "VP",
  distanceFromVP: 0,
  distanceFromHP: 9
}), {
  referenceMode: "centroid",
  angleHP: 30,
  angleVP: 90,
  retainedSide: "below",
  showPlane: true,
  showHatching: true
});
const vpSectioned = toEngineeringCoordinateModel(vpSectionedLegacy);
assert.ok(Math.abs(bounds(vpSectioned.vertices, "y").min - 9) < EPS, "VP sectioning must preserve the HP clearance");
assert.ok(Math.abs(bounds(vpSectioned.vertices, "z").min) < EPS, "VP sectioning must preserve the VP clearance");
assertOutwardFaceWinding(vpSectioned, "VP-sectioned cuboid");
for (const view of ["plan", "elevation", "side"]) renderView(vpSectioned, view, "VP-sectioned cuboid");

console.log("PASS: 8 solid types, all 3 orthographic views, outward face winding, resting conditions, angled placement and sectioned solid.");

// VP support is generated against legacy Y=0 and remains independent of the
// HP datum (legacy Z=0). Each selectable contact feature sits on VP.
for (const [solidShape, dimensions] of cases) {
  for (const restingCondition of ["base", "face", "edge", "vertex"]) {
    const vpLegacy = createSolid({
      solidShape,
      ...dimensions,
      placementMode: "resting",
      restingCondition,
      supportPlane: "VP",
      distanceFromVP: 0,
      distanceFromHP: 12
    });
    const vpModel = toEngineeringCoordinateModel(vpLegacy);
    assert.ok(
      Math.abs(bounds(vpModel.vertices, "z").min) < EPS,
      `${solidShape} VP ${restingCondition}: contact is not on VP (z=0)`
    );
    assert.ok(
      Math.abs(bounds(vpModel.vertices, "y").min - 12) < EPS,
      `${solidShape} VP ${restingCondition}: HP clearance was not preserved`
    );
    const contactIndices = vpModel.contact?.indices || [];
    for (const index of contactIndices) {
      assert.ok(
        Math.abs(vpModel.vertices[index].z) < EPS,
        `${solidShape} VP ${restingCondition}: selected contact feature detached from VP`
      );
    }
    assertOutwardFaceWinding(vpModel, `${solidShape} VP ${restingCondition}`);
    for (const view of ["plan", "elevation", "side"]) {
      renderView(vpModel, view, `${solidShape} VP ${restingCondition}`);
    }
  }
}

// Angled VP resting preserves both independent datum clearances for every
// compatible contact configuration. Some smooth curved solids cannot keep
// the automatically selected base-ring edge/vertex as a left-right VP hinge;
// those combinations must fail visibly instead of penetrating VP.
for (const [solidShape, dimensions] of cases) {
  for (const restingCondition of ["base", "face", "edge", "vertex"]) {
    const buildAngled = () => toEngineeringCoordinateModel(createSolid({
      solidShape,
      ...dimensions,
      placementMode: "resting",
      restingCondition,
      supportPlane: "VP",
      restingAngleHP: 13,
      restingAngleVP: 21,
      distanceFromVP: 7,
      distanceFromHP: 11
    }));
    const incompatibleAutomaticContact =
      (solidShape === "cylinder" || solidShape === "cone") &&
      (restingCondition === "edge" || restingCondition === "vertex");

    if (incompatibleAutomaticContact) {
      assert.throws(buildAngled, /cannot preserve the requested inclination without the solid passing through VP/,
        `${solidShape} angled VP ${restingCondition}: incompatible hinge must be reported`);
      continue;
    }

    const angledResting = buildAngled();
    assert.ok(
      Math.abs(bounds(angledResting.vertices, "z").min - 7) < EPS,
      `${solidShape} angled VP ${restingCondition}: VP clearance changed`
    );
    assert.ok(
      Math.abs(bounds(angledResting.vertices, "y").min - 11) < EPS,
      `${solidShape} angled VP ${restingCondition}: HP clearance changed`
    );
    assert.ok(angledResting.vertices.every(point => point.z >= 7 - EPS),
      `${solidShape} angled VP ${restingCondition}: solid must not penetrate VP`);
    assert.ok(angledResting.vertices.every(point => point.y >= 11 - EPS),
      `${solidShape} angled VP ${restingCondition}: solid must not penetrate HP`);
    assertOutwardFaceWinding(angledResting, `${solidShape} angled VP ${restingCondition}`);
  }
}

// VP inclination rotations and both independent clearances are applied after
// rotation, so the object remains within the positive HP/VP half-spaces.
const angledVP = toEngineeringCoordinateModel(createSolid({
  solidShape: "prism",
  sideCount: 5,
  sideLength: 18,
  height: 45,
  placementMode: "resting",
  restingCondition: "face",
  supportPlane: "VP",
  restingAngleHP: 16,
  restingAngleVP: 24,
  distanceFromVP: 7,
  distanceFromHP: 11
}));
assert.ok(Math.abs(bounds(angledVP.vertices, "z").min - 7) < EPS, "Angled VP prism must retain VP clearance");
assert.ok(Math.abs(bounds(angledVP.vertices, "y").min - 11) < EPS, "Angled VP prism must retain HP clearance");
assertOutwardFaceWinding(angledVP, "angled VP prism");

// VP Z rotation uses an external axis through the nearest VP-side point, not
// the centroid. It remains tied to the requested VP clearance after rotation.
const vpUnrotated = toEngineeringCoordinateModel(createSolid({
  solidShape: "cylinder",
  radius: 14,
  height: 42,
  placementMode: "free",
  supportPlane: "VP",
  distanceFromVP: 23,
  distanceFromHP: 9
}));
const vpRotated = toEngineeringCoordinateModel(createSolid({
  solidShape: "cylinder",
  radius: 14,
  height: 42,
  placementMode: "free",
  supportPlane: "VP",
  distanceFromVP: 23,
  distanceFromHP: 9,
  rotationX: 11,
  rotationY: 17,
  rotationZ: 35
}));
assert.equal(vpRotated.rotationAxis, "VP-Z", "VP rotation metadata must identify the global-Z pivot");
assert.ok(vpRotated.rotationPivot, "VP Z rotation must expose its external pivot");
assert.ok(Math.abs(vpRotated.rotationPivot.z - 23) < EPS, "VP pivot must remain on the nearest VP-side clearance");
assert.ok(Math.abs(bounds(vpRotated.vertices, "z").min - 23) < EPS, "Combined VP rotation must preserve VP clearance");
assert.ok(Math.abs(bounds(vpRotated.vertices, "y").min - 9) < EPS, "Combined VP rotation must preserve HP clearance");
const center = model => average(model.vertices);
const unrotatedCenter = center(vpUnrotated);
const rotatedCenter = center(vpRotated);
assert.ok(
  Math.hypot(
    rotatedCenter.x - unrotatedCenter.x,
    rotatedCenter.y - unrotatedCenter.y,
    rotatedCenter.z - unrotatedCenter.z
  ) > 0.1,
  "VP Z pivot must move the cylinder as a whole instead of spinning it around its centre"
);

// Check that each VP free-rotation control keeps its agreed global axis.
const axisSource = createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  supportPlane: "VP",
  distanceFromVP: 23,
  distanceFromHP: 9
});
const vectorBetween = (model, a, b) => subtract(model.vertices[b], model.vertices[a]);
const sourceEdge = vectorBetween(axisSource, 0, 1);
const axisAngle = 29 * Math.PI / 180;
const xAxisModel = createSolid({
  solidShape: "cuboid", length: 40, breadth: 30, height: 50,
  supportPlane: "VP", distanceFromVP: 23, distanceFromHP: 9, rotationX: 29
});
const xAxisEdge = vectorBetween(xAxisModel, 0, 1);
assert.ok(Math.abs(xAxisEdge.x - sourceEdge.x) < EPS, "VP X rotation must keep the global X component fixed");
assert.ok(Math.abs(xAxisEdge.y - (sourceEdge.y * Math.cos(axisAngle) - sourceEdge.z * Math.sin(axisAngle))) < EPS, "VP X rotation must use the global X-axis formula");
assert.ok(Math.abs(xAxisEdge.z - (sourceEdge.y * Math.sin(axisAngle) + sourceEdge.z * Math.cos(axisAngle))) < EPS, "VP X rotation must use the global X-axis formula");

const yAxisModel = createSolid({
  solidShape: "cuboid", length: 40, breadth: 30, height: 50,
  supportPlane: "VP", distanceFromVP: 23, distanceFromHP: 9, rotationY: 29
});
const yAxisEdge = vectorBetween(yAxisModel, 0, 1);
assert.ok(Math.abs(yAxisEdge.z - sourceEdge.z) < EPS, "VP Y rotation must preserve the global Y-axis component");
assert.ok(Math.abs(yAxisEdge.x - (sourceEdge.x * Math.cos(axisAngle) + sourceEdge.y * Math.sin(axisAngle))) < EPS, "VP Y rotation must use the global Y-axis formula");
assert.ok(Math.abs(yAxisEdge.y - (-sourceEdge.x * Math.sin(axisAngle) + sourceEdge.y * Math.cos(axisAngle))) < EPS, "VP Y rotation must use the global Y-axis formula");

const zAxisModel = createSolid({
  solidShape: "cuboid", length: 40, breadth: 30, height: 50,
  supportPlane: "VP", distanceFromVP: 23, distanceFromHP: 9, rotationZ: 29
});
assert.ok(
  zAxisModel.vertices.every((point, index) => Math.abs(point.y - axisSource.vertices[index].y) < EPS),
  "VP Z rotation must preserve each point's VP distance while rotating about the nearest-point pivot"
);
const nearestSourceIndex = axisSource.vertices.reduce(
  (best, point, index, points) => point.y < points[best].y ? index : best, 0
);
assert.ok(
  Math.hypot(
    zAxisModel.vertices[nearestSourceIndex].x - zAxisModel.rotationPivot.x,
    zAxisModel.vertices[nearestSourceIndex].y - zAxisModel.rotationPivot.y,
    zAxisModel.vertices[nearestSourceIndex].z - zAxisModel.rotationPivot.z
  ) < EPS,
  "VP Z rotation must keep the selected nearest VP-side pivot fixed"
);

// Switching the selected support plane swaps the two independent offsets so
// the selected datum becomes the zero clearance and the previous height/front
// offset is retained as the new secondary clearance.
const vpOffsetInput = { value: "30" };
const hpOffsetInput = { value: "0" };
swapDatumOffsetInputs(vpOffsetInput, hpOffsetInput);
assert.equal(vpOffsetInput.value, "0", "Switching HP -> VP should bring the VP clearance to zero");
assert.equal(hpOffsetInput.value, "30", "Switching HP -> VP should preserve the previous front offset as height");
swapDatumOffsetInputs(vpOffsetInput, hpOffsetInput);
assert.equal(vpOffsetInput.value, "30", "Switching VP -> HP should restore the front offset");
assert.equal(hpOffsetInput.value, "0", "Switching VP -> HP should bring the HP clearance to zero");
vpOffsetInput.value = "42";
hpOffsetInput.value = "17";
swapDatumOffsetInputs(vpOffsetInput, hpOffsetInput);
assert.equal(vpOffsetInput.value, "17", "Custom HP/VP clearances should swap without being discarded");
assert.equal(hpOffsetInput.value, "42", "Custom HP/VP clearances should both be preserved");

// VP laminae use two independent controls: angleToHP aligns the reference
// base in its VP/front projection, while angleToVP inclines the lamina about
// that base (or its corner-contact reference feature).
function lineAngleWithHP(a, b) {
  const d = subtract(b, a);
  const length = Math.hypot(d.x, d.y, d.z);
  return Math.asin(Math.min(1, Math.abs(d.y) / length)) * 180 / Math.PI;
}

function lineAngleWithVP(a, b) {
  const d = subtract(b, a);
  const length = Math.hypot(d.x, d.y, d.z);
  return Math.asin(Math.min(1, Math.abs(d.z) / length)) * 180 / Math.PI;
}

function projectedFrontAngleWithHP(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.atan2(Math.abs(dy), Math.abs(dx)) * 180 / Math.PI;
}

function planeInclinationToVP(vertices) {
  const origin = vertices[0];
  let normal;
  for (let i = 1; i < vertices.length - 1; i += 1) {
    const candidate = cross(
      subtract(vertices[i], origin),
      subtract(vertices[i + 1], origin)
    );
    const magnitude = Math.hypot(candidate.x, candidate.y, candidate.z);
    if (magnitude > EPS) { normal = candidate; break; }
  }
  assert.ok(normal, "Lamina plane must have a measurable normal");
  const magnitude = Math.hypot(normal.x, normal.y, normal.z);
  return Math.acos(Math.min(1, Math.abs(normal.z) / magnitude)) * 180 / Math.PI;
}

// For a circular lamina, vertex 0 is contact point A and vertex 48 is its
// diametrically opposite point B. Verify the true 3D AB angle with VP and the
// selected support clearances in each support-plane configuration.
const hpCircle = toEngineeringCoordinateModel(createLamina({
  shape: "circle",
  radius: 12,
  supportPlane: "HP",
  placementMode: "resting",
  angleToVP: 35,
  angleToHP: 20,
  distanceFromVP: 25,
  distanceFromHP: 0,
  inclinationDirection: "towards-vp"
}));
const hpCircleA = hpCircle.vertices[0];
const hpCircleB = hpCircle.vertices[48];
assert.ok(Math.abs(lineAngleWithVP(hpCircleA, hpCircleB) - 35) < 1e-5,
  "HP-supported circle diameter AB must make the entered true 3D angle with VP");
assert.ok(Math.abs(lineAngleWithHP(hpCircleA, hpCircleB) - 20) < 1e-5,
  "HP-supported circle diameter AB must retain the entered HP inclination");
assert.ok(Math.abs(hpCircleA.y) < EPS && Math.abs(bounds(hpCircle.vertices, "y").min) < EPS,
  "HP-supported circle contact point A must remain on HP");
assert.ok(Math.abs(bounds(hpCircle.vertices, "z").min - 25) < EPS,
  "HP-supported circle must retain its independent VP clearance");
for (const view of ["plan", "elevation", "side"]) renderView(hpCircle, view, "HP circle angle");

const vpCircle = toEngineeringCoordinateModel(createLamina({
  shape: "circle",
  radius: 12,
  supportPlane: "VP",
  angleToVP: 28,
  angleToHP: 37,
  distanceFromVP: 0,
  distanceFromHP: 8
}));
const vpCircleA = vpCircle.vertices[0];
const vpCircleB = vpCircle.vertices[48];
assert.ok(Math.abs(lineAngleWithVP(vpCircleA, vpCircleB) - 28) < 1e-5,
  "VP-supported circle diameter AB must make the entered true angle with VP");
assert.ok(Math.abs(vpCircleA.z) < EPS && Math.abs(bounds(vpCircle.vertices, "z").min) < EPS,
  "VP-supported circle contact point A must remain on VP");
assert.ok(Math.abs(bounds(vpCircle.vertices, "y").min - 8) < EPS,
  "VP-supported circle must retain its independent HP clearance");
for (const view of ["plan", "elevation", "side"]) renderView(vpCircle, view, "VP circle angle");

assert.throws(() => createLamina({
  shape: "circle",
  supportPlane: "HP",
  angleToVP: 71,
  angleToHP: 20
}), /cannot exceed 70/,
"An HP circle angle with VP must respect the geometric limit imposed by its HP inclination");
assert.equal(createLamina({ shape: "circle" }).parameters.angleToVP, 0,
  "The default HP circle diameter angle with VP must be feasible");

for (const shape of ["polygon", "circle"]) {
  const vpLamina = toEngineeringCoordinateModel(createLamina({
    shape,
    sideCount: 5,
    sideLength: 20,
    radius: 12,
    supportPlane: "VP",
    angleToVP: 0,
    angleToHP: 90,
    distanceFromVP: 0,
    distanceFromHP: 8
  }));
  assert.ok(Math.abs(bounds(vpLamina.vertices, "z").min) < EPS,
    `${shape} VP lamina must touch VP`);
  assert.ok(Math.abs(bounds(vpLamina.vertices, "y").min - 8) < EPS,
    `${shape} VP lamina must retain HP distance`);
  assert.ok(Math.abs(bounds(vpLamina.vertices, "z").span) < EPS,
    `${shape} VP lamina at 0° inclination must lie in VP`);
  assert.ok(bounds(vpLamina.vertices, "x").span > 0,
    `${shape} VP lamina must retain its true front-view width`);
}

// VP side contact: HP angle rotates AB to the requested true angle with HP;
// VP angle tilts the sheet around AB without changing AB's direction/length.
const sideVPLamina = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "side", sideCount: 5,
  angleToHP: 37, angleToVP: 28,
  distanceFromVP: 0, distanceFromHP: 14
}));
const sideA = sideVPLamina.vertices[0];
const sideB = sideVPLamina.vertices[1];
assert.ok(Math.abs(sideA.z) < EPS && Math.abs(sideB.z) < EPS,
  "VP side-contact edge AB must remain on VP");
assert.ok(Math.abs(lineAngleWithHP(sideA, sideB) - 37) < 1e-5,
  "VP side-contact base AB must make the exact entered angle with HP");
assert.ok(Math.abs(planeInclinationToVP(sideVPLamina.vertices) - 28) < 1e-5,
  "VP side-contact lamina must make the exact entered inclination with VP");
assert.ok(sideVPLamina.vertices.every(point => point.z >= -EPS),
  "VP side lamina must remain in front of VP");
assert.ok(Math.abs(bounds(sideVPLamina.vertices, "y").min - 14) < EPS,
  "VP side lamina HP clearance incorrect");

const sideVPLaminaTiltedMore = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "side", sideCount: 5,
  angleToHP: 37, angleToVP: 61,
  distanceFromVP: 0, distanceFromHP: 14
}));
const sideBaseVector = subtract(sideVPLamina.vertices[1], sideVPLamina.vertices[0]);
const sideBaseVectorAfterTilt = subtract(sideVPLaminaTiltedMore.vertices[1], sideVPLaminaTiltedMore.vertices[0]);
assert.ok(Math.hypot(
  sideBaseVector.x - sideBaseVectorAfterTilt.x,
  sideBaseVector.y - sideBaseVectorAfterTilt.y,
  sideBaseVector.z - sideBaseVectorAfterTilt.z
) < EPS, "Changing the VP inclination must keep side AB's base vector intact");

// The regular hexagon side-resting rule: opposite side DE remains parallel to AB.
const hexSide = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "side", sideCount: 6,
  angleToHP: 42, angleToVP: 31, distanceFromVP: 0, distanceFromHP: 6
}));
const ab = subtract(hexSide.vertices[1], hexSide.vertices[0]);
const de = subtract(hexSide.vertices[4], hexSide.vertices[3]);
const abdeCross = cross(ab, de);
assert.ok(Math.hypot(abdeCross.x, abdeCross.y, abdeCross.z) < EPS,
  "For a hexagonal lamina resting on AB, opposite side DE must remain parallel to AB");

// Pentagon corner A: opposite side CD is the reference base and is
// perpendicular to XY by default. The HP angle changes CD; VP angle tilts
// the lamina while A remains the VP contact point.
const pentagonCorner = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "corner", sideCount: 5,
  angleToHP: 90, angleToVP: 35, distanceFromVP: 0, distanceFromHP: 9
}));
assert.ok(Math.abs(pentagonCorner.vertices[0].z) < EPS,
  "Pentagon corner A must remain on VP");
assert.ok(pentagonCorner.vertices.slice(1).every(point => point.z > EPS),
  "Pentagon corner A should be the unique VP contact when inclined");
assert.ok(Math.abs(lineAngleWithHP(pentagonCorner.vertices[2], pentagonCorner.vertices[3]) - 90) < 1e-5,
  "For pentagon corner A, opposite side CD must be perpendicular to XY");
assert.ok(Math.abs(planeInclinationToVP(pentagonCorner.vertices) - 35) < 1e-5,
  "Pentagon corner lamina must have the requested VP inclination");

const pentagonCornerCustomBase = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "corner", sideCount: 5,
  angleToHP: 24, angleToVP: 35, distanceFromVP: 0, distanceFromHP: 9
}));
assert.ok(Math.abs(lineAngleWithHP(pentagonCornerCustomBase.vertices[2], pentagonCornerCustomBase.vertices[3]) - 24) < 1e-5,
  "Pentagon opposite side CD must rotate to the exact custom HP angle");
const pentagonCornerLessTilt = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "corner", sideCount: 5,
  angleToHP: 24, angleToVP: 12, distanceFromVP: 0, distanceFromHP: 9
}));
const pentagonBaseAt35 = subtract(pentagonCornerCustomBase.vertices[3], pentagonCornerCustomBase.vertices[2]);
const pentagonBaseAt12 = subtract(pentagonCornerLessTilt.vertices[3], pentagonCornerLessTilt.vertices[2]);
assert.ok(Math.hypot(
  pentagonBaseAt35.x - pentagonBaseAt12.x,
  pentagonBaseAt35.y - pentagonBaseAt12.y,
  pentagonBaseAt35.z - pentagonBaseAt12.z
) < EPS, "Changing the VP inclination must preserve the pentagon's opposite-base direction and length");

// Hexagon corner A: opposite corner D is aligned with A in the front/VP
// projection. Its projected AD line remains parallel to XY at the default
// 0° reference angle while the plane inclines independently.
const hexagonCorner = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "corner", sideCount: 6,
  angleToHP: 0, angleToVP: 32, distanceFromVP: 0, distanceFromHP: 11
}));
assert.ok(Math.abs(hexagonCorner.vertices[0].z) < EPS,
  "Hexagon corner A must remain on VP");
assert.ok(hexagonCorner.vertices.slice(1).every(point => point.z > EPS),
  "Hexagon corner A should be the unique VP contact when inclined");
assert.ok(Math.abs(projectedFrontAngleWithHP(hexagonCorner.vertices[0], hexagonCorner.vertices[3])) < 1e-5,
  "Hexagon diagonal AD must be parallel to XY in its VP/front projection");
assert.ok(Math.abs(planeInclinationToVP(hexagonCorner.vertices) - 32) < 1e-5,
  "Hexagon corner lamina must have the requested VP inclination");

const hexagonCornerCustomBase = toEngineeringCoordinateModel(createLamina({
  supportPlane: "VP", contactMode: "corner", sideCount: 6,
  angleToHP: 41, angleToVP: 32, distanceFromVP: 0, distanceFromHP: 11
}));
assert.ok(Math.abs(projectedFrontAngleWithHP(hexagonCornerCustomBase.vertices[0], hexagonCornerCustomBase.vertices[3]) - 41) < 1e-5,
  "Hexagon diagonal AD's VP projection must rotate to the exact HP alignment angle");

// Automatic reference alignment for regular polygons: odd n uses the
// opposite side; even n uses the opposite diagonal. Check 3..20 sides at
// multiple independent HP/VP angles and both rise directions.
for (let sideCount = 3; sideCount <= 20; sideCount += 1) {
  for (const contactMode of ["side", "corner"]) {
    for (const angleToHP of [0, 27, 63, 90]) {
      for (const angleToVP of [0, 29, 74, 90]) {
        for (const inclinationDirection of ["towards-vp", "away-from-vp"]) {
          const model = toEngineeringCoordinateModel(createLamina({
            supportPlane: "VP", contactMode, sideCount, sideLength: 25,
            angleToHP, angleToVP,
            distanceFromVP: 0, distanceFromHP: 7,
            inclinationDirection
          }));
          assert.ok(model.vertices.every(point => point.z >= -EPS),
            `${sideCount}-gon ${contactMode} VP must not cross VP`);
          assert.ok(Math.abs(bounds(model.vertices, "z").min) < EPS,
            `${sideCount}-gon ${contactMode} must retain VP contact`);
          assert.ok(Math.abs(bounds(model.vertices, "y").min - 7) < EPS,
            `${sideCount}-gon ${contactMode} must preserve HP clearance`);
          assert.ok(Math.abs(planeInclinationToVP(model.vertices) - angleToVP) < 1e-5,
            `${sideCount}-gon ${contactMode} must independently apply its VP inclination`);
        }
      }
    }
  }
}

assert.equal(createLamina({ supportPlane: "VP", contactMode: "corner", sideCount: 6 }).parameters.angleToHP, 0,
  "Hexagon corner mode should default diagonal AD parallel to XY");
assert.equal(createLamina({ supportPlane: "VP", contactMode: "corner", sideCount: 5 }).parameters.angleToHP, 90,
  "Pentagon corner mode should default opposite side CD perpendicular to XY");
assert.equal(createLamina({ supportPlane: "VP", contactMode: "side", sideCount: 6 }).parameters.angleToHP, 90,
  "Hexagon side mode should keep side AB perpendicular to HP by default");

console.log("PASS: VP solid support and rotations; independent VP lamina base alignment and plane inclination; pentagon/hexagon reference features; corner/side contact and clearances.");


// The 3D projection overlay must respect each plane toggle independently and
// should draw projectors only when their separate checkbox is enabled.
class MockGroup {
  constructor() { this.children = []; this.visible = true; }
  add(...items) { this.children.push(...items); }
  remove(item) { this.children = this.children.filter(child => child !== item); }
}
class MockBufferGeometry {
  setFromPoints(points) { this.points = points; return this; }
  dispose() {}
}
class MockLineMaterial {
  constructor(options) { this.options = options; }
  dispose() {}
}
class MockLineSegments {
  constructor(geometry, material) {
    this.geometry = geometry;
    this.material = material;
  }
  computeLineDistances() { this.hasLineDistances = true; }
}
class MockVector3 {
  constructor(x, y, z) { Object.assign(this, { x, y, z }); }
}
const mockTHREE = {
  Group: MockGroup,
  BufferGeometry: MockBufferGeometry,
  LineBasicMaterial: MockLineMaterial,
  LineDashedMaterial: MockLineMaterial,
  LineSegments: MockLineSegments,
  Vector3: MockVector3
};
const overlayScene = new MockGroup();
const overlays = createProjectionOverlays(mockTHREE, overlayScene);
const overlayFixture = toEngineeringCoordinateModel(createSolid({
  solidShape: "cuboid",
  length: 40,
  breadth: 30,
  height: 50,
  distanceFromVP: 18,
  distanceFromHP: 9
}));
overlays.update(overlayFixture, { hp: true, vp: false, projectors: true });
assert.equal(overlays.hpGroup.visible, true, "HP overlay must be independently enabled");
assert.equal(overlays.vpGroup.visible, false, "VP overlay must remain disabled when HP is enabled alone");
assert.ok(overlays.hpGroup.children.length >= 2, "HP overlay should include outlines and perpendicular projectors");
assert.ok(overlays.hpGroup.children.some(child => child.material instanceof MockLineMaterial && "dashSize" in child.material.options), "HP projector lines should use dashed construction styling");
overlays.update(overlayFixture, { hp: false, vp: true, projectors: false });
assert.equal(overlays.hpGroup.visible, false, "HP overlay must turn off independently");
assert.equal(overlays.vpGroup.visible, true, "VP overlay must turn on independently");
assert.equal(overlays.hpGroup.children.length, 0, "Disabled HP overlay should be cleared");
assert.ok(overlays.vpGroup.children.length >= 1, "VP outline should be generated without projectors");

// Curved-solid overlay classification omits tessellation seams while retaining
// actual silhouette and rim edges, matching the existing orthographic renderer.
const curvedOverlayFixture = toEngineeringCoordinateModel(createSolid({
  solidShape: "cylinder",
  radius: 14,
  height: 42,
  supportPlane: "VP",
  distanceFromVP: 12,
  distanceFromHP: 7,
  rotationX: 17,
  rotationY: 13,
  rotationZ: 28
}));
for (const view of ["plan", "elevation"]) {
  const edgeClasses = [...classifyModelEdges(curvedOverlayFixture, view).values()];
  assert.ok(edgeClasses.includes(null), `${view}: internal curved mesh seams should be omitted`);
  assert.ok(edgeClasses.includes("visible"), `${view}: true curved silhouettes should remain visible`);
}

console.log("PASS: Independent HP/VP projection overlays, optional perpendicular projectors, and curved-solid seam filtering.");


// UI regressions: coordinate axes remain enabled by default; the pivot-axis
// overlay is scoped to solid mode; contact links expose actions but do not
// print the email address as visible copy.
const htmlSource = await readFile(new URL("./index.html", import.meta.url), "utf8");
const mainSource = await readFile(new URL("./main.js", import.meta.url), "utf8");
assert.match(htmlSource, /id="toggleCoordinateAxes" type="checkbox" checked/);
assert.match(htmlSource, /id="solidRestAngleHP"[^>]*min="-89" max="89"/,
  "HP angle input must accept signed values");
assert.match(htmlSource, /id="solidRestAngleVP"[^>]*min="-89" max="89"/,
  "VP angle input must accept signed values");
assert.ok(mainSource.includes("Positive VP inclination moves the right side away from VP"),
  "The VP resting hint must explain positive inclination moving the right side away from VP");
assert.ok(mainSource.includes("negative VP inclination moves the left side away from VP"),
  "The VP resting hint must explain negative inclination moving the left side away from VP");
assert.match(htmlSource, /id="imaginaryAxisToggleRow" class="toggle-row hidden"/);
assert.ok(mainSource.includes('$("imaginaryAxisToggleRow").classList.toggle("hidden", !solid);'));
assert.ok(!mainSource.includes("syncVPPlaneAnglePair"), "VP angle controls must not be coupled by a complementary-angle rule");
assert.ok(mainSource.includes('scene.axes.visible = e.target.checked;'));
assert.ok(mainSource.includes('const defaultBaseAngle = getDefaultVPBaseAngle();'),
  "Reset should restore the polygon-specific VP reference alignment");
assert.ok(mainSource.includes('vpBaseAngleCustomized = false;'),
  "Reset should return the VP reference angle to automatic mode");
const landingFooterMarkup = htmlSource.split('<footer class="landing-footer">')[1]?.split("</footer>")[0] || "";
const feedbackDialogMarkup = htmlSource.split('<dialog id="feedbackDialog"')[1]?.split("</dialog>")[0] || "";
const feedbackVisibleText = feedbackDialogMarkup.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]*>/g, " ");
assert.ok(!landingFooterMarkup.includes("landing-contact"), "Contact links must be removed from the landing-page footer");
assert.ok(landingFooterMarkup.includes("BUILT FOR CURIOUS MINDS"));
assert.ok(feedbackDialogMarkup.includes('href="mailto:3dtracex@gmail.com" aria-label="Email TRACE-X"'));
assert.ok(feedbackDialogMarkup.includes('href="https://www.instagram.com/_tracex/"'));
assert.ok(feedbackDialogMarkup.includes('aria-label="TRACE-X on Instagram"'));
assert.ok(!feedbackVisibleText.includes("3dtracex@gmail.com"), "Email address must not be printed as visible feedback-dialog copy");
assert.ok(!feedbackVisibleText.includes("_tracex"), "Instagram username must not be printed next to the icon");
assert.ok(feedbackDialogMarkup.includes('class="feedback-contact-link"'), "Contact actions should use icon-only links");
const landingCss = await readFile(new URL("./landing.css", import.meta.url), "utf8");
const workspaceCss = await readFile(new URL("./workspace.css", import.meta.url), "utf8");
assert.ok(!landingCss.includes(".landing-contact"), "Obsolete landing-page contact styles should be removed");
assert.ok(workspaceCss.includes(".feedback-contact-link svg"), "Feedback icon links must have dedicated styling");
console.log("PASS: coordinate-axis toggle, solid-only pivot-axis toggle, and icon-only feedback contact links.");

// Camera-reset regression: a short 450 ms ease-out moves to a slightly wider
// default frame, and any manual OrbitControls gesture cancels the animation.
const cameraSource = await readFile(new URL("./camera.js", import.meta.url), "utf8");
const sceneSource = await readFile(new URL("./scene.js", import.meta.url), "utf8");
assert.match(cameraSource, /DEFAULT_FRONT_OFFSET = \{ x: 0, y: 24\.2, z: 123\.2 \}/);
assert.match(cameraSource, /TRANSITION_DURATION = 800/,
  "Camera presets should use the smoother 800 ms transition");
assert.match(cameraSource, /RESET_TRANSITION_DURATION = 450/);
assert.match(cameraSource, /1 - Math\.pow\(1 - progress, 3\)/);
assert.ok(sceneSource.includes('resetCamera: () => rig.reset({ animate: true })'),
  "Workspace reset buttons should request the animated camera reset");

class TestVector3 {
  constructor(x = 0, y = 0, z = 0) { this.set(x, y, z); }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { return this.set(v.x, v.y, v.z); }
  clone() { return new TestVector3(this.x, this.y, this.z); }
  addScaledVector(v, scale) { this.x += v.x * scale; this.y += v.y * scale; this.z += v.z * scale; return this; }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  lerpVectors(a, b, alpha) {
    this.x = a.x + (b.x - a.x) * alpha;
    this.y = a.y + (b.y - a.y) * alpha;
    this.z = a.z + (b.z - a.z) * alpha;
    return this;
  }
  normalize() {
    const length = Math.hypot(this.x, this.y, this.z) || 1;
    this.x /= length; this.y /= length; this.z /= length;
    return this;
  }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  multiplyScalar(value) { this.x *= value; this.y *= value; this.z *= value; return this; }
  applyQuaternion() { return this; }
}
class TestQuaternion {
  clone() { return new TestQuaternion(); }
  copy() { return this; }
  setFromRotationMatrix() { return this; }
  slerpQuaternions() { return this; }
}
class TestMatrix4 { lookAt() { return this; } }
class TestPerspectiveCamera {
  constructor(fov, aspect, near, far) {
    Object.assign(this, { fov, aspect, near, far });
    this.position = new TestVector3();
    this.up = new TestVector3(0, 1, 0);
    this.quaternion = new TestQuaternion();
    this.isOrthographicCamera = false;
  }
  lookAt(target) { this.lookTarget = target.clone(); }
  updateProjectionMatrix() {}
  updateMatrixWorld() {}
}
class TestOrthographicCamera extends TestPerspectiveCamera {
  constructor(left, right, top, bottom, near, far) {
    super(42, 1, near, far);
    Object.assign(this, { left, right, top, bottom, isOrthographicCamera: true, zoom: 1 });
  }
}
class TestOrbitControls {
  constructor(camera) {
    this.camera = camera;
    this.target = new TestVector3();
    this.enableDamping = true;
    this.enabled = true;
    this.minDistance = 8;
    this.maxDistance = 2000;
    this.listeners = new Map();
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  dispatch(name) { this.listeners.get(name)?.({ type: name }); }
  update() { this.camera.lookAt(this.target); }
}
const orbitControlsMock = `class OrbitControls {
  constructor(camera) {
    this.camera = camera;
    this.object = camera;
    this.target = new camera.position.constructor();
    this.enableDamping = true;
    this.enabled = true;
    this.minDistance = 8;
    this.maxDistance = 2000;
    this.listeners = new Map();
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  dispatch(name) { this.listeners.get(name)?.({ type: name }); }
  update() { this.object.lookAt(this.target); }
}`;
const cameraModuleForTest = cameraSource.replace(
  /^import \{ OrbitControls \} from .*;\s*/m,
  orbitControlsMock + "\n"
);
const cameraModuleUrl = `data:text/javascript;base64,${Buffer.from(cameraModuleForTest).toString("base64")}`;
const { createCamera: createTestCamera } = await import(cameraModuleUrl);
const savedRaf = globalThis.requestAnimationFrame;
const savedCancelRaf = globalThis.cancelAnimationFrame;
const savedWindow = globalThis.window;
let nextRafId = 0;
const rafQueue = new Map();
globalThis.requestAnimationFrame = callback => {
  const id = ++nextRafId;
  rafQueue.set(id, callback);
  return id;
};
globalThis.cancelAnimationFrame = id => rafQueue.delete(id);
globalThis.window = { matchMedia: () => ({ matches: false }) };
function advanceCameraFrame(timestamp) {
  const entry = rafQueue.entries().next().value;
  assert.ok(entry, "Expected a pending camera animation frame");
  const [id, callback] = entry;
  rafQueue.delete(id);
  callback(timestamp);
}
try {
  const testRig = createTestCamera(
    {
      PerspectiveCamera: TestPerspectiveCamera,
      OrthographicCamera: TestOrthographicCamera,
      Vector3: TestVector3,
      Quaternion: TestQuaternion,
      Matrix4: TestMatrix4,
      MathUtils: {
        degToRad: degrees => degrees * Math.PI / 180,
        lerp: (start, end, alpha) => start + (end - start) * alpha
      }
    },
    { domElement: {} },
    { clientWidth: 800, clientHeight: 600 }
  );
  const targetBefore = testRig.controls.target.clone();
  const initialDistance = testRig.camera.position.distanceTo(targetBefore);
  const expectedResetDistance = Math.hypot(24.2, 123.2);
  assert.ok(Math.abs(initialDistance - expectedResetDistance) < 1e-8,
    "Initial camera distance should use the slightly wider reset framing");
  assert.ok(initialDistance > Math.hypot(22, 112) * 1.09,
    "Reset view should be about 10% farther away than the previous default");

  testRig.camera.position.set(160, 95, 180);
  testRig.controls.target.set(18, 26, 42);
  const interruptedStart = testRig.camera.position.clone();
  assert.equal(testRig.reset({ animate: true }), true);
  assert.equal(rafQueue.size, 1, "Animated reset should schedule its first frame");
  advanceCameraFrame(1000);
  advanceCameraFrame(1225);
  const interruptedPosition = testRig.camera.position.clone();
  assert.ok(interruptedPosition.distanceTo(interruptedStart) > 0,
    "Camera should move during the 450 ms reset transition");
  testRig.controls.dispatch("start");
  assert.equal(rafQueue.size, 0, "Manual camera input should cancel the remaining reset frames");
  const positionAfterCancel = testRig.camera.position.clone();
  testRig.controls.update();
  assert.ok(testRig.camera.position.distanceTo(positionAfterCancel) < 1e-8,
    "Canceled transition must not continue moving the camera");
  assert.equal(testRig.controls.enableDamping, true,
    "Manual interaction should restore the previous damping setting");

  testRig.reset({ animate: true });
  advanceCameraFrame(2000);
  advanceCameraFrame(2450);
  const expectedPosition = new TestVector3(0, 34.2, 153.2);
  const expectedTarget = new TestVector3(0, 10, 30);
  assert.ok(testRig.camera.position.distanceTo(expectedPosition) < 1e-8,
    "Completed camera reset should reach the farther default position");
  assert.ok(testRig.controls.target.distanceTo(expectedTarget) < 1e-8,
    "Completed camera reset should restore the default target");
  assert.equal(testRig.controls.enableDamping, true,
    "Completed reset should restore OrbitControls damping");

  globalThis.window = { matchMedia: () => ({ matches: true }) };
  const queuedBeforeReducedMotionReset = rafQueue.size;
  assert.equal(testRig.reset({ animate: true }), false,
    "Reduced-motion preference should skip the camera transition");
  assert.equal(rafQueue.size, queuedBeforeReducedMotionReset,
    "Reduced-motion reset should not schedule animation frames");

  for (const [view, direction, up] of [
    ["front", [0, 0, 1], [0, 1, 0]],
    ["back", [0, 0, -1], [0, 1, 0]],
    ["right", [1, 0, 0], [0, 1, 0]],
    ["left", [-1, 0, 0], [0, 1, 0]],
    ["top", [0, 1, 0], [0, 0, -1]],
    ["bottom", [0, -1, 0], [0, 0, 1]]
  ]) {
    assert.equal(testRig.setView(view), true, `${view} preset should be available`);
    assert.equal(testRig.camera.isOrthographicCamera, true, `${view} must use an orthographic camera`);
    const delta = testRig.camera.position.clone();
    delta.x -= testRig.controls.target.x;
    delta.y -= testRig.controls.target.y;
    delta.z -= testRig.controls.target.z;
    delta.normalize();
    assert.ok(Math.abs(delta.x - direction[0]) < 1e-8 &&
      Math.abs(delta.y - direction[1]) < 1e-8 &&
      Math.abs(delta.z - direction[2]) < 1e-8, `${view} must face the exact engineering axis`);
    assert.ok(Math.abs(testRig.camera.up.x - up[0]) < 1e-8 &&
      Math.abs(testRig.camera.up.y - up[1]) < 1e-8 &&
      Math.abs(testRig.camera.up.z - up[2]) < 1e-8, `${view} must have the correct screen-up direction`);
  }

  // Start this transition from the default perspective camera so the test
  // covers the perspective-to-orthographic handoff as well as easing.
  testRig.reset({ animate: false });
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  const presetTarget = testRig.controls.target.clone();
  const beforeSmoothPreset = testRig.camera.position.clone();
  assert.equal(testRig.camera.isOrthographicCamera, false,
    "Default/reset camera should remain perspective before selecting a preset");
  assert.equal(testRig.setView("front"), true);
  assert.equal(testRig.camera.isOrthographicCamera, true,
    "Selecting a named preset should switch to an orthographic camera");
  assert.equal(rafQueue.size, 1, "A camera preset should animate when reduced motion is off");
  advanceCameraFrame(3000);
  advanceCameraFrame(3400);
  assert.ok(testRig.camera.position.distanceTo(beforeSmoothPreset) > 0,
    "Camera preset should move smoothly between frames");
  assert.equal(rafQueue.size, 1,
    "The 800 ms preset transition should still be active after 400 ms");
  advanceCameraFrame(3800);
  assert.equal(rafQueue.size, 0, "Camera preset animation should finish after 800 ms");
  assert.equal(testRig.isTransitioning(), false, "Camera preset should report a completed transition");
  assert.ok(testRig.controls.target.distanceTo(presetTarget) < 1e-8,
    "Camera preset transition should preserve its target");
  const finalFrontDirection = testRig.camera.position.clone().addScaledVector(presetTarget, -1).normalize();
  assert.ok(Math.abs(finalFrontDirection.x) < 1e-8 &&
    Math.abs(finalFrontDirection.y) < 1e-8 &&
    Math.abs(finalFrontDirection.z - 1) < 1e-8,
    "Completed Front transition must end at the exact +Z direction");
  assert.ok(Math.abs(testRig.camera.up.x) < 1e-8 &&
    Math.abs(testRig.camera.up.y - 1) < 1e-8 &&
    Math.abs(testRig.camera.up.z) < 1e-8,
    "Completed Front transition must end with engineering +Y screen-up");
} finally {
  if (savedRaf === undefined) delete globalThis.requestAnimationFrame;
  else globalThis.requestAnimationFrame = savedRaf;
  if (savedCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
  else globalThis.cancelAnimationFrame = savedCancelRaf;
  if (savedWindow === undefined) delete globalThis.window;
  else globalThis.window = savedWindow;
}
console.log("PASS: camera reset uses a 450 ms ease-out, wider default framing, reduced-motion fallback, and immediate manual-interaction cancellation.");


// Polygonal prisms and pyramids automatically align one deterministic base
// edge with the XY reference line, or perpendicular to it, for every resting
// contact feature and either support plane.
for (const solidShape of ["prism", "pyramid"]) {
  for (const sideCount of [4, 5, 6, 7]) {
    for (const restingCondition of ["base", "face", "edge", "vertex"]) {
      for (const supportPlane of ["HP", "VP"]) {
        for (const baseEdgeOrientation of ["parallel", "perpendicular"]) {
          const model = createSolid({
            solidShape,
            sideCount,
            sideLength: 18,
            height: 45,
            placementMode: "resting",
            restingCondition,
            supportPlane,
            baseEdgeOrientation,
            distanceFromVP: 0,
            distanceFromHP: 0
          });

          const baseFace = model.faces[model.support.baseFaceIndex];
          const [aIndex, bIndex] = [baseFace[0], baseFace[1]];
          const edge = subtract(model.vertices[bIndex], model.vertices[aIndex]);
          const inPlaneX = edge.x;
          const inPlanePerpendicular = supportPlane === "HP" ? edge.y : edge.z;
          const edgeLength = Math.hypot(inPlaneX, inPlanePerpendicular);
          assert.ok(edgeLength > EPS, `${solidShape} ${sideCount}-gon: base edge must be nonzero`);

          const expectedParallel = baseEdgeOrientation === "parallel";
          const alignedComponent = expectedParallel ? inPlaneX : inPlanePerpendicular;
          const offAxisComponent = expectedParallel ? inPlanePerpendicular : inPlaneX;
          assert.ok(
            Math.abs(offAxisComponent / edgeLength) < 1e-7,
            `${solidShape} ${sideCount}-gon ${restingCondition} on ${supportPlane}: base edge should be ${baseEdgeOrientation} to XY`
          );
          assert.ok(
            Math.abs(Math.abs(alignedComponent / edgeLength) - 1) < 1e-7,
            `${solidShape} ${sideCount}-gon ${restingCondition} on ${supportPlane}: base edge alignment magnitude is incorrect`
          );

          if (supportPlane === "HP") {
            assert.ok(
              Math.abs(bounds(model.vertices, "z").min) < EPS,
              `${solidShape} ${sideCount}-gon ${restingCondition}: base-edge alignment must preserve HP contact`
            );
          } else {
            assert.ok(
              Math.abs(bounds(model.vertices, "y").min) < EPS,
              `${solidShape} ${sideCount}-gon ${restingCondition}: base-edge alignment must preserve VP contact`
            );
          }
          assertOutwardFaceWinding(
            model,
            `${solidShape} ${sideCount}-gon ${restingCondition} ${supportPlane} ${baseEdgeOrientation}`
          );
        }
      }
    }
  }
}

// The orientation selector is validated and remains a no-op for free placement.
assert.throws(
  () => createSolid({
    solidShape: "prism",
    sideCount: 5,
    sideLength: 18,
    height: 45,
    placementMode: "resting",
    baseEdgeOrientation: "diagonal"
  }),
  /Base-edge orientation must be parallel or perpendicular to XY/
);
const freePrismDefault = createSolid({
  solidShape: "prism",
  sideCount: 5,
  sideLength: 18,
  height: 45,
  placementMode: "free",
  baseEdgeOrientation: "perpendicular"
});
assert.equal(freePrismDefault.parameters.baseEdgeOrientation, null,
  "Base-edge orientation should not be recorded as active during free placement");

console.log("PASS: automatic XY base-edge alignment for even/odd prisms and pyramids across all four resting conditions on HP and VP.");


// Signed HP inclination: positive raises the right side and negative raises
// the left side, measured against the same solid's neutral resting pose.
// The current smooth cylinder/cone base-ring edge/vertex definitions do not
// provide a compatible depth-axis hinge; those cases must report the conflict.
for (const [solidShape, dimensions] of cases) {
  for (const restingCondition of ["base", "face", "edge", "vertex"]) {
    const common = {
      solidShape, ...dimensions, placementMode: "resting", restingCondition,
      supportPlane: "HP", restingAngleVP: 0, positionX: 0,
      distanceFromVP: 30, distanceFromHP: 6
    };
    const neutral = toEngineeringCoordinateModel(createSolid({ ...common, restingAngleHP: 0 }));
    for (const angle of [30, -30]) {
      const buildInclined = () => toEngineeringCoordinateModel(createSolid({ ...common, restingAngleHP: angle }));
      const incompatibleAutomaticContact =
        (solidShape === "cylinder" || solidShape === "cone") &&
        (restingCondition === "edge" || restingCondition === "vertex");
      if (incompatibleAutomaticContact) {
        assert.throws(buildInclined, /cannot preserve the requested inclination without the solid passing through HP/,
          `${solidShape}/${restingCondition}: incompatible HP hinge must be reported`);
        continue;
      }
      const inclined = buildInclined();
      const extremeIndex = neutral.vertices.reduce((bestIndex, point, index, points) =>
        angle > 0
          ? (point.x > points[bestIndex].x ? index : bestIndex)
          : (point.x < points[bestIndex].x ? index : bestIndex), 0);
      const heightChange = inclined.vertices[extremeIndex].y - neutral.vertices[extremeIndex].y;
      assert.ok(heightChange > EPS,
        `${solidShape}/${restingCondition}: HP angle ${angle} must lift the requested side`);
      assert.ok(Math.abs(bounds(inclined.vertices, "y").min - 6) < EPS,
        `${solidShape}/${restingCondition}: signed HP inclination must retain the requested HP clearance`);
      assert.ok(inclined.vertices.every(point => point.y >= 6 - EPS),
        `${solidShape}/${restingCondition}: HP inclination must not penetrate HP`);
      assert.ok(inclined.rotationPivot && Math.abs(inclined.rotationPivot.y - 6) < EPS,
        `${solidShape}/${restingCondition}: HP hinge must remain at the requested HP clearance`);
    }
  }
}
console.log("PASS: signed HP inclination, correct side lift, contact-plane preservation, and explicit incompatible-contact errors.");

// Signed VP inclination: positive moves the right side away from VP and
// negative moves the left side away, as seen from the Front camera.
for (const [solidShape, dimensions] of cases) {
  for (const restingCondition of ["base", "face", "edge", "vertex"]) {
    const common = {
      solidShape, ...dimensions, placementMode: "resting", restingCondition,
      supportPlane: "VP", restingAngleHP: 0, positionX: 0,
      distanceFromVP: 7, distanceFromHP: 11
    };
    const neutral = toEngineeringCoordinateModel(createSolid({ ...common, restingAngleVP: 0 }));
    for (const angle of [30, -30]) {
      const buildInclined = () => toEngineeringCoordinateModel(createSolid({ ...common, restingAngleVP: angle }));
      const incompatibleAutomaticContact =
        (solidShape === "cylinder" || solidShape === "cone") &&
        (restingCondition === "edge" || restingCondition === "vertex");
      if (incompatibleAutomaticContact) {
        assert.throws(buildInclined, /cannot preserve the requested inclination without the solid passing through VP/,
          `${solidShape}/${restingCondition}: incompatible VP hinge must be reported`);
        continue;
      }
      const inclined = buildInclined();
      const extremeIndex = neutral.vertices.reduce((bestIndex, point, index, points) =>
        angle > 0
          ? (point.x > points[bestIndex].x ? index : bestIndex)
          : (point.x < points[bestIndex].x ? index : bestIndex), 0);
      const depthChange = inclined.vertices[extremeIndex].z - neutral.vertices[extremeIndex].z;
      assert.ok(depthChange > EPS,
        `${solidShape}/${restingCondition}: VP angle ${angle} must move the requested side away from VP`);
      assert.ok(Math.abs(bounds(inclined.vertices, "z").min - 7) < EPS,
        `${solidShape}/${restingCondition}: signed VP inclination must retain the requested VP clearance`);
      assert.ok(inclined.vertices.every(point => point.z >= 7 - EPS),
        `${solidShape}/${restingCondition}: VP inclination must not penetrate VP`);
      assert.ok(inclined.rotationPivot && Math.abs(inclined.rotationPivot.z - 7) < EPS,
        `${solidShape}/${restingCondition}: VP hinge must remain at the requested VP clearance`);
    }
  }
}
console.log("PASS: signed VP inclination moves the requested side away from VP, preserves VP contact, and reports incompatible contact geometry.");
