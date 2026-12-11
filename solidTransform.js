const RAD = Math.PI / 180;
const EPSILON = 1e-9;

function validateNumber(value, label) {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a valid number.`);
  }
}

function normalize(v) {
  const length = Math.hypot(v.x, v.y, v.z);

  if (length < EPSILON) {
    throw new Error("Invalid solid orientation.");
  }

  return {
    x: v.x / length,
    y: v.y / length,
    z: v.z / length
  };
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

function scale(v, amount) {
  return {
    x: v.x * amount,
    y: v.y * amount,
    z: v.z * amount
  };
}

function add(a, b) {
  return {
    x: a.x + b.x,
    y: a.y + b.y,
    z: a.z + b.z
  };
}

function rotateAroundAxis(point, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return add(
    add(
      scale(point, c),
      scale(cross(axis, point), s)
    ),
    scale(axis, dot(axis, point) * (1 - c))
  );
}


function rotateXYZExceptY(point, rx, rz) {
  // Work in displayed coordinates: X = horizontal, Y = vertical, Z = depth.
  let p = {
    x: point.x,
    y: point.z,
    z: point.y
  };

  // Apply Z first, then X. This is the extrinsic/world-axis order:
  // changing Rotation X after a Z turn still rotates around global X,
  // instead of rotating around the already-turned local Y direction.
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  p = {
    x: p.x * cz - p.y * sz,
    y: p.x * sz + p.y * cz,
    z: p.z
  };

  // Rotate about displayed X through the origin.
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  p = {
    x: p.x,
    y: p.y * cx - p.z * sx,
    z: p.y * sx + p.z * cx
  };

  return { x: p.x, y: p.z, z: p.y };
}

function rotateAroundDisplayedY(point, pivot, angle) {
  // Displayed Y is vertical and corresponds to mathematical Z.
  // The pivot's height is unchanged because the axis is perpendicular to HP.
  const dx = point.x - pivot.x;
  const dy = point.y - pivot.y;
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return {
    x: pivot.x + dx * c + dy * s,
    y: pivot.y - dx * s + dy * c,
    z: point.z
  };
}

function rotateForHPInclination(point, pivot, angle) {
  // Inclination is about the displayed depth axis (legacy Y). A positive
  // angle raises +X (the viewer's right); a negative angle raises -X.
  // The selected support-side pivot remains fixed on HP.
  return rotateAroundLegacyY(point, pivot, -angle);
}

function getHPInclinationPivot(vertices, contact, angle, supportPlane) {
  const indices = contact?.indices?.length
    ? contact.indices
    : vertices.map((_, index) => index);
  const candidates = indices.map(index => vertices[index]);
  let supportCandidates = candidates;
  if (supportPlane === "HP") {
    const minHeight = Math.min(...candidates.map(point => point.z));
    const scaleForTolerance = Math.max(1, ...candidates.map(point => Math.abs(point.z)));
    const tolerance = scaleForTolerance * 1e-8;
    supportCandidates = candidates.filter(point =>
      Math.abs(point.z - minHeight) <= tolerance
    );
  }
  const extremeX = supportCandidates.reduce((extreme, point) => {
    if (extreme === null) return point.x;
    return angle >= 0 ? Math.min(extreme, point.x) : Math.max(extreme, point.x);
  }, null);
  const extremeCandidates = supportCandidates.filter(point =>
    Math.abs(point.x - extremeX) <= 1e-8 * Math.max(1, Math.abs(extremeX))
  );
  // On VP the support face is vertical, so its extreme-X edge has both a
  // lower and upper endpoint. Use the upper endpoint as the front-view pivot;
  // this gives the intended right-up / left-up swing instead of the opposite.
  const pivot = extremeCandidates.reduce((best, point) =>
    !best || point.z > best.z ? point : best, null
  );
  if (!pivot) throw new Error("Could not determine the HP inclination support pivot.");
  return { ...pivot };
}

function rotateForVPInclination(point, pivot, angle) {
  // Engineering VP inclination is a left/right turn about engineering +Y.
  // With the legacy Y/Z swap, positive user angle is positive rotation about
  // legacy +Z. This moves points on the viewer's right farther from VP.
  const dx = point.x - pivot.x;
  const dy = point.y - pivot.y;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: pivot.x + dx * c - dy * s,
    y: pivot.y + dx * s + dy * c,
    z: point.z
  };
}

function getVPInclinationPivot(vertices, contact, angle) {
  const indices = contact?.indices?.length
    ? contact.indices
    : vertices.map((_, index) => index);
  const candidates = indices
    .map(index => vertices[index])
    .filter(Boolean);
  if (!candidates.length) {
    throw new Error("Could not determine the VP inclination contact pivot.");
  }

  // The VP inclination axis is legacy +Z (engineering +Y). The axis must
  // pass through the selected contact feature, and the user-facing sign
  // determines which side becomes the hinge: left for positive, right for
  // negative. Do not first filter by depth; the selected contact feature may
  // be a face/edge resting on HP, where its depth varies but all points still
  // belong to the same HP contact plane.
  const scaleForTolerance = Math.max(1, ...candidates.flatMap(point =>
    [Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)]
  ));
  const tolerance = scaleForTolerance * 1e-8;
  const extremeX = candidates.reduce((extreme, point) =>
    angle >= 0 ? Math.min(extreme, point.x) : Math.max(extreme, point.x),
    candidates[0].x
  );
  const extremeCandidates = candidates.filter(point =>
    Math.abs(point.x - extremeX) <= tolerance
  );

  // Points sharing X and legacy Y lie on the same vertical hinge axis.
  // Choose the lowest legacy-Z coordinate for a stable, repeatable readout.
  const pivot = extremeCandidates.reduce((best, point) =>
    !best || point.z < best.z ? point : best, null
  );
  if (!pivot) {
    throw new Error("Could not determine a stable VP inclination contact pivot.");
  }
  return { ...pivot };
}

function rotateAroundLegacyX(point, angle) {
  // Legacy X is also the public/global X axis.
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: point.x,
    y: point.y * c - point.z * s,
    z: point.y * s + point.z * c
  };
}

function rotateAroundLegacyY(point, pivot, angle) {
  // Legacy Y is the public/global Z axis, normal to VP (VP is legacy y = 0).
  // Rotating around this line changes the object's X/height position while
  // keeping the pivot fixed and preserving its distance from VP.
  const dx = point.x - pivot.x;
  const dz = point.z - pivot.z;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: pivot.x + dx * c + dz * s,
    y: point.y,
    z: pivot.z - dx * s + dz * c
  };
}

function rotateSolidWithVPPivot(vertices, rx, ry, rz) {
  // VP-referenced rotations are extrinsic/world-axis rotations. X and Y are
  // always the fixed global axes; the final Z turn uses a line parallel to
  // global Z through the vertex currently nearest VP, never the solid centre.
  const origin = { x: 0, y: 0, z: 0 };
  let rotated = vertices.map(point => rotateAroundLegacyX(point, rx));
  rotated = rotated.map(point =>
    rotateAroundDisplayedY(point, origin, ry)
  );

  const nearestVP = Math.min(...rotated.map(point => point.y));
  const scaleForTolerance = Math.max(
    1,
    ...rotated.map(point => Math.abs(point.y))
  );
  const tolerance = scaleForTolerance * 1e-8;
  const pivotIndex = rotated.findIndex(point =>
    Math.abs(point.y - nearestVP) <= tolerance
  );
  if (pivotIndex < 0) {
    throw new Error("Could not determine the solid's nearest VP-side pivot.");
  }

  const pivot = { ...rotated[pivotIndex] };
  rotated = rotated.map(point => rotateAroundLegacyY(point, pivot, rz));
  return { vertices: rotated, pivot };
}

function rotateSolidWithHPPivot(vertices, rx, ry, rz) {
  // First apply the two tilting rotations. Then find a vertex on the lowest
  // support level, which will become the HP contact point after translation.
  const tilted = vertices.map(point =>
    rotateXYZExceptY(point, rx, rz)
  );

  const lowestZ = Math.min(...tilted.map(point => point.z));
  const coordinateScale = Math.max(
    1,
    ...tilted.map(point => Math.abs(point.z))
  );
  const tolerance = coordinateScale * 1e-8;
  const contactIndex = tilted.findIndex(point =>
    Math.abs(point.z - lowestZ) <= tolerance
  );

  if (contactIndex < 0) {
    throw new Error("Could not determine the solid's HP contact point.");
  }

  // Use one deterministic contact vertex, not the object's centre.
  const pivot = { ...tilted[contactIndex] };
  const rotated = tilted.map(point =>
    rotateAroundDisplayedY(point, pivot, ry)
  );

  return { vertices: rotated, pivot };
}

function faceNormal(vertices, face) {
  const a = vertices[face[0]];
  const b = vertices[face[1]];
  const c = vertices[face[2]];

  return normalize(cross(
    {
      x: b.x - a.x,
      y: b.y - a.y,
      z: b.z - a.z
    },
    {
      x: c.x - a.x,
      y: c.y - a.y,
      z: c.z - a.z
    }
  ));
}

function getFeatureDirection(vertices, faces, condition, support) {
  const baseFaceIndex = support.baseFaceIndex;
  const sideFaceIndex = support.sideFaceIndex;

  if (condition === "base" || condition === "face") {
    const faceIndex = condition === "base"
      ? baseFaceIndex
      : sideFaceIndex;

    const face = faces[faceIndex];

    if (!face) {
      throw new Error("The requested support face is unavailable.");
    }

    return {
      direction: scale(faceNormal(vertices, face), -1),
      contact: {
        type: "face",
        indices: face
      }
    };
  }

  if (condition === "edge") {
    const baseFace = faces[baseFaceIndex];

    if (!baseFace || baseFace.length < 2) {
      throw new Error("A support edge could not be found.");
    }

    const a = baseFace[0];
    const b = baseFace[1];

    const adjacent = faces.filter(face =>
      face.includes(a) && face.includes(b)
    );

    if (adjacent.length < 2) {
      throw new Error("The selected edge does not have two adjacent faces.");
    }

    let direction = { x: 0, y: 0, z: 0 };

    for (const face of adjacent) {
      direction = add(direction, faceNormal(vertices, face));
    }

    return {
      direction: scale(normalize(direction), -1),
      contact: {
        type: "edge",
        indices: [a, b]
      }
    };
  }

  if (condition === "vertex") {
    const baseFace = faces[baseFaceIndex];

    if (!baseFace?.length) {
      throw new Error("A support vertex could not be found.");
    }

    const vertex = baseFace[0];

    const adjacent = faces.filter(face => face.includes(vertex));

    let direction = { x: 0, y: 0, z: 0 };

    for (const face of adjacent) {
      direction = add(direction, faceNormal(vertices, face));
    }

    return {
      direction: scale(normalize(direction), -1),
      contact: {
        type: "vertex",
        indices: [vertex]
      }
    };
  }

  throw new Error("Choose base, face, edge or vertex contact.");
}


function getReferenceEdgeIndices(vertices, faces, condition, contact, support) {
  if (condition === "edge") return contact.indices;

  if (condition === "face") {
    const indices = contact.indices;
    return indices.length >= 2 ? [indices[0], indices[1]] : null;
  }

  if (condition === "base") {
    const face = faces[support.baseFaceIndex];
    return face?.length >= 2 ? [face[0], face[1]] : null;
  }

  if (condition === "vertex") {
    const vertexIndex = contact.indices[0];
    const adjacentFace = faces.find(face => face.includes(vertexIndex));
    if (!adjacentFace) return null;
    const other = adjacentFace.find(index => index !== vertexIndex);
    return other === undefined ? null : [vertexIndex, other];
  }

  return null;
}

function alignReferenceEdgeToVP(vertices, edgeIndices, orientation = "parallel") {
  if (!edgeIndices || edgeIndices.length < 2) return vertices;
  const [aIndex, bIndex] = edgeIndices;
  const a = vertices[aIndex];
  const b = vertices[bIndex];
  if (!a || !b) return vertices;

  // A zero angle with VP means the selected reference edge is parallel to VP.
  // In the mathematical coordinates, VP-parallel horizontal direction is +X.
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.hypot(dx, dy) < EPSILON) return vertices;
  const targetAngle = orientation === "perpendicular" ? Math.PI / 2 : 0;
  const correction = Math.atan2(dy, dx) - targetAngle;
  const origin = { x: 0, y: 0, z: 0 };
  return vertices.map(point => rotateAroundDisplayedY(point, origin, correction));
}

function alignReferenceEdgeToHP(vertices, edgeIndices, orientation = "parallel") {
  if (!edgeIndices || edgeIndices.length < 2) return vertices;
  const [aIndex, bIndex] = edgeIndices;
  const a = vertices[aIndex];
  const b = vertices[bIndex];
  if (!a || !b) return vertices;

  // In the VP plane, the reference edge lies in legacy X-Z. Rotate around
  // legacy Y (the VP normal) so the edge aligns with the HP/VP intersection X.
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (Math.hypot(dx, dz) < EPSILON) return vertices;
  const targetAngle = orientation === "perpendicular" ? Math.PI / 2 : 0;
  const correction = Math.atan2(dz, dx) - targetAngle;
  const pivot = { x: 0, y: 0, z: 0 };
  return vertices.map(point => rotateAroundLegacyY(point, pivot, correction));
}

function getAutomaticBaseEdgeIndices(faces, support) {
  const baseFace = faces[support?.baseFaceIndex];
  if (!baseFace || baseFace.length < 2) {
    throw new Error("A base edge could not be found for this prism or pyramid.");
  }

  // The first edge in the ordered base-face boundary is a deterministic,
  // automatically selected base edge for both even- and odd-sided polygons.
  return [baseFace[0], baseFace[1]];
}

function alignPrincipalAxisProjectionToHP(vertices, principalAxis) {
  // For a VP support face, the contact plane is X-Z. Align the principal-axis
  // projection in that plane with global X by rotating around legacy Y.
  const planarX = principalAxis?.x ?? 0;
  const planarZ = principalAxis?.z ?? 0;
  if (Math.hypot(planarX, planarZ) < EPSILON) return vertices;
  const correction = Math.atan2(planarZ, planarX);
  const pivot = { x: 0, y: 0, z: 0 };
  return vertices.map(point => rotateAroundLegacyY(point, pivot, correction));
}

function alignPrincipalAxisProjectionToVP(vertices, principalAxis) {
  // In side-face resting mode, the contact face has already been aligned with
  // HP. Its plane is therefore horizontal. Project the solid's principal axis
  // into that contact plane, then align that in-plane direction with +X, the
  // direction shared by HP and VP. For a prism this aligns its longitudinal
  // axis with VP, making its polygonal end faces perpendicular to VP.
  // For pyramids/cones the axis has a component normal to the support face;
  // aligning its in-plane projection still places the axial plane in VP.
  const planarX = principalAxis?.x ?? 0;
  const planarY = principalAxis?.y ?? 0;

  if (Math.hypot(planarX, planarY) < EPSILON) return vertices;

  const correction = Math.atan2(planarY, planarX);
  const origin = { x: 0, y: 0, z: 0 };

  return vertices.map(point =>
    rotateAroundDisplayedY(point, origin, correction)
  );
}

function alignPoints(points, from, to) {
  const a = normalize(from);
  const b = normalize(to);

  const axisVector = cross(a, b);
  const axisLength = Math.hypot(
    axisVector.x,
    axisVector.y,
    axisVector.z
  );

  const cosine = Math.max(-1, Math.min(1, dot(a, b)));

  if (axisLength < EPSILON) {
    if (cosine > 0) return points;

    const helper = Math.abs(a.x) < 0.9
      ? { x: 1, y: 0, z: 0 }
      : { x: 0, y: 1, z: 0 };

    const axis = normalize(cross(a, helper));

    return points.map(p =>
      rotateAroundAxis(p, axis, Math.PI)
    );
  }

  const axis = scale(axisVector, 1 / axisLength);
  const angle = Math.acos(cosine);

  return points.map(p =>
    rotateAroundAxis(p, axis, angle)
  );
}

export function transformSolidModel(model, options = {}) {
  const {
    placementMode = "free",
    restingCondition = "base",
    supportPlane = "HP",
    positionX = 0,
    distanceFromVP = 30,
    distanceFromHP = 0,
    rotationX = 0,
    rotationY = 0,
    rotationZ = 0,
    restingAngleHP = 0,
    restingAngleVP = 0,
    baseEdgeOrientation = "parallel"
  } = options;

  for (const [value, label] of [
    [positionX, "X position"],
    [distanceFromVP, "Distance from VP"],
    [distanceFromHP, "Distance from HP"],
    [rotationX, "X rotation"],
    [rotationY, "Y rotation"],
    [rotationZ, "Z rotation"],
    [restingAngleHP, "Resting angle with HP"],
    [restingAngleVP, "Resting angle with VP"]
  ]) {
    validateNumber(value, label);
  }

  if (!["HP", "VP"].includes(supportPlane)) {
    throw new Error("Choose HP or VP as the reference plane.");
  }
  if (!["parallel", "perpendicular"].includes(baseEdgeOrientation)) {
    throw new Error("Base-edge orientation must be parallel or perpendicular to XY.");
  }
  if (distanceFromVP < 0 || distanceFromHP < 0) {
    throw new Error("Distances from HP and VP cannot be negative.");
  }
  if (Math.abs(restingAngleHP) >= 90 || Math.abs(restingAngleVP) >= 90) {
    throw new Error("Resting angles with HP and VP must be between -89° and 89°.");
  }
  if (!["free", "resting"].includes(placementMode)) {
    throw new Error("Invalid placement mode.");
  }

  let vertices;
  let rotationPivot = null;
  let rotationAxis = null;

  if (placementMode === "free") {
    // Preserve the original HP path exactly. Selecting VP switches the pivot
    // convention: global X and Y stay world-fixed; global Z turns around the
    // nearest VP-side point, even when the solid has a non-zero VP clearance.
    const rotation = supportPlane === "VP"
      ? rotateSolidWithVPPivot(
          model.vertices,
          rotationX * RAD,
          rotationY * RAD,
          rotationZ * RAD
        )
      : rotateSolidWithHPPivot(
          model.vertices,
          rotationX * RAD,
          rotationY * RAD,
          rotationZ * RAD
        );
    vertices = rotation.vertices;
    rotationPivot = rotation.pivot;
    rotationAxis = supportPlane === "VP" ? "VP-Z" : "HP-Y";
  } else {
    vertices = model.vertices.map(point => ({ ...point }));
  }

  let contact = null;
  let contactLabel = "Free 3D placement";
  let restingPlaneOffset = null;
  let restingPlaneKey = null;

  if (placementMode === "free" && (
    (supportPlane === "HP" && Math.abs(rotationY) > EPSILON) ||
    (supportPlane === "VP" && Math.abs(rotationZ) > EPSILON)
  )) {
    contactLabel = supportPlane === "VP"
      ? (distanceFromVP <= EPSILON ? "VP-side contact pivot" : "Nearest VP-side pivot")
      : (distanceFromHP <= EPSILON ? "HP contact pivot" : "Lowest-point pivot");
  }

  if (placementMode === "resting") {
    const feature = getFeatureDirection(
      vertices,
      model.faces,
      restingCondition,
      model.support
    );

    const isVP = supportPlane === "VP";
    const supportNormal = isVP
      ? { x: 0, y: 1, z: 0 }
      : { x: 0, y: 0, z: 1 };

    // Align the selected base/face/edge/vertex with the chosen reference plane.
    // HP remains on its original path; VP uses its own internal normal (Y=0).
    vertices = alignPoints(vertices, feature.direction, supportNormal);

    const isPolygonalPrismOrPyramid =
      model.solidType === "prism" || model.solidType === "pyramid";

    if (isPolygonalPrismOrPyramid) {
      // Keep the base-edge rule independent of the selected contact feature.
      // The base edge belongs to the base face and is also an edge of the
      // adjacent side face, so the same automatic reference works for base,
      // side-face, edge and vertex resting.
      const baseEdge = getAutomaticBaseEdgeIndices(model.faces, model.support);
      vertices = isVP
        ? alignReferenceEdgeToHP(vertices, baseEdge, baseEdgeOrientation)
        : alignReferenceEdgeToVP(vertices, baseEdge, baseEdgeOrientation);
    } else if (restingCondition === "face") {
      const principalAxis = alignPoints(
        [model.principalAxis || { x: 0, y: 0, z: 1 }],
        feature.direction,
        supportNormal
      )[0];
      vertices = isVP
        ? alignPrincipalAxisProjectionToHP(vertices, principalAxis)
        : alignPrincipalAxisProjectionToVP(vertices, principalAxis);
    } else {
      const referenceEdge = getReferenceEdgeIndices(
        vertices,
        model.faces,
        restingCondition,
        feature.contact,
        model.support
      );
      vertices = isVP
        ? alignReferenceEdgeToHP(vertices, referenceEdge)
        : alignReferenceEdgeToVP(vertices, referenceEdge);
    }

    // Capture the actual selected contact feature's plane before inclination.
    // The model may still be positioned away from the global origin here; the
    // final datum translation will place this plane at the requested clearance.
    restingPlaneKey = isVP ? "y" : "z";
    const contactPlaneValues = feature.contact.indices.map(index =>
      vertices[index]?.[restingPlaneKey]
    ).filter(Number.isFinite);
    if (!contactPlaneValues.length) {
      throw new Error(`Could not locate the selected ${supportPlane} contact feature.`);
    }
    const contactPlaneMin = Math.min(...contactPlaneValues);
    const contactPlaneMax = Math.max(...contactPlaneValues);
    const contactScale = Math.max(1, ...contactPlaneValues.map(Math.abs));
    const contactTolerance = contactScale * 1e-7;
    if (contactPlaneMax - contactPlaneMin > contactTolerance) {
      throw new Error(`The selected ${restingCondition} feature is not aligned with ${supportPlane}.`);
    }
    restingPlaneOffset = (contactPlaneMin + contactPlaneMax) / 2;

    if (!isVP) {
      if (Math.abs(restingAngleHP) > EPSILON) {
        const pivot = getHPInclinationPivot(vertices, feature.contact, restingAngleHP, supportPlane);
        vertices = vertices.map(point =>
          rotateForHPInclination(point, pivot, restingAngleHP * RAD)
        );
        rotationPivot = pivot;
        rotationAxis = "HP-inclination-depth";
      }

      if (Math.abs(restingAngleVP) > EPSILON) {
        const pivot = getVPInclinationPivot(vertices, feature.contact, restingAngleVP);
        vertices = vertices.map(point =>
          rotateForVPInclination(point, pivot, restingAngleVP * RAD)
        );
        rotationPivot = pivot;
        rotationAxis = "VP-inclination-vertical";
      }
    } else {
      // Apply the VP inclination first. It establishes the contact line on VP;
      // the subsequent HP rotation is about legacy Y and therefore leaves the
      // VP-normal coordinate unchanged.
      if (Math.abs(restingAngleVP) > EPSILON) {
        const pivot = getVPInclinationPivot(vertices, feature.contact, restingAngleVP);
        vertices = vertices.map(point =>
          rotateForVPInclination(point, pivot, restingAngleVP * RAD)
        );
        rotationPivot = pivot;
        rotationAxis = "VP-inclination-vertical";
      }

      if (Math.abs(restingAngleHP) > EPSILON) {
        const pivot = getHPInclinationPivot(vertices, feature.contact, restingAngleHP, supportPlane);
        vertices = vertices.map(point =>
          rotateForHPInclination(point, pivot, restingAngleHP * RAD)
        );
        rotationPivot = pivot;
        rotationAxis = "HP-inclination-depth";
      }
    }

    contact = feature.contact;
    const names = {
      base: "Base face reference",
      face: "Side face reference",
      edge: "Edge reference",
      vertex: "Vertex reference"
    };
    if (isVP) {
      const hasInclination = Math.abs(restingAngleHP) > EPSILON || Math.abs(restingAngleVP) > EPSILON;
      const vpStatus = distanceFromVP > EPSILON
        ? `/ VP clearance ${distanceFromVP} mm`
        : (hasInclination ? "/ nearest-point contact" : "on VP");
      contactLabel = `${names[restingCondition]} ${vpStatus}`;
    } else {
      // Preserve the original HP contact readout wording.
      contactLabel = Math.abs(restingAngleHP) > EPSILON
        ? `${names[restingCondition]} / lowest-point contact`
        : `${names[restingCondition]} on HP`;
    }
  }

  // Do not use a global clearance shift to hide penetration through the
  // selected resting plane. Compare against the selected contact feature's
  // own plane (before datum translation), not the world origin: the contact
  // feature can be offset from zero until the final placement step.
  if (placementMode === "resting" && restingPlaneKey && Number.isFinite(restingPlaneOffset)) {
    const supportScale = Math.max(1, ...vertices.map(point => Math.abs(point[restingPlaneKey])));
    const supportTolerance = supportScale * 1e-7;
    const minimumSignedDistance = Math.min(...vertices.map(point =>
      point[restingPlaneKey] - restingPlaneOffset
    ));
    if (minimumSignedDistance < -supportTolerance) {
      throw new Error(
        `The selected ${supportPlane} contact cannot preserve the requested inclination without the solid passing through ${supportPlane}. Choose a compatible resting feature or angle.`
      );
    }
  }

  // Apply independent datum clearances only after the selected support plane
  // has been verified. Offsets along the support-plane normal retain the
  // contact at the requested clearance without concealing penetration.
  const minY = Math.min(...vertices.map(point => point.y)); // VP is legacy Y=0
  const minZ = Math.min(...vertices.map(point => point.z)); // HP is legacy Z=0
  const centerX = vertices.reduce((sum, point) => sum + point.x, 0) / vertices.length;
  const shiftX = positionX - centerX;
  const shiftY = distanceFromVP - minY;
  const shiftZ = distanceFromHP - minZ;

  vertices = vertices.map(point => ({
    x: point.x + shiftX,
    y: point.y + shiftY,
    z: point.z + shiftZ
  }));

  return {
    ...model,
    vertices,
    contact,
    rotationPivot: rotationPivot
      ? {
          x: rotationPivot.x + shiftX,
          y: rotationPivot.y + shiftY,
          z: rotationPivot.z + shiftZ
        }
      : null,
    rotationAxis,
    contactLabel,
    parameters: {
      ...model.parameters,
      placementMode,
      restingCondition,
      supportPlane,
      positionX,
      distanceFromVP,
      distanceFromHP,
      rotationX: placementMode === "free" ? rotationX : 0,
      rotationY: placementMode === "free" ? rotationY : 0,
      rotationZ: placementMode === "free" ? rotationZ : 0,
      restingAngleHP: placementMode === "resting" ? restingAngleHP : 0,
      restingAngleVP: placementMode === "resting" ? restingAngleVP : 0,
      baseEdgeOrientation: placementMode === "resting" &&
        (model.solidType === "prism" || model.solidType === "pyramid")
        ? baseEdgeOrientation
        : null
    }
  };
}
