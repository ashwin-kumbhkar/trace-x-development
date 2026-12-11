
import { projectPoint } from "./coordinates.js";

const WIDTH = 420;
const HEIGHT = 280;
const PADDING = 34;
const EPSILON = 1e-8;

function edgeKey(a, b) {
  return `${Math.min(a, b)}:${Math.max(a, b)}`;
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function normalize(v) {
  const length = Math.hypot(v.x, v.y, v.z);

  if (length < EPSILON) {
    return { x: 0, y: 0, z: 0 };
  }

  return {
    x: v.x / length,
    y: v.y / length,
    z: v.z / length
  };
}

function getFaceNormal(vertices, face) {
  if (face.length < 3) {
    return { x: 0, y: 0, z: 0 };
  }

  const a = vertices[face[0]];
  const b = vertices[face[1]];
  const c = vertices[face[2]];

  const u = {
    x: b.x - a.x,
    y: b.y - a.y,
    z: b.z - a.z
  };

  const v = {
    x: c.x - a.x,
    y: c.y - a.y,
    z: c.z - a.z
  };

  return normalize({
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x
  });
}

// Build a map of all faces connected to each edge.
function buildEdgeAdjacency(faces) {
  const adjacency = new Map();

  faces.forEach((face, faceIndex) => {
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];

      const key = edgeKey(a, b);

      if (!adjacency.has(key)) {
        adjacency.set(key, []);
      }

      adjacency.get(key).push(faceIndex);
    }
  });

  return adjacency;
}

function getViewDirection(view) {
  // Direction from the solid towards the observer.
  // Plan is viewed from above (+Y), elevation from the front (+Z),
  // and the right-side view from the right (+X).
  if (view === "plan") {
    return { x: 0, y: 1, z: 0 };
  }

  if (view === "elevation") {
    return { x: 0, y: 0, z: 1 };
  }

  if (view === "side") {
    return { x: 1, y: 0, z: 0 };
  }

  throw new Error(`Unknown projection view: ${view}`);
}

// Determine whether an edge is visible or hidden.
function classifySolidEdge(
  model,
  edge,
  faceNormals,
  adjacency,
  view
) {
  const connected = adjacency.get(
    edgeKey(edge.start, edge.end)
  ) || [];

  if (!connected.length) return "visible";

  const direction = getViewDirection(view);

  const capFaces = new Set(model.capFaceIndices || []);

  const curved = Boolean(model.curvedSurface);

  const faceDots = connected.map(index => ({
    index,
    value: dot(faceNormals[index], direction)
  }));

  const front = faceDots.filter(f => f.value > EPSILON);
  const back = faceDots.filter(f => f.value < -EPSILON);
  const tangent = faceDots.filter(
    f => Math.abs(f.value) <= EPSILON
  );

  // Special handling for curved solids.
  if (curved) {
    const edgeTouchesCap = faceDots.some(
      f => capFaces.has(f.index)
    );

    if (edgeTouchesCap) {
      // The bottom rim of a cone forms its circular
      // silhouette in the top view.
      if (
        model.solidType === "cone" &&
        view === "plan"
      ) {
        return "visible";
      }

      const capFacing = faceDots.some(
        f => capFaces.has(f.index) && f.value > EPSILON
      );

      const sideFacing = faceDots.some(
        f => !capFaces.has(f.index) && f.value > EPSILON
      );

      return capFacing || sideFacing
        ? "visible"
        : "hidden";
    }

    // Ignore internal polygon segments of curved surfaces.
    // Keep only silhouette edges between front and back
    // surface segments.
    if (front.length && back.length) {
      return "visible";
    }

    if (tangent.length && (front.length || back.length)) {
      return "visible";
    }

    return "hidden";
  }

  // Normal convex polyhedron visibility.
  if (front.length) return "visible";

  // An exactly tangent face can form a silhouette against
  // a back-facing adjacent face.
  if (tangent.length && back.length) {
    return "visible";
  }

  return "hidden";
}

