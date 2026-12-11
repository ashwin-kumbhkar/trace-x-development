
export function createReferencePlanes(THREE, scene) {
  const group = new THREE.Group();

  const hpMaterial = new THREE.MeshBasicMaterial({
    color: 0x42b9cc,
    transparent: true,
    opacity: 0.12,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  const vpMaterial = new THREE.MeshBasicMaterial({
    color: 0x9b83ff,
    transparent: true,
    opacity: 0.12,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  const hp = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 180),
    hpMaterial
  );

  hp.rotation.x = -Math.PI / 2;
  hp.position.y = -0.025;

  const vp = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 180),
    vpMaterial
  );

  vp.position.z = -0.025;

  const hpOutline = new THREE.LineLoop(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: 0x48b7c8,
      transparent: true,
      opacity: 0.7
    })
  );

  const vpOutline = new THREE.LineLoop(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: 0x9b83ff,
      transparent: true,
      opacity: 0.7
    })
  );

  const xy = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.7
    })
  );

  group.add(hp, vp, hpOutline, vpOutline, xy);
  scene.add(group);

  function expandRange(min, max, minimumSize) {
    const center = (min + max) / 2;

    if (max - min < minimumSize) {
      return [
        center - minimumSize / 2,
        center + minimumSize / 2
      ];
    }

    return [min, max];
  }

  function replaceGeometry(object, points) {
    object.geometry.dispose();

    object.geometry = new THREE.BufferGeometry()
      .setFromPoints(points);
  }

  function fitToModel(model) {
    if (!model?.vertices?.length) return;

    const vertices = model.vertices.filter(p =>
      [p.x, p.y, p.z].every(Number.isFinite)
    );
    if (!vertices.length) return;

    const xs = vertices.map(p => p.x);
    const heights = vertices.map(p => p.y);
    const depths = vertices.map(p => p.z);

    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...heights) - Math.min(...heights);
    const spanZ = Math.max(...depths) - Math.min(...depths);
    const largestDimension = Math.max(spanX, spanY, spanZ, 1);
    const margin = Math.max(40, largestDimension * 0.3);

    // Include the common X/Y/Z origin so HP and VP remain visible even when
    // a model is offset entirely above HP or in front of VP.
    let xMin = Math.min(0, ...xs) - margin;
    let xMax = Math.max(0, ...xs) + margin;
    let yMin = Math.min(0, ...heights) - margin;
    let yMax = Math.max(0, ...heights) + margin;
    let zMin = Math.min(0, ...depths) - margin;
    let zMax = Math.max(0, ...depths) + margin;

    [xMin, xMax] = expandRange(xMin, xMax, 180);
    [yMin, yMax] = expandRange(yMin, yMax, 180);
    [zMin, zMax] = expandRange(zMin, zMax, 180);

    const width = xMax - xMin;
    const height = yMax - yMin;
    const depth = zMax - zMin;
    const centerX = (xMin + xMax) / 2;
    const centerY = (yMin + yMax) / 2;
    const centerZ = (zMin + zMax) / 2;

    // HP is the horizontal X-Z plane at Y = 0.
    hp.geometry.dispose();
    hp.geometry = new THREE.PlaneGeometry(width, depth);
    hp.position.set(centerX, -0.025, centerZ);

    // VP is the vertical X-Y plane at Z = 0.
    vp.geometry.dispose();
    vp.geometry = new THREE.PlaneGeometry(width, height);
    vp.position.set(centerX, centerY, -0.025);

    replaceGeometry(hpOutline, [
      new THREE.Vector3(xMin, -0.01, zMin),
      new THREE.Vector3(xMax, -0.01, zMin),
      new THREE.Vector3(xMax, -0.01, zMax),
      new THREE.Vector3(xMin, -0.01, zMax)
    ]);

    replaceGeometry(vpOutline, [
      new THREE.Vector3(xMin, yMin, -0.01),
      new THREE.Vector3(xMax, yMin, -0.01),
      new THREE.Vector3(xMax, yMax, -0.01),
      new THREE.Vector3(xMin, yMax, -0.01)
    ]);

    replaceGeometry(xy, [
      new THREE.Vector3(xMin, 0.025, 0.025),
      new THREE.Vector3(xMax, 0.025, 0.025)
    ]);
  }

  return {
    group,
    hp,
    vp,
    fitToModel,

    setHPVisible(value) {
      hp.visible = value;
      hpOutline.visible = value;
    },

    setVPVisible(value) {
      vp.visible = value;
      vpOutline.visible = value;
    }
  };
}
