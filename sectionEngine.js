const EPSILON = 1e-7;
const RAD = Math.PI / 180;

const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x
});
const length = a => Math.hypot(a.x, a.y, a.z);
const normalize = a => {
  const size = length(a);
  if (size < EPSILON) throw new Error("The section plane orientation is invalid.");
  return scale(a, 1 / size);
};

function getBounds(vertices) {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const point of vertices) {
    min.x = Math.min(min.x, point.x);
    min.y = Math.min(min.y, point.y);
    min.z = Math.min(min.z, point.z);
    max.x = Math.max(max.x, point.x);
    max.y = Math.max(max.y, point.y);
    max.z = Math.max(max.z, point.z);
  }
  return { min, max };
}

function getVolumeCentroid(model) {
  let signedSixVolume = 0;
  let weighted = { x: 0, y: 0, z: 0 };

  for (let i = 0; i < model.triangles.length; i += 3) {
    const a = model.vertices[model.triangles[i]];
    const b = model.vertices[model.triangles[i + 1]];
    const c = model.vertices[model.triangles[i + 2]];
    const sixVolume = dot(a, cross(b, c));
    signedSixVolume += sixVolume;
    weighted = add(weighted, scale(add(add(a, b), c), sixVolume));
  }

  if (Math.abs(signedSixVolume) < EPSILON) {
    throw new Error("The solid's centroid could not be calculated.");
  }

  // Each origin-based tetrahedron has centroid (a+b+c)/4 and volume sixV/6.
  return scale(weighted, 1 / (4 * signedSixVolume));
}

function getReferencePoint(model, mode, offset) {
  const { min, max } = getBounds(model.vertices);
  const centroid = getVolumeCentroid(model);

  switch (mode) {
    case "centroid":
      return centroid;
    case "center":
      return {
        x: (min.x + max.x) / 2,
        y: (min.y + max.y) / 2,
        z: (min.z + max.z) / 2
      };
    case "height-bottom":
      if (!Number.isFinite(offset) || offset < 0 || offset > max.z - min.z) {
        throw new Error("Height above the bottom must be within the solid's vertical extent.");
      }
      return { x: centroid.x, y: centroid.y, z: min.z + offset };
    case "height-top":
      if (!Number.isFinite(offset) || offset < 0 || offset > max.z - min.z) {
        throw new Error("Distance below the top must be within the solid's vertical extent.");
      }
      return { x: centroid.x, y: centroid.y, z: max.z - offset };
    default:
      throw new Error("Choose a valid cutting-plane reference position.");
  }
}

function makePlaneNormal(angleHP, angleVP, riseXDirection, riseRelativeToVP) {
  if (!Number.isFinite(angleHP) || angleHP < 0 || angleHP > 90 ||
      !Number.isFinite(angleVP) || angleVP < 0 || angleVP > 90) {
    throw new Error("Section-plane angles must be between 0° and 90°.");
  }

  // The angle between two planes equals the angle between their normals.
  // HP's normal is +Z; VP's normal is +Y in the mathematical coordinate system.
  const nz = Math.cos(angleHP * RAD);
  const ny = Math.cos(angleVP * RAD);
  const nxSquared = 1 - nz * nz - ny * ny;

  if (nxSquared < -1e-8) {
    throw new Error(
      "These two plane inclinations cannot describe one real plane. Adjust the HP/VP angles; for example, a horizontal plane is 0° to HP and 90° to VP."
    );
  }

  const riseX = riseXDirection === -1 ? -1 : 1;
  const riseVP = riseRelativeToVP === "away" ? -1 : 1;
  // For z = c - (nx/nz)x - (ny/nz)y, the negative normal components
  // specify the direction in which the plane rises.
  return normalize({
    x: -riseX * Math.sqrt(Math.max(0, nxSquared)),
    y: riseVP * ny,
    z: nz
  });
}

function pointKey(point) {
  return `${Math.round(point.x * 1e6)}:${Math.round(point.y * 1e6)}:${Math.round(point.z * 1e6)}`;
}

function dedupePoints(points) {
  const seen = new Set();
  const result = [];
  for (const point of points) {
    const key = pointKey(point);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(point);
    }
  }
  return result;
}

function cleanPolygon(points) {
  const cleaned = [];
  for (const point of points) {
    if (!cleaned.length || length(sub(point, cleaned[cleaned.length - 1])) > EPSILON) {
      cleaned.push(point);
    }
  }
  if (cleaned.length > 1 && length(sub(cleaned[0], cleaned[cleaned.length - 1])) <= EPSILON) {
    cleaned.pop();
  }
  return cleaned;
}

function clipPolygon(polygon, planePoint, normal, keepPositive) {
  const signed = point => dot(normal, sub(point, planePoint));
  const inside = distance => keepPositive ? distance >= -EPSILON : distance <= EPSILON;
  const output = [];

  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i];
    const next = polygon[(i + 1) % polygon.length];
    const dCurrent = signed(current);
    const dNext = signed(next);
    const currentInside = inside(dCurrent);
    const nextInside = inside(dNext);

    if (currentInside) output.push(current);
    if (currentInside !== nextInside) {
      const denominator = dCurrent - dNext;
      if (Math.abs(denominator) > EPSILON) {
        const t = dCurrent / denominator;
        output.push(add(current, scale(sub(next, current), t)));
      }
    }
  }

  return cleanPolygon(output);
}