function projectedCapRingsCoincide(model, mapped) {
  const capIndices = model.capFaceIndices || [];
  if (capIndices.length < 2) return false;

  const firstRing = model.faces?.[capIndices[0]] || [];
  const secondRing = model.faces?.[capIndices[1]] || [];
  if (firstRing.length !== secondRing.length || firstRing.length < 3) {
    return false;
  }

  // The factory builds corresponding bottom/top ring vertices in the same
  // order. When the cylinder is upright, the two rings occupy the same plan
  // footprint and should be represented by one clean visible circumference.
  let maximumNearestOffset = 0;
  for (const firstIndex of firstRing) {
    const a = mapped[firstIndex];
    if (!a) return false;

    let nearestOffset = Infinity;
    for (const secondIndex of secondRing) {
      const b = mapped[secondIndex];
      if (!b) return false;
      nearestOffset = Math.min(
        nearestOffset,
        Math.hypot(a[0] - b[0], a[1] - b[1])
      );
    }

    maximumNearestOffset = Math.max(maximumNearestOffset, nearestOffset);
  }

  return maximumNearestOffset < 0.75;
}

function makeSvgLine(a, b, style) {
  return `
    <line
      x1="${a[0].toFixed(2)}"
      y1="${a[1].toFixed(2)}"
      x2="${b[0].toFixed(2)}"
      y2="${b[1].toFixed(2)}"
      ${style}
    />
  `;
}

// Return the height where a vertical plan-view ray intersects a triangle.
// This lets the cylinder's top projection distinguish actually visible and
// occluded portions of both cap rims, rather than hiding an entire rim just
// because its cap normal points away from the viewer.
function triangleHeightAtPlanPoint(x, y, a, b, c) {
  const denominator =
    (b.x - a.x) * (c.y - a.y) -
    (c.x - a.x) * (b.y - a.y);

  // A triangle edge-on to the plan direction has no projected area.
  if (Math.abs(denominator) < 1e-9) return null;

  const weightB =
    ((x - a.x) * (c.y - a.y) -
      (y - a.y) * (c.x - a.x)) / denominator;
  const weightC =
    ((b.x - a.x) * (y - a.y) -
      (b.y - a.y) * (x - a.x)) / denominator;
  const weightA = 1 - weightB - weightC;
  const barycentricTolerance = 1e-7;

  if (
    weightA < -barycentricTolerance ||
    weightB < -barycentricTolerance ||
    weightC < -barycentricTolerance
  ) {
    return null;
  }

  return (
    weightA * a.z +
    weightB * b.z +
    weightC * c.z
  );
}

function isCylinderEdgePointHiddenFromPlan(model, point) {
  const triangles = model.triangles || [];
  const vertices = model.vertices || [];
  const depthTolerance = 0.015;

  for (let i = 0; i < triangles.length; i += 3) {
    const a = vertices[triangles[i]];
    const b = vertices[triangles[i + 1]];
    const c = vertices[triangles[i + 2]];
    if (!a || !b || !c) continue;

    const intersectionZ = triangleHeightAtPlanPoint(
      point.x, point.y, a, b, c
    );

    if (
      intersectionZ !== null &&
      intersectionZ > point.z + depthTolerance
    ) {
      return true;
    }
  }

  return false;
}

