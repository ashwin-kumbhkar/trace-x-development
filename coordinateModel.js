// Convert legacy internal coordinates (X horizontal, Y VP-depth, Z height)
// into the public engineering convention (X horizontal, Y height, Z VP-depth).
// Swapping two axes is a reflection, so oriented solid faces/triangles must
// also reverse winding to preserve outward-facing normals.
export function convertVectorTree(value) {
  if (Array.isArray(value)) return value.map(convertVectorTree);
  if (!value || typeof value !== "object") return value;

  const hasVectorAxes =
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Number.isFinite(value.z);

  const converted = {};
  for (const [key, child] of Object.entries(value)) {
    if (hasVectorAxes && key === "y") converted.y = value.z;
    else if (hasVectorAxes && key === "z") converted.z = value.y;
    else converted[key] = convertVectorTree(child);
  }
  return converted;
}

function reverseTriangleWinding(triangles = []) {
  const reversed = [];
  for (let index = 0; index + 2 < triangles.length; index += 3) {
    reversed.push(
      triangles[index],
      triangles[index + 2],
      triangles[index + 1]
    );
  }
  return reversed;
}

export function toEngineeringCoordinateModel(legacyModel) {
  const model = convertVectorTree(legacyModel);

  // The legacy-to-engineering coordinate conversion swaps Y and Z. That is
  // a reflection (determinant -1), so a solid's oriented face loops and
  // triangle indices must be reversed to keep their normals pointing outward.
  // Without this, front/top/side solid projections classify the back faces as
  // visible and the actual observer-facing edges as hidden. Plane models are
  // deliberately not changed here.
  if (model.type === "solid") {
    if (Array.isArray(model.faces)) {
      model.faces = model.faces.map(face => [...face].reverse());
    }
    if (Array.isArray(model.triangles)) {
      model.triangles = reverseTriangleWinding(model.triangles);
    }
  }

  if (model.vertices?.length) {
    model.projections = {
      plan: model.vertices.map(point => ({ x: point.x, y: -point.z })),
      elevation: model.vertices.map(point => ({ x: point.x, y: point.y })),
      side: model.vertices.map(point => ({ x: -point.z, y: point.y }))
    };
  }
  return model;
}