function sortOnPlane(points, normal) {
  const center = points.reduce(
    (sum, point) => add(sum, scale(point, 1 / points.length)),
    { x: 0, y: 0, z: 0 }
  );
  const helper = Math.abs(normal.z) < 0.9
    ? { x: 0, y: 0, z: 1 }
    : { x: 1, y: 0, z: 0 };
  const u = normalize(cross(helper, normal));
  const v = normalize(cross(normal, u));

  const sorted = [...points].sort((a, b) => {
    const da = sub(a, center);
    const db = sub(b, center);
    return Math.atan2(dot(da, v), dot(da, u)) -
      Math.atan2(dot(db, v), dot(db, u));
  });

  return { center, u, v, polygon: sorted };
}

function makeHatchSegments(polygon, center, u, v, spacing = 3.5) {
  if (polygon.length < 3) return [];
  const projected = polygon.map(point => {
    const relative = sub(point, center);
    return { x: dot(relative, u), y: dot(relative, v) };
  });
  const minY = Math.min(...projected.map(p => p.y));
  const maxY = Math.max(...projected.map(p => p.y));
  const segments = [];

  for (let y = minY + spacing / 2; y < maxY; y += spacing) {
    const intersections = [];
    for (let i = 0; i < projected.length; i++) {
      const a = projected[i];
      const b = projected[(i + 1) % projected.length];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        const t = (y - a.y) / (b.y - a.y);
        intersections.push(a.x + (b.x - a.x) * t);
      }
    }
    intersections.sort((a, b) => a - b);
    for (let i = 0; i + 1 < intersections.length; i += 2) {
      const start = add(center, add(scale(u, intersections[i]), scale(v, y)));
      const end = add(center, add(scale(u, intersections[i + 1]), scale(v, y)));
      segments.push({ start, end });
    }
  }
  return segments;
}

export function applySectionToSolid(model, {
  referenceMode = "centroid",
  referenceOffset = 15,
  angleHP = 30,
  angleVP = 90,
  axisOffset = 0,
  riseXDirection = 1,
  riseRelativeToVP = "toward",
  retainedSide = "below",
  showPlane = true,
  showHatching = true
} = {}) {
  if (model?.type !== "solid") {
    throw new Error("Section cuts are currently available for 3D solids only.");
  }
  if (!Array.isArray(model.faces) || !model.faces.length) {
    throw new Error("The selected solid does not contain sectionable faces.");
  }
  if (!["above", "below"].includes(retainedSide)) {
    throw new Error("Choose whether to retain the portion above or below the plane.");
  }

  const normal = makePlaneNormal(angleHP, angleVP, riseXDirection, riseRelativeToVP);
  const perpendicularToHP = Math.abs(angleHP - 90) < 1e-8;
  let planePoint;
  if (perpendicularToHP) {
    if (!Number.isFinite(axisOffset)) {
      throw new Error("The signed distance from the central axis must be a valid number.");
    }
    // A vertical plane is parallel to the solid's vertical central axis. Start
    // at the volume centroid, then offset along the unit plane normal so the
    // signed axis-to-plane distance is exactly axisOffset.
    planePoint = add(getVolumeCentroid(model), scale(normal, axisOffset));
  } else {
    planePoint = getReferencePoint(model, referenceMode, referenceOffset);
  }
  const keepPositive = retainedSide === "above";
  const vertices = [];
  const triangles = [];
  const faces = [];
  const edges = [];
  const vertexIndices = new Map();
  const edgeKeys = new Set();
  const cutPoints = [];

  const addVertex = point => {
    const key = pointKey(point);
    if (vertexIndices.has(key)) return vertexIndices.get(key);
    const index = vertices.length;
    vertexIndices.set(key, index);
    vertices.push({ x: point.x, y: point.y, z: point.z });
    return index;
  };

  for (const face of model.faces) {
    const clipped = clipPolygon(
      face.map(index => model.vertices[index]),
      planePoint,
      normal,
      keepPositive
    );
    if (clipped.length < 3) continue;

    const indices = clipped.map(addVertex);
    faces.push(indices);
    for (let i = 1; i < indices.length - 1; i++) {
      if (indices[0] !== indices[i] && indices[i] !== indices[i + 1] && indices[i + 1] !== indices[0]) {
        triangles.push(indices[0], indices[i], indices[i + 1]);
      }
    }

    for (let i = 0; i < clipped.length; i++) {
      const point = clipped[i];
      if (Math.abs(dot(normal, sub(point, planePoint))) <= EPSILON * 5) {
        cutPoints.push(point);
      }
      const a = indices[i];
      const b = indices[(i + 1) % indices.length];
      if (a === b) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push({ start: a, end: b });
      }
    }
  }

  const uniqueCutPoints = dedupePoints(cutPoints);
  if (uniqueCutPoints.length < 3) {
    throw new Error("The cutting plane does not pass through the solid in a way that creates a section. Adjust its reference point or angles.");
  }

  const sorted = sortOnPlane(uniqueCutPoints, normal);
  // The cap face is outward-facing: +normal for the retained-below solid,
  // -normal for the retained-above solid.
  const capPolygon = retainedSide === "below"
    ? sorted.polygon
    : [...sorted.polygon].reverse();
  const capIndices = capPolygon.map(addVertex);
  faces.push(capIndices);
  const hatchSegments = showHatching
    ? makeHatchSegments(capPolygon, sorted.center, sorted.u, sorted.v)
    : [];
  const bounds = getBounds(model.vertices);
  const diagonal = length(sub(bounds.max, bounds.min));

  return {
    ...model,
    vertices,
    faces,
    triangles,
    edges,
    curvedSurface: false,
    section: {
      plane: {
        point: planePoint,
        normal,
        size: Math.max(20, diagonal * 1.35)
      },
      capPolygon,
      hatchSegments,
      retainedSide,
      showPlane: Boolean(showPlane),
      showHatching: Boolean(showHatching),
      referenceMode,
      referenceOffset,
      axisOffset: perpendicularToHP ? axisOffset : 0,
      angleHP,
      angleVP
    }
  };
}