function drawCylinderPlanRim(ring, mapped, model, hiddenLines, visibleLines) {
  if (!ring || ring.length < 3) return;

  // Build continuous visible/hidden arcs around the complete cap rim. Keeping
  // each arc as one SVG path is important: short per-facet dashed paths can
  // look solid because the dash pattern restarts on every tiny segment.
  const subdivisionsPerEdge = 10;
  const segments = [];

  for (let i = 0; i < ring.length; i++) {
    const startIndex = ring[i];
    const endIndex = ring[(i + 1) % ring.length];
    const start = model.vertices[startIndex];
    const end = model.vertices[endIndex];
    const mappedStart = mapped[startIndex];
    const mappedEnd = mapped[endIndex];

    if (!start || !end || !mappedStart || !mappedEnd) continue;

    for (let j = 0; j < subdivisionsPerEdge; j++) {
      const t0 = j / subdivisionsPerEdge;
      const t1 = (j + 1) / subdivisionsPerEdge;
      const tm = (t0 + t1) / 2;

      const midpoint = {
        x: start.x + (end.x - start.x) * tm,
        y: start.y + (end.y - start.y) * tm,
        z: start.z + (end.z - start.z) * tm
      };
      const classification = isCylinderEdgePointHiddenFromPlan(model, midpoint)
        ? "hidden"
        : "visible";

      const p0 = [
        mappedStart[0] + (mappedEnd[0] - mappedStart[0]) * t0,
        mappedStart[1] + (mappedEnd[1] - mappedStart[1]) * t0
      ];
      const p1 = [
        mappedStart[0] + (mappedEnd[0] - mappedStart[0]) * t1,
        mappedStart[1] + (mappedEnd[1] - mappedStart[1]) * t1
      ];

      segments.push({ classification, p0, p1 });
    }
  }

  if (!segments.length) return;

  const runs = [];
  for (const segment of segments) {
    let run = runs[runs.length - 1];

    if (!run || run.classification !== segment.classification) {
      run = {
        classification: segment.classification,
        points: [segment.p0, segment.p1]
      };
      runs.push(run);
    } else {
      run.points.push(segment.p1);
    }
  }

  // Join matching first/last runs across the circular ring seam.
  if (
    runs.length > 1 &&
    runs[0].classification === runs[runs.length - 1].classification
  ) {
    const first = runs[0];
    const last = runs[runs.length - 1];
    const merged = {
      classification: first.classification,
      points: last.points.concat(first.points.slice(1))
    };
    runs[0] = merged;
    runs.pop();
  }

  for (const run of runs) {
    const path = run.points.map((point, index) =>
      `${index ? "L" : "M"} ${point[0].toFixed(2)} ${point[1].toFixed(2)}`
    ).join(" ");

    const isHidden = run.classification === "hidden";
    const target = isHidden ? hiddenLines : visibleLines;
    target.push(`
      <path d="${path}" fill="none"
        stroke="${isHidden ? "#64748b" : "#26364d"}"
        stroke-width="${isHidden ? "1.7" : "2.3"}"
        ${isHidden ? 'stroke-dasharray="6 4" opacity=".9"' : 'stroke-linecap="round"'} />
    `);
  }
}

export function classifyModelEdges(model, view) {
  const adjacency = buildEdgeAdjacency(model.faces || []);
  const faceNormals = (model.faces || []).map(face =>
    getFaceNormal(model.vertices || [], face)
  );
  const classifications = new Map();

  const capFaces = new Set(model.capFaceIndices || []);

  for (const edge of model.edges || []) {
    const key = edgeKey(edge.start, edge.end);

    if (model.type !== "solid") {
      classifications.set(key, "visible");
      continue;
    }

    if (model.curvedSurface) {
      const connected = adjacency.get(key) || [];
      const capAdjacent = connected.filter(index => capFaces.has(index));
      const sideAdjacent = connected.filter(index => !capFaces.has(index));

      if (capAdjacent.length) {
        classifications.set(
          key,
          classifySolidEdge(model, edge, faceNormals, adjacency, view)
        );
        continue;
      }

      // The faceted side mesh of a cone/cylinder is only a rendering aid.
      // In the 3D projection overlay, show true silhouette generators but
      // omit internal mesh seams entirely instead of drawing them as hidden
      // engineering edges.
      if (sideAdjacent.length >= 2) {
        const direction = getViewDirection(view);
        const values = sideAdjacent.slice(0, 2).map(index =>
          dot(faceNormals[index], direction)
        );
        const hasFront = values.some(value => value > EPSILON);
        const hasBack = values.some(value => value < -EPSILON);
        const hasTangent = values.some(value => Math.abs(value) <= EPSILON);

        classifications.set(
          key,
          (hasFront && hasBack) || (hasTangent && (hasFront || hasBack))
            ? "visible"
            : null
        );
        continue;
      }

      classifications.set(key, null);
      continue;
    }

    classifications.set(
      key,
      classifySolidEdge(model, edge, faceNormals, adjacency, view)
    );
  }
  return classifications;
}

