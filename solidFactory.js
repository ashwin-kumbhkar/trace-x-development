import { transformSolidModel } from "./solidTransform.js";

const TAU = Math.PI * 2;

function positive(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be greater than zero.`);
  }
}

function integer(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
}

function regularRing(n, sideLength) {
  const radius = sideLength / (2 * Math.sin(Math.PI / n));

  return Array.from({ length: n }, (_, i) => {
    const angle = TAU * i / n;

    return {
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      z: 0
    };
  });
}

function makeBox(length, breadth, height) {
  const x = length / 2;
  const y = breadth / 2;

  const vertices = [
    { x: -x, y: -y, z: 0 },
    { x:  x, y: -y, z: 0 },
    { x:  x, y:  y, z: 0 },
    { x: -x, y:  y, z: 0 },

    { x: -x, y: -y, z: height },
    { x:  x, y: -y, z: height },
    { x:  x, y:  y, z: height },
    { x: -x, y:  y, z: height }
  ];

  const faces = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7]
  ];

  return {
    vertices,
    faces,
    support: { baseFaceIndex: 0, sideFaceIndex: 2 }
  };
}

function makePrism(n, sideLength, height) {
  const bottom = regularRing(n, sideLength);
  const top = bottom.map(p => ({ ...p, z: height }));

  const vertices = [...bottom, ...top];

  const faces = [
    Array.from({ length: n }, (_, i) => i),
    Array.from({ length: n }, (_, i) => i + n)
  ];

  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;

    faces.push([i, next, next + n, i + n]);
  }

  return {
    vertices,
    faces,
    support: { baseFaceIndex: 0, sideFaceIndex: 2 }
  };
}

function makePyramid(n, sideLength, height) {
  const base = regularRing(n, sideLength);

  const vertices = [
    ...base,
    { x: 0, y: 0, z: height }
  ];

  const apex = n;

  const faces = [
    Array.from({ length: n }, (_, i) => i)
  ];

  for (let i = 0; i < n; i++) {
    faces.push([i, (i + 1) % n, apex]);
  }

  return {
    vertices,
    faces,
    support: { baseFaceIndex: 0, sideFaceIndex: 1 }
  };
}

function makeCylinder(radius, height, segments = 48) {
  const bottom = [];
  const top = [];

  for (let i = 0; i < segments; i++) {
    const angle = TAU * i / segments;

    const x = radius * Math.cos(angle);
    const y = radius * Math.sin(angle);

    bottom.push({ x, y, z: 0 });
    top.push({ x, y, z: height });
  }

  const vertices = [...bottom, ...top];

  const faces = [
    Array.from({ length: segments }, (_, i) => i),
    Array.from({ length: segments }, (_, i) => i + segments)
  ];

  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;

    faces.push([
      i,
      next,
      next + segments,
      i + segments
    ]);
  }

  return {
    vertices,
    faces,
    support: { baseFaceIndex: 0, sideFaceIndex: 2 }
  };
}

function makeCone(radius, height, segments = 48) {
  const vertices = [];

  for (let i = 0; i < segments; i++) {
    const angle = TAU * i / segments;

    vertices.push({
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      z: 0
    });
  }

  const apex = segments;

  vertices.push({ x: 0, y: 0, z: height });

  const faces = [
    Array.from({ length: segments }, (_, i) => i)
  ];

  for (let i = 0; i < segments; i++) {
    faces.push([i, (i + 1) % segments, apex]);
  }

  return {
    vertices,
    faces,
    support: { baseFaceIndex: 0, sideFaceIndex: 1 }
  };
}

function makeTetrahedron(edgeLength) {
  const height = edgeLength * Math.sqrt(2 / 3);

  return makePyramid(3, edgeLength, height);
}

function makeOctahedron(edgeLength) {
  const r = edgeLength / Math.sqrt(2);

  const vertices = [
    { x:  r, y:  0, z:  0 },
    { x:  0, y:  r, z:  0 },
    { x: -r, y:  0, z:  0 },
    { x:  0, y: -r, z:  0 },
    { x:  0, y:  0, z:  r },
    { x:  0, y:  0, z: -r }
  ];

  const faces = [
    [4, 0, 1],
    [4, 1, 2],
    [4, 2, 3],
    [4, 3, 0],

    [5, 1, 0],
    [5, 2, 1],
    [5, 3, 2],
    [5, 0, 3]
  ];

  return {
    vertices,
    faces,
    support: { baseFaceIndex: 0, sideFaceIndex: 1 }
  };
}

function faceNormal(vertices, face) {
  const a = vertices[face[0]];
  const b = vertices[face[1]];
  const c = vertices[face[2]];

  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;

  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;

  return {
    x: uy * vz - uz * vy,
    y: uz * vx - ux * vz,
    z: ux * vy - uy * vx
  };
}

function orientFacesOutward(vertices, faces) {
  const center = vertices.reduce(
    (sum, p) => ({
      x: sum.x + p.x / vertices.length,
      y: sum.y + p.y / vertices.length,
      z: sum.z + p.z / vertices.length
    }),
    { x: 0, y: 0, z: 0 }
  );

  return faces.map(face => {
    const normal = faceNormal(vertices, face);

    const faceCenter = face.reduce(
      (sum, index) => ({
        x: sum.x + vertices[index].x / face.length,
        y: sum.y + vertices[index].y / face.length,
        z: sum.z + vertices[index].z / face.length
      }),
      { x: 0, y: 0, z: 0 }
    );

    const outward = (
      normal.x * (faceCenter.x - center.x) +
      normal.y * (faceCenter.y - center.y) +
      normal.z * (faceCenter.z - center.z)
    );

    return outward < 0 ? [...face].reverse() : face;
  });
}

function buildEdges(faces) {
  const map = new Map();

  for (const face of faces) {
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];

      const key = `${Math.min(a, b)}:${Math.max(a, b)}`;

      if (!map.has(key)) {
        map.set(key, { start: a, end: b });
      }
    }
  }

  return [...map.values()];
}

function triangulateFaces(faces) {
  const triangles = [];

  for (const face of faces) {
    for (let i = 1; i < face.length - 1; i++) {
      triangles.push(face[0], face[i], face[i + 1]);
    }
  }

  return triangles;
}

export function createSolid({
  solidShape = "cube",

  edgeLength = 30,

  length = 40,
  breadth = 30,
  height = 40,

  radius = 20,

  sideCount = 6,
  sideLength = 20,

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
} = {}) {
  let geometry;
  let parameters = { solidShape };

  switch (solidShape) {
    case "cube":
      positive(edgeLength, "Cube edge length");
      geometry = makeBox(edgeLength, edgeLength, edgeLength);
      parameters.edgeLength = edgeLength;
      break;

    case "cuboid":
      positive(length, "Length");
      positive(breadth, "Breadth");
      positive(height, "Height");
      geometry = makeBox(length, breadth, height);
      parameters = { solidShape, length, breadth, height };
      break;

    case "cylinder":
      positive(radius, "Radius");
      positive(height, "Height");
      geometry = makeCylinder(radius, height);
      parameters = { solidShape, radius, height };
      break;

    case "cone":
      positive(radius, "Radius");
      positive(height, "Height");
      geometry = makeCone(radius, height);
      parameters = { solidShape, radius, height };
      break;

    case "prism":
      integer(sideCount, "Number of sides", 3, 32);
      positive(sideLength, "Side length");
      positive(height, "Height");
      geometry = makePrism(sideCount, sideLength, height);
      parameters = { solidShape, sideCount, sideLength, height };
      break;

    case "pyramid":
      integer(sideCount, "Number of corners", 3, 32);
      positive(sideLength, "Base side length");
      positive(height, "Height");
      geometry = makePyramid(sideCount, sideLength, height);
      parameters = { solidShape, sideCount, sideLength, height };
      break;

    case "tetrahedron":
    case "octahedron":
      positive(edgeLength, "Edge length");

      geometry = solidShape === "tetrahedron"
        ? makeTetrahedron(edgeLength)
        : makeOctahedron(edgeLength);

      parameters.edgeLength = edgeLength;
      break;

    default:
      throw new Error("Unknown 3D solid type.");
  }

  const faces = orientFacesOutward(
    geometry.vertices,
    geometry.faces
  );

  const model = {
    type: "solid",
    solidType: solidShape,
    curvedSurface: solidShape === "cylinder" || solidShape === "cone",
    capFaceIndices: solidShape === "cylinder"
      ? [0, 1]
      : solidShape === "cone"
        ? [0]
        : [],
    vertices: geometry.vertices,
    faces,
    // The model's primary/longitudinal axis is the local height axis for all
    // supported solids. Resting-side placement uses its projection within the
    // selected contact face to establish the default VP-parallel direction.
    principalAxis: { x: 0, y: 0, z: 1 },
    edges: buildEdges(faces),
    triangles: triangulateFaces(faces),
    support: geometry.support,
    parameters
  };

  return transformSolidModel(model, {
    placementMode,
    restingCondition,
    supportPlane,
    positionX,
    distanceFromVP,
    distanceFromHP,
    rotationX,
    rotationY,
    rotationZ,
    restingAngleHP,
    restingAngleVP,
    baseEdgeOrientation
  });
}