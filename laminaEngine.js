
const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const EPSILON = 1e-8;

function validatePositive(value, label) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be greater than zero.`);
  }
}

function validateNonNegative(value, label) {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be zero or greater.`);
  }
}

function getProjections(vertices) {
  return {
    plan: vertices.map(p => ({ x: p.x, y: p.y })),
    elevation: vertices.map(p => ({ x: p.x, y: p.z })),
    side: vertices.map(p => ({ x: p.y, y: p.z }))
  };
}

export function createLineAB({
  A = { x: 0, y: 30, z: 10 },
  B = { x: 30, y: 72.4264068712, z: 40 }
} = {}) {
  const validPoint = point =>
    point && [point.x, point.y, point.z].every(Number.isFinite) &&
    point.y >= 0 && point.z >= 0;

  if (!validPoint(A) || !validPoint(B)) {
    throw new Error(
      "Points A and B must have valid coordinates. Distance from VP and height above HP cannot be negative."
    );
  }

  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const dz = B.z - A.z;
  const length = Math.hypot(dx, dy, dz);

  if (length < EPSILON) {
    throw new Error("Points A and B must be at different positions.");
  }

  // The angles are derived from the endpoint coordinates, never used to
  // constrain or reposition either endpoint.
  const angleHP = Math.asin(Math.min(1, Math.abs(dz) / length)) / RAD;
  const angleVP = Math.asin(Math.min(1, Math.abs(dy) / length)) / RAD;

  const vertices = [
    { x: A.x, y: A.y, z: A.z },
    { x: B.x, y: B.y, z: B.z }
  ];

  return {
    type: "line",
    parameters: {
      length,
      angleHP,
      angleVP,
      A: vertices[0],
      B: vertices[1],
      direction: { x: dx, y: dy, z: dz }
    },
    vertices,
    edges: [{ start: 0, end: 1 }],
    triangles: [],
    projections: getProjections(vertices),
    labels: ["A", "B"],
    contactLabel: "Free line"
  };
}

function createPolygonLocal(sideCount, sideLength, contactMode, { vpCornerOrientation = false } = {}) {
  const circumradius =
    sideLength / (2 * Math.sin(Math.PI / sideCount));

  const points = [];

  // Begin with a regular polygon whose first side lies on local v=0.
  for (let i = 0; i < sideCount; i++) {
    const angle =
      -Math.PI / 2 -
      Math.PI / sideCount +
      i * TAU / sideCount;

    points.push({
      u: circumradius * Math.cos(angle),
      v:
        circumradius * Math.sin(angle) +
        circumradius * Math.cos(Math.PI / sideCount)
    });
  }

  if (contactMode === "side") {
    // Centre the first support edge around the local origin.
    const midpointU = (points[0].u + points[1].u) / 2;

    return points.map(p => ({
      u: p.u - midpointU,
      v: Math.max(0, p.v)
    }));
  }

  if (contactMode === "corner") {
    // Put vertex A at the origin. VP geometry needs the original polygon
    // coordinates so its opposite side (odd n) or opposite diagonal (even n)
    // can be selected as the exact reference feature. The legacy HP basis is
    // deliberately retained byte-for-byte in behaviour.
    const anchor = points[0];
    if (vpCornerOrientation) {
      return points.map(p => ({
        u: p.u - anchor.u,
        v: p.v - anchor.v
      }));
    }

    const angle = Math.PI / sideCount;
    const axisU = { x: Math.cos(angle), y: Math.sin(angle) };
    const axisV = { x: -Math.sin(angle), y: Math.cos(angle) };

    return points.map(p => {
      const dx = p.u - anchor.u;
      const dy = p.v - anchor.v;
      return {
        u: dx * axisU.x + dy * axisU.y,
        v: dx * axisV.x + dy * axisV.y
      };
    });
  }

  throw new Error("Choose either side or corner contact.");
}


function createCircleLocal(radius, circleSegments) {
  if (
    !Number.isInteger(circleSegments) ||
    circleSegments < 12 ||
    circleSegments > 512
  ) {
    throw new Error("Circle segments must be an integer from 12 to 512.");
  }

  const points = [];

  for (let i = 0; i < circleSegments; i++) {
    const angle = TAU * i / circleSegments;

    points.push({
      u: radius * Math.sin(angle),
      v: radius * (1 - Math.cos(angle))
    });
  }

  return points;
}