function drawSolidProjection(mapped, model, view) {
  const adjacency = buildEdgeAdjacency(model.faces || []);

  const faceNormals = (model.faces || []).map(face =>
    getFaceNormal(model.vertices, face)
  );

  const hiddenLines = [];
  const visibleLines = [];

  for (const edge of model.edges || []) {
    const a = mapped[edge.start];
    const b = mapped[edge.end];

    if (!a || !b) continue;

    // A 3D edge parallel to the viewing direction may
    // collapse to a point in the 2D projection.
    const projectedLength = Math.hypot(
      b[0] - a[0],
      b[1] - a[1]
    );

    if (projectedLength < 0.01) continue;

    const classification = classifySolidEdge(
      model,
      edge,
      faceNormals,
      adjacency,
      view
    );

    if (classification === "hidden") {
      hiddenLines.push(makeSvgLine(
        a,
        b,
        `stroke="#64748b"
         stroke-width="1.7"
         stroke-dasharray="6 4"
         opacity=".85"
         fill="none"`
      ));
    } else {
      visibleLines.push(makeSvgLine(
        a,
        b,
        `stroke="#26364d"
         stroke-width="2.3"
         stroke-linecap="round"
         fill="none"`
      ));
    }
  }

  // Draw hidden edges first, then visible edges.
  // This prevents coincident visible edges from being
  // obscured by hidden dashed lines.
  return hiddenLines.join("") + visibleLines.join("");
}

// A cone's apex-to-rim edges are true surface generators, not tessellation
// seams. Draw the generators belonging to front-facing side facets as fine
// dashed construction strokes in every orthographic view. Silhouette
// generators are left to the solid contour pass below.
function drawConeGenerators(mapped, model, view, faceNormals, adjacency) {
  const baseFaceIndex = (model.capFaceIndices || [0])[0];
  const baseRing = model.faces?.[baseFaceIndex] || [];
  const apexIndex = model.vertices.length - 1;
  const apexPoint = mapped[apexIndex];

  if (!apexPoint || baseRing.length < 3) return "";

  const direction = getViewDirection(view);
  const capFaces = new Set(model.capFaceIndices || [baseFaceIndex]);
  const generators = [];

  for (const rimIndex of baseRing) {
    const rimPoint = mapped[rimIndex];
    if (!rimPoint) continue;

    const projectedLength = Math.hypot(
      rimPoint[0] - apexPoint[0],
      rimPoint[1] - apexPoint[1]
    );
    if (projectedLength < 0.5) continue;

    const connectedSideFaces = (adjacency.get(edgeKey(rimIndex, apexIndex)) || [])
      .filter(index => !capFaces.has(index));
    const facingValues = connectedSideFaces.map(index =>
      dot(faceNormals[index], direction)
    );
    const hasFront = facingValues.some(value => value > EPSILON);
    const hasBack = facingValues.some(value => value < -EPSILON);
    const hasTangent = facingValues.some(value => Math.abs(value) <= EPSILON);

    // True silhouette generators are drawn as solid outlines by the normal
    // edge pass. Avoid laying a dashed stroke over those stronger contours.
    if (!hasFront || (hasBack && hasFront) || (hasTangent && hasFront)) {
      continue;
    }

    generators.push(makeSvgLine(
      apexPoint,
      rimPoint,
      `stroke="#64748b"
       stroke-width="1.15"
       stroke-dasharray="2.6 2.8"
       stroke-linecap="round"
       opacity=".88"
       fill="none"`
    ));
  }

  return generators.join("");
}

