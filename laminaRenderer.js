
import { toThreeVector } from "./coordinates.js";

export function createObjectRenderer(THREE, scene) {
  const group = new THREE.Group();
  scene.add(group);
  let showImaginaryAxis = false;

  function clear() {
    while (group.children.length) {
      const child = group.children[0];
      group.remove(child);

      child.geometry?.dispose();

      if (Array.isArray(child.material)) {
        child.material.forEach(m => m.dispose());
      } else {
        child.material?.dispose();
      }
    }
  }

  // -----------------------------
  // LINE RENDERING
  // -----------------------------

  function renderLine(model, points) {
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0xffc47b })
    );

    group.add(line);

    points.forEach((p, i) => {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.85, 18, 14),
        new THREE.MeshStandardMaterial({
          color: i === 0 ? 0x78e0b0 : 0xffc47b
        })
      );

      dot.position.copy(p);
      group.add(dot);
    });
  }

  // -----------------------------
  // SOLID RENDERING
  // -----------------------------

  function renderSolid(model, points) {
    const pos = [];

    points.forEach(p => pos.push(p.x, p.y, p.z));

    const geometry = new THREE.BufferGeometry();

    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(pos, 3)
    );

    geometry.setIndex(model.triangles);
    geometry.computeVertexNormals();

    // Keep one consistent material colour for curved solids. The previous
    // vertex-colour ramp could create an overly dark patch as the camera
    // moved around the cone. Shape is now communicated by the mesh normals
    // and the original surface guide lines.
    group.add(new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: 0xffbd73,
        side: THREE.DoubleSide,
        roughness: 0.45,
        metalness: 0.08
      })
    ));

    // Restore the original complete edge network for both curved solids.
    // Cone: base circumference + radial generators.
    // Cylinder: both circular rims + vertical surface generators.
    // This intentionally matches the denser line treatment from the earlier build.
    const outlinePoints = model.edges.flatMap(e => [
      points[e.start],
      points[e.end]
    ]);

    group.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(outlinePoints),
      new THREE.LineBasicMaterial({ color: 0xffe4c2 })
    ));

    if (model.contact && !model.section) {
      const contactPoints = model.contact.indices.map(
        index => points[index]
      );

      if (model.contact.type === "face") {
        group.add(new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(contactPoints),
          new THREE.LineBasicMaterial({ color: 0x78e0b0 })
        ));
      }

      if (model.contact.type === "edge") {
        group.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(contactPoints),
          new THREE.LineBasicMaterial({ color: 0x78e0b0 })
        ));
      }

      if (model.contact.type === "vertex") {
        const marker = new THREE.Mesh(
          new THREE.SphereGeometry(0.9, 18, 14),
          new THREE.MeshBasicMaterial({ color: 0x78e0b0 })
        );

        marker.position.copy(contactPoints[0]);
        group.add(marker);
      }
    }

    // Show the actual external pivot axis when the optional imaginary-axis
    // overlay is enabled. HP uses a global-Y line; VP uses a global-Z line.
    const parameters = model.parameters || {};
    const hpPivotActive = model.rotationAxis === "HP-Y" && (
      Math.abs(parameters.rotationY || 0) > 1e-8 ||
      Math.abs(parameters.restingAngleVP || 0) > 1e-8
    );
    const vpPivotActive = model.rotationAxis === "VP-Z" && (
      Math.abs(parameters.rotationZ || 0) > 1e-8 ||
      Math.abs(parameters.restingAngleVP || 0) > 1e-8
    );

    if (model.rotationPivot && (hpPivotActive || vpPivotActive)) {
      const pivot = toThreeVector(THREE, model.rotationPivot);
      let axisStart;
      let axisEnd;

      if (vpPivotActive) {
        const depthMin = Math.min(0, ...points.map(point => point.z)) - 18;
        const depthMax = Math.max(0, ...points.map(point => point.z)) + 18;
        axisStart = new THREE.Vector3(pivot.x, pivot.y, depthMin);
        axisEnd = new THREE.Vector3(pivot.x, pivot.y, depthMax);
      } else {
        // Keep the original HP imaginary-axis drawing convention unchanged.
        const topY = Math.max(
          pivot.y + 20,
          ...points.map(point => point.y + 12)
        );
        axisStart = new THREE.Vector3(pivot.x, 0, pivot.z);
        axisEnd = new THREE.Vector3(pivot.x, topY, pivot.z);
      }

      const axis = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([axisStart, axisEnd]),
        new THREE.LineDashedMaterial({
          color: 0x78e0b0,
          dashSize: 2.5,
          gapSize: 1.5,
          transparent: true,
          opacity: 0.9,
          depthTest: false
        })
      );
      axis.computeLineDistances();
      axis.renderOrder = 9;
      axis.visible = showImaginaryAxis;
      axis.userData.isImaginaryAxis = true;
      group.add(axis);

      const pivotMarker = new THREE.Mesh(
        new THREE.SphereGeometry(1.05, 18, 14),
        new THREE.MeshBasicMaterial({ color: 0x78e0b0 })
      );
      pivotMarker.position.copy(pivot);
      pivotMarker.renderOrder = 10;
      group.add(pivotMarker);
    }

    if (model.section?.capPolygon?.length >= 3) {
      const capPoints = model.section.capPolygon.map(point =>
        toThreeVector(THREE, point)
      );
      const capPositions = capPoints.flatMap(point => [point.x, point.y, point.z]);
      const capIndices = [];
      for (let i = 1; i < capPoints.length - 1; i++) {
        capIndices.push(0, i, i + 1);
      }
      const capGeometry = new THREE.BufferGeometry();
      capGeometry.setAttribute("position", new THREE.Float32BufferAttribute(capPositions, 3));
      capGeometry.setIndex(capIndices);
      capGeometry.computeVertexNormals();
      group.add(new THREE.Mesh(
        capGeometry,
        new THREE.MeshStandardMaterial({
          color: 0x8ea6c9,
          side: THREE.DoubleSide,
          roughness: 0.68,
          metalness: 0.02
        })
      ));

      group.add(new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(capPoints),
        new THREE.LineBasicMaterial({ color: 0x9fe7d0, linewidth: 1.5 })
      ));

      if (model.section.showHatching && model.section.hatchSegments?.length) {
        const hatchPoints = model.section.hatchSegments.flatMap(segment => [
          toThreeVector(THREE, segment.start),
          toThreeVector(THREE, segment.end)
        ]);
        group.add(new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(hatchPoints),
          new THREE.LineBasicMaterial({ color: 0x344c68, transparent: true, opacity: 0.9 })
        ));
      }
    }

    if (model.section?.showPlane && model.section.plane) {
      const planeGeometry = new THREE.PlaneGeometry(
        model.section.plane.size,
        model.section.plane.size
      );
      const planeMaterial = new THREE.MeshBasicMaterial({
        color: 0x62d5d0,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const cuttingPlane = new THREE.Mesh(planeGeometry, planeMaterial);
      const planeNormal = toThreeVector(THREE, model.section.plane.normal).normalize();
      cuttingPlane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), planeNormal);
      cuttingPlane.position.copy(toThreeVector(THREE, model.section.plane.point));
      // Offset the transparent helper a fraction into the removed half-space
      // so it does not z-fight with the generated section cap.
      const removedSide = model.section.retainedSide === "below" ? 1 : -1;
      cuttingPlane.position.addScaledVector(planeNormal, removedSide * 0.025);
      cuttingPlane.renderOrder = 2;
      group.add(cuttingPlane);

      const referenceMarker = new THREE.Mesh(
        new THREE.SphereGeometry(0.75, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0x9fe7d0 })
      );
      referenceMarker.position.copy(toThreeVector(THREE, model.section.plane.point));
      referenceMarker.renderOrder = 5;
      group.add(referenceMarker);
    }
  }

  // -----------------------------
  // LAMINA RENDERING
  // -----------------------------

  function renderLamina(model, points) {
    const pos = [];

    points.forEach(p => pos.push(p.x, p.y, p.z));

    const geometry = new THREE.BufferGeometry();

    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(pos, 3)
    );

    geometry.setIndex(model.triangles);
    geometry.computeVertexNormals();

    group.add(new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: 0xffbd73,
        side: THREE.DoubleSide,
        roughness: 0.5,
        metalness: 0.06
      })
    ));

    const outlinePoints = model.edges.flatMap(e => [
      points[e.start],
      points[e.end]
    ]);

    group.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(outlinePoints),
      new THREE.LineBasicMaterial({ color: 0xffe4c2 })
    ));

    // Existing support highlighting.

    const supportPoints =
      model.parameters.shape === "circle" ||
      model.parameters.contactMode === "corner"
        ? [points[0]]
        : [points[0], points[1]];

    if (supportPoints.length === 2) {
      group.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(supportPoints),
        new THREE.LineBasicMaterial({ color: 0x78e0b0 })
      ));
    } else {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.75, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0x78e0b0 })
      );

      marker.position.copy(supportPoints[0]);
      group.add(marker);
    }

  }

  // -----------------------------
  // MAIN UPDATE FUNCTION
  // -----------------------------

  function update(model) {
    clear();

    if (!model) return;

    const points = model.vertices.map(p =>
      toThreeVector(THREE, p)
    );

    if (model.type === "line") {
      renderLine(model, points);
      return;
    }

    if (model.type === "solid") {
      renderSolid(model, points);
      return;
    }

    renderLamina(model, points);
  }

  function setImaginaryAxisVisible(visible) {
    showImaginaryAxis = Boolean(visible);
    group.traverse(object => {
      if (object.userData?.isImaginaryAxis) {
        object.visible = showImaginaryAxis;
      }
    });
  }

  return { group, update, setImaginaryAxisVisible };
}