export function createLamina({
  shape = "polygon",
  sideCount = 5,
  sideLength = 20,
  radius = 20,

  contactMode = "side",

  angleToVP,
  angleToHP,
  supportPlane = "HP",

  placementMode = "offset",
  distanceFromVP = 30,
  distanceFromHP = 0,

  inclinationDirection = "towards-vp",
  circleSegments = 96
} = {}) {
  if (!["HP", "VP"].includes(supportPlane)) {
    throw new Error("Choose HP or VP as the lamina reference plane.");
  }

  // In VP mode, angleToHP aligns the selected reference feature in the VP
  // projection, while angleToVP independently inclines the sheet away from
  // VP. Even-sided corner contact uses the opposite diagonal (0° default);
  // odd-sided corner contact uses the opposite side (90° default).
  if (angleToVP === undefined) {
    angleToVP = supportPlane === "VP" || shape === "circle" ? 0 : 90;
  }
  if (angleToHP === undefined) {
    angleToHP = supportPlane === "VP"
      ? (shape === "polygon" && contactMode === "corner" && sideCount % 2 === 0 ? 0 : 90)
      : 30;
  }

  if (!Number.isFinite(angleToVP) || angleToVP < 0 || angleToVP > 90) {
    throw new Error("Lamina angle with VP must be between 0° and 90°.");
  }

  const maximumHPInclination = supportPlane === "VP" ? 90 : 89;
  if (!Number.isFinite(angleToHP) || angleToHP < 0 || angleToHP > maximumHPInclination) {
    const label = supportPlane === "VP" ? "Reference-base angle with HP" : "Plane inclination to HP";
    throw new Error(`${label} must be between 0° and ${maximumHPInclination}°.`);
  }

  if (!["resting", "offset"].includes(placementMode)) {
    throw new Error("Choose resting or offset placement.");
  }

  validateNonNegative(distanceFromVP, "Distance from VP");
  validateNonNegative(distanceFromHP, "Distance from HP");

  if (
    !["towards-vp", "away-from-vp"].includes(inclinationDirection)
  ) {
    throw new Error("Choose a valid inclination direction.");
  }

  const isCircle = shape === "circle";

  if (isCircle && supportPlane === "HP" &&
      angleToVP > 90 - angleToHP + 1e-8) {
    throw new Error(
      `For a circular lamina supported by HP, the diameter angle with VP cannot exceed ${Math.max(0, 90 - angleToHP)}° at this HP inclination.`
    );
  }

  if (!isCircle && shape !== "polygon") {
    throw new Error("Choose polygon or circle.");
  }

  let local;
  let contactLabel;

  if (isCircle) {
    validatePositive(radius, "Circle radius");

    local = createCircleLocal(radius, circleSegments);
    contactMode = "tangent";
    contactLabel = "Tangent point";
  } else {
    if (
      !Number.isInteger(sideCount) ||
      sideCount < 3 ||
      sideCount > 20
    ) {
      throw new Error(
        "Polygon side count must be an integer from 3 to 20."
      );
    }

    validatePositive(sideLength, "Side length");

    local = createPolygonLocal(
      sideCount,
      sideLength,
      contactMode,
      { vpCornerOrientation: supportPlane === "VP" && contactMode === "corner" }
    );

    contactLabel =
      contactMode === "corner" ? "Corner A" : "Side AB";
  }

  let vertices;

  if (supportPlane === "VP") {
    // Public engineering coordinates are X=horizontal, Y=height, Z=VP-depth.
    // This legacy engine is evaluated before the Y/Z conversion, so the VP
    // datum is internal y=0 and height is internal z. A base that lies in VP
    // therefore has direction (cos(alpha), 0, sin(alpha)).
    const alpha = angleToHP * RAD;
    const beta = angleToVP * RAD;
    const baseX = Math.cos(alpha);
    const baseZ = Math.sin(alpha);
    const perpX = -Math.sin(alpha);
    const perpZ = Math.cos(alpha);
    const riseSign = inclinationDirection === "towards-vp" ? 1 : -1;
    const sinBeta = Math.sin(beta);
    const cosBeta = Math.cos(beta);

    if (!isCircle && contactMode === "side") {
      // Side AB is the actual support base. Alpha rotates AB in the VP plane
      // to the exact entered angle with HP. Beta then tilts the lamina about
      // AB without changing the base's endpoints or orientation.
      vertices = local.map(({ u, v }) => ({
        x: u * baseX + v * riseSign * cosBeta * perpX,
        y: v * sinBeta,
        z: u * baseZ + v * riseSign * cosBeta * perpZ
      }));
    } else if (!isCircle && contactMode === "corner" && sideCount % 2 === 0) {
      // Even-sided regular polygons have an opposite vertex. For a hexagon
      // resting on A, that is D. Align diagonal AD in its VP projection with
      // the requested HP angle. The polygon lies in the forward half-space
      // because every vertex has a non-negative coordinate along AD. The
      // VP inclination lifts that diagonal out of VP while its VP projection
      // retains the requested alignment; the perpendicular tangent direction
      // through A remains parallel to the XY reference line's normal.
      const oppositeIndex = sideCount / 2;
      const diagonal = {
        u: local[oppositeIndex].u - local[0].u,
        v: local[oppositeIndex].v - local[0].v
      };
      const diagonalLength = Math.hypot(diagonal.u, diagonal.v);
      const axisU = { u: diagonal.u / diagonalLength, v: diagonal.v / diagonalLength };
      const axisV = { u: -axisU.v, v: axisU.u };

      vertices = local.map(point => {
        const du = point.u - local[0].u;
        const dv = point.v - local[0].v;
        const alongDiagonal = du * axisU.u + dv * axisU.v;
        const acrossDiagonal = du * axisV.u + dv * axisV.v;
        return {
          x: alongDiagonal * cosBeta * baseX + acrossDiagonal * riseSign * perpX,
          y: alongDiagonal * sinBeta,
          z: alongDiagonal * cosBeta * baseZ + acrossDiagonal * riseSign * perpZ
        };
      });
    } else if (!isCircle && contactMode === "corner") {
      // Odd-sided regular polygons have one opposite side. For a pentagon
      // resting on A, this is CD. The opposite side is the reference base and
      // is set to the requested angle with HP. The lamina tilts about that
      // base; translating A back to VP preserves the corner contact while
      // keeping every other point in front of VP.
      const baseStartIndex = Math.floor(sideCount / 2);
      const baseEndIndex = Math.ceil(sideCount / 2);
      const baseStart = local[baseStartIndex];
      const baseEnd = local[baseEndIndex];
      const baseVector = {
        u: baseEnd.u - baseStart.u,
        v: baseEnd.v - baseStart.v
      };
      const baseLength = Math.hypot(baseVector.u, baseVector.v);
      const axisU = { u: baseVector.u / baseLength, v: baseVector.v / baseLength };
      const midpoint = {
        u: (baseStart.u + baseEnd.u) / 2,
        v: (baseStart.v + baseEnd.v) / 2
      };
      const towardA = {
        u: local[0].u - midpoint.u,
        v: local[0].v - midpoint.v
      };
      const alongA = towardA.u * axisU.u + towardA.v * axisU.v;
      const inwardRaw = {
        u: towardA.u - alongA * axisU.u,
        v: towardA.v - alongA * axisU.v
      };
      const inwardLength = Math.hypot(inwardRaw.u, inwardRaw.v);
      const axisV = {
        u: inwardRaw.u / inwardLength,
        v: inwardRaw.v / inwardLength
      };
      const cornerDistance =
        (local[0].u - baseStart.u) * axisV.u +
        (local[0].v - baseStart.v) * axisV.v;

      vertices = local.map(point => {
        const du = point.u - baseStart.u;
        const dv = point.v - baseStart.v;
        const alongBase = du * axisU.u + dv * axisU.v;
        const inwardDistance = du * axisV.u + dv * axisV.v;
        const remainingToCorner = cornerDistance - inwardDistance;
        return {
          x: alongBase * baseX + remainingToCorner * riseSign * cosBeta * perpX,
          y: remainingToCorner * sinBeta,
          z: alongBase * baseZ + remainingToCorner * riseSign * cosBeta * perpZ
        };
      });
    } else {
      // A circle uses its tangent at A as the reference base. AngleToVP tips
      // the disk about that tangent; A remains fixed at the VP datum.
      vertices = local.map(({ u, v }) => ({
        x: u * baseX + v * riseSign * cosBeta * perpX,
        y: v * sinBeta,
        z: u * baseZ + v * riseSign * cosBeta * perpZ
      }));
    }
  } else {
    // Polygon HP geometry retains its established orientation rules.
    let edgeAxis;
    let normal;
    let directionSign;
    const tilt = angleToHP * RAD;

    if (isCircle) {
      // Local +v is the A-to-opposite-A diameter. Its vertical component is
      // fixed by the HP inclination, so solve its plan direction to make its
      // true 3D line angle with VP equal angleToVP.
      const horizontalDiameter = Math.cos(tilt);
      const requiredYComponent = horizontalDiameter > EPSILON
        ? Math.sin(angleToVP * RAD) / horizontalDiameter
        : 0;
      const diameterYaw = Math.asin(Math.max(0, Math.min(1, requiredYComponent)));
      edgeAxis = { x: -Math.sin(diameterYaw), y: -Math.cos(diameterYaw) };
      normal = { x: -Math.cos(diameterYaw), y: Math.sin(diameterYaw) };
      directionSign = inclinationDirection === "towards-vp" ? -1 : 1;
    } else if (contactMode === "side") {
      // Side AB is the selected HP support edge (vertices 0 and 1).
      // Its starting plan direction is perpendicular to XY. Rotate it so
      // its final undirected angle to XY is exactly angleToVP.
      const planRotation = (angleToVP - 90) * RAD;
      const rotationCos = Math.cos(planRotation);
      const rotationSin = Math.sin(planRotation);
      edgeAxis = { x: -rotationSin, y: rotationCos };
      normal = { x: rotationCos, y: rotationSin };
      directionSign = inclinationDirection === "towards-vp" ? 1 : -1;
    } else {
      // Preserve the established HP orientation for corner contact and disks.
      const yaw = angleToVP * RAD;
      edgeAxis = { x: Math.cos(yaw), y: Math.sin(yaw) };
      normal = { x: -Math.sin(yaw), y: Math.cos(yaw) };
      directionSign = inclinationDirection === "towards-vp" ? -1 : 1;
    }

    vertices = local.map(({ u, v }) => {
      const across = v * Math.cos(tilt) * directionSign;
      const height = v * Math.sin(tilt);
      return {
        x: u * edgeAxis.x + across * normal.x,
        y: u * edgeAxis.y + across * normal.y,
        z: height
      };
    });
  }

  // Both datum clearances are evaluated after constructing the selected
  // support-plane geometry. The HP branch keeps its established resting-mode
  // zero-height behaviour; VP uses the two independently supplied distances.
  const minZ = Math.min(...vertices.map(p => p.z));
  const minY = Math.min(...vertices.map(p => p.y));
  const targetMinZ = supportPlane === "HP" && placementMode === "resting"
    ? 0
    : distanceFromHP;
  const shiftZ = targetMinZ - minZ;
  const shiftY = distanceFromVP - minY;

  vertices = vertices.map(p => ({
    x: p.x,
    y: p.y + shiftY,
    z: p.z + shiftZ
  }));

  // Final safety validation against numerical errors.
  if (
    vertices.some(p => p.y < distanceFromVP - EPSILON) ||
    vertices.some(p => p.z < targetMinZ - EPSILON)
  ) {
    throw new Error(
      "Placement validation failed. The lamina would cross HP or VP."
    );
  }

  const edges = vertices.map((_, i) => ({
    start: i,
    end: (i + 1) % vertices.length
  }));

  const triangles = [];

  // Fan triangulation for the convex polygonal boundary.
  for (let i = 1; i < vertices.length - 1; i++) {
    triangles.push(0, i, i + 1);
  }

  const labels = isCircle
    ? vertices.map(() => "")
    : vertices.map((_, i) => String.fromCharCode(65 + i));

  return {
    type: isCircle ? "circle-lamina" : "polygon-lamina",

    parameters: {
      shape,
      sideCount: isCircle ? null : sideCount,
      sideLength,
      radius,
      contactMode,
      supportPlane,
      angleToVP,
      angleToHP,
      placementMode,
      distanceFromVP,
      distanceFromHP,
      inclinationDirection,
      supportEdge: !isCircle && contactMode === "side" ? [0, 1] : null,
      supportEdgeAngleToXY: !isCircle && contactMode === "side"
        ? (supportPlane === "VP" ? angleToHP : angleToVP)
        : null,
      vpReferenceFeature: supportPlane === "VP" && !isCircle
        ? contactMode === "side"
          ? "AB"
          : sideCount % 2 === 0
            ? `A${String.fromCharCode(65 + sideCount / 2)}`
            : `${String.fromCharCode(65 + Math.floor(sideCount / 2))}${String.fromCharCode(65 + Math.ceil(sideCount / 2))}`
        : null,
      vpSupportAxis: supportPlane === "VP" && !isCircle
        ? (contactMode === "side" ? "side-AB" : sideCount % 2 === 0 ? "opposite-diagonal" : "opposite-side")
        : null
    },

    vertices,
    edges,
    triangles,
    labels,
    contactLabel,
    projections: getProjections(vertices)
  };
}