// Cone and cylinder side faces are only a tessellation of smooth curved
// surfaces. Show cap rims and true silhouette generators, never the mesh seams.
// Rim portions hidden behind the solid use engineering dashed-line styling.
function drawCurvedProjection(mapped, model, view) {
  const faces = model.faces || [];
  const capFaces = new Set(model.capFaceIndices || [0]);
  const faceNormals = faces.map(face =>
    getFaceNormal(model.vertices, face)
  );
  const adjacency = buildEdgeAdjacency(faces);
  const hiddenLines = [];
  const visibleLines = [];
  const cylinderPlanRingsCoincide =
    model.solidType === "cylinder" &&
    view === "plan" &&
    projectedCapRingsCoincide(model, mapped);
  const cylinderPlanRimEdges = new Set();

  if (model.solidType === "cylinder" && view === "plan" && !cylinderPlanRingsCoincide) {
    for (const capIndex of model.capFaceIndices || []) {
      const ring = faces[capIndex] || [];
      drawCylinderPlanRim(ring, mapped, model, hiddenLines, visibleLines);

      for (let i = 0; i < ring.length; i++) {
        cylinderPlanRimEdges.add(edgeKey(
          ring[i],
          ring[(i + 1) % ring.length]
        ));
      }
    }
  }

  for (const edge of model.edges || []) {
    const a = mapped[edge.start];
    const b = mapped[edge.end];
    if (!a || !b) continue;

    const projectedLength = Math.hypot(
      b[0] - a[0],
      b[1] - a[1]
    );
    if (projectedLength < 0.01) continue;

    const key = edgeKey(edge.start, edge.end);
    if (cylinderPlanRimEdges.has(key)) continue;

    const connected = adjacency.get(key) || [];
    if (connected.length < 2) continue;

    const capAdjacent = connected.filter(index => capFaces.has(index));
    const sideAdjacent = connected.filter(index => !capFaces.has(index));
    let classification = null;

    if (capAdjacent.length && sideAdjacent.length) {
      // From above, the cone's base circumference is its silhouette. For a
      // cylinder, only the upper cap rim is visible; its lower rim projects to
      // the same circle and would otherwise overdraw it.
      if (view === "plan") {
        if (model.solidType === "cone") {
          classification = "visible";
        } else if (model.solidType === "cylinder") {
          const capIndex = capAdjacent[0];
          const capFacing = dot(
            faceNormals[capIndex],
            getViewDirection(view)
          );

          if (cylinderPlanRingsCoincide) {
            // Upright cylinder: both rims occupy the same plan circle.
            // Draw just the upper rim to avoid doubled strokes.
            classification = capFacing > EPSILON ? "visible" : null;
          } else {
            // Rim edges are processed as complete ordered rings before this
            // loop so visible/hidden dash phases remain continuous.
            classification = "handled";
          }
        }
      } else {
        const direction = getViewDirection(view);
        const facingValues = connected.map(index =>
          dot(faceNormals[index], direction)
        );
        classification = facingValues.some(value => value > EPSILON)
          ? "visible"
          : "hidden";
      }
    } else if (sideAdjacent.length >= 2) {
      // A side-side mesh edge is a real projected contour only where the
      // adjacent curved-surface facets change from front-facing to
      // back-facing. All other radial segments are tessellation seams.
      const direction = getViewDirection(view);
      const values = sideAdjacent.slice(0, 2).map(index =>
        dot(faceNormals[index], direction)
      );
      const hasFront = values.some(value => value > EPSILON);
      const hasBack = values.some(value => value < -EPSILON);
      const hasTangent = values.some(value => Math.abs(value) <= EPSILON);

      if ((hasFront && hasBack) || (hasTangent && (hasFront || hasBack))) {
        classification = "visible";
      }
    }

    // The cylinder plan rim was already split into visible/hidden subpaths.
    if (classification === "handled") continue;

    // Do not draw internal tessellation edges.
    if (!classification) continue;

    if (classification === "hidden") {
      hiddenLines.push(makeSvgLine(
        a,
        b,
        `stroke="#64748b"
         stroke-width="1.7"
         stroke-dasharray="6 4"
         opacity=".9"
         fill="none"`
      ));
    } else {
      visibleLines.push(makeSvgLine(
        a,
        b,
        `stroke="#26364d"
         stroke-width="2.3"
         stroke-linecap="round"
         fill="none"`
      ));
    }
  }

  // The cone uses its actual apex-to-rim surface generators in all three
  // views. Keep these fine dashed strokes underneath the stronger silhouette
  // and base-rim outlines so the contours remain crisp.
  let result = "";
  if (model.solidType === "cone") {
    result += drawConeGenerators(
      mapped,
      model,
      view,
      faceNormals,
      adjacency
    );
  }

  // Draw hidden rim segments first so visible contours stay crisp.
  result += hiddenLines.join("") + visibleLines.join("");

  // In plan, identify the projected apex without drawing a false radius
  // from the apex to every point on the base circumference.
  if (model.solidType === "cone" && view === "plan") {
    const apexIndex = model.vertices.length - 1;
    const apex = mapped[apexIndex];
    if (apex) {
      result += `
        <circle cx="${apex[0].toFixed(2)}" cy="${apex[1].toFixed(2)}"
          r="2.6" fill="#26364d" />
      `;
    }
  }

  return result;
}

