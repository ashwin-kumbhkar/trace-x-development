import { classifyModelEdges } from "./viewRenderer.js";

const EDGE_KEY = (a, b) => `${Math.min(a, b)}:${Math.max(a, b)}`;

export function createProjectionOverlays(THREE, scene) {
  const root = new THREE.Group();
  const hpGroup = new THREE.Group();
  const vpGroup = new THREE.Group();
  root.add(hpGroup, vpGroup);
  scene.add(root);

  function clear(group) {
    while (group.children.length) {
      const child = group.children[0];
      group.remove(child);
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach(material => material.dispose());
      } else {
        child.material?.dispose();
      }
    }
  }

  function addLineSegments(group, segments, materialOptions, dashed = false) {
    if (!segments.length) return;
    const points = segments.flatMap(segment => [
      new THREE.Vector3(...segment[0]),
      new THREE.Vector3(...segment[1])
    ]);
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = dashed
      ? new THREE.LineDashedMaterial(materialOptions)
      : new THREE.LineBasicMaterial(materialOptions);
    const lines = new THREE.LineSegments(geometry, material);
    if (dashed) lines.computeLineDistances();
    lines.renderOrder = 8;
    group.add(lines);
  }

  function getProjectedPoint(point, plane) {
    // Offset by a small amount so the overlay sits just above the translucent
    // reference plane and does not flicker from z-fighting.
    return plane === "HP"
      ? [point.x, 0.045, point.z]
      : [point.x, point.y, 0.045];
  }

  function renderPlane(model, plane, group, showProjectors) {
    if (!model?.vertices?.length) return;
    const view = plane === "HP" ? "plan" : "elevation";
    const classifications = classifyModelEdges(model, view);
    const visible = [];
    const hidden = [];
    const projectors = [];

    for (const edge of model.edges || []) {
      const start = model.vertices[edge.start];
      const end = model.vertices[edge.end];
      if (!start || !end) continue;
      const projectedStart = getProjectedPoint(start, plane);
      const projectedEnd = getProjectedPoint(end, plane);
      const projectedLength = Math.hypot(
        projectedEnd[0] - projectedStart[0],
        projectedEnd[1] - projectedStart[1],
        projectedEnd[2] - projectedStart[2]
      );
      if (projectedLength > 0.01) {
        const classification = classifications.get(EDGE_KEY(edge.start, edge.end));
        if (classification === "hidden") hidden.push([projectedStart, projectedEnd]);
        else if (classification === "visible") visible.push([projectedStart, projectedEnd]);
      }
    }

    if (showProjectors) {
      for (const point of model.vertices) {
        const projected = getProjectedPoint(point, plane);
        const original = [point.x, point.y, point.z];
        const length = Math.hypot(
          original[0] - projected[0],
          original[1] - projected[1],
          original[2] - projected[2]
        );
        if (length > 0.05) projectors.push([original, projected]);
      }
    }

    addLineSegments(group, projectors, {
      color: 0x7edbc2,
      transparent: true,
      opacity: 0.72,
      dashSize: 2.2,
      gapSize: 1.6,
      depthTest: false
    }, true);
    addLineSegments(group, hidden, {
      color: 0x71829c,
      transparent: true,
      opacity: 0.9,
      dashSize: 2.5,
      gapSize: 1.8,
      depthTest: false
    }, true);
    addLineSegments(group, visible, {
      color: plane === "HP" ? 0x62c8d7 : 0xb3a2ff,
      transparent: true,
      opacity: 0.98,
      depthTest: false
    });
  }

  function update(model, options = {}) {
    clear(hpGroup);
    clear(vpGroup);
    const showProjectors = Boolean(options.projectors);
    hpGroup.visible = Boolean(options.hp);
    vpGroup.visible = Boolean(options.vp);
    if (options.hp) renderPlane(model, "HP", hpGroup, showProjectors);
    if (options.vp) renderPlane(model, "VP", vpGroup, showProjectors);
  }

  return { group: root, hpGroup, vpGroup, update };
}