function createProjectionPath(mapped, isLine) {
  return mapped.map((p, i) =>
    `${i ? "L" : "M"} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`
  ).join(" ") + (isLine ? "" : " Z");
}

export function drawProjection(container, vertices, view, model) {
  if (!vertices?.length) {
    container.innerHTML = "";
    return;
  }

  // Convert the mathematical 3D coordinates into 2D.
  const points = vertices.map(p =>
    projectPoint(p, view)
  );

  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);

  let minX = Math.min(...xs);
  let maxX = Math.max(...xs);

  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);

  if (maxX - minX < 1) {
    minX -= 0.5;
    maxX += 0.5;
  }

  if (maxY - minY < 1) {
    minY -= 0.5;
    maxY += 0.5;
  }

  // Curved-cylinder plan views can span a wide pair of offset ellipses when
  // the axis is tilted. Reserve a little extra room for the complete outer rim
  // and its dashed stroke so no part is visually clipped by the SVG viewport.
  const fitPadding =
    model.type === "solid" &&
    model.solidType === "cylinder" &&
    view === "plan"
      ? 48
      : PADDING;

  // Uniform scaling prevents distortion and fits every projected vertex.
  const sx = (WIDTH - 2 * fitPadding) / (maxX - minX);
  const sy = (HEIGHT - 2 * fitPadding) / (maxY - minY);

  const scale = Math.min(sx, sy);

  const ox =
    (WIDTH - (maxX - minX) * scale) / 2 -
    minX * scale;

  const oy =
    (HEIGHT - (maxY - minY) * scale) / 2 +
    maxY * scale;

  const mapped = points.map(p => [
    ox + p.x * scale,
    oy - p.y * scale
  ]);

  const isLine = model.type === "line";
  const isSolid = model.type === "solid";

  let drawing = "";
  let markers = "";

  if (isSolid) {
    drawing = model.curvedSurface && !model.section
      ? drawCurvedProjection(mapped, model, view)
      : drawSolidProjection(mapped, model, view);
  } else {
    const path = createProjectionPath(mapped, isLine);

    drawing = `
      <path
        d="${path}"
        fill="${isLine ? "none" : "#8d83ff"}"
        fill-opacity=".13"
        stroke="#26364d"
        stroke-width="2.5"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
    `;

    markers = mapped.map((p, i) => `
      <circle
        cx="${p[0].toFixed(2)}"
        cy="${p[1].toFixed(2)}"
        r="3"
        fill="#168b70"
      />

      ${isLine ? `
        <text
          x="${p[0] + 7}"
          y="${p[1] - 7}"
          font-size="11"
          fill="#334155"
        >${i === 0 ? "A" : "B"}</text>
      ` : ""}
    `).join("");
  }

  container.innerHTML = `
    <svg
      viewBox="0 0 ${WIDTH} ${HEIGHT}"
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="${view} projection"
    >
      <defs>
        <pattern
          id="grid-${view}"
          width="20"
          height="20"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M20 0 L0 0 0 20"
            fill="none"
            stroke="#e2e7ee"
            stroke-width="1"
          />
        </pattern>
      </defs>

      <rect
        width="${WIDTH}"
        height="${HEIGHT}"
        fill="url(#grid-${view})"
      />

      ${drawing}
      ${markers}
    </svg>
  `;
}
