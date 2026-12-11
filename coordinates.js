// Engineering-drawing convention used throughout the public model:
// HP is y = 0, VP is z = 0; +Y is above HP and +Z is in front of VP.
// Three.js uses the same axis orientation, so no axis swap is needed.
export function toThreeVector(THREE, point) {
  return new THREE.Vector3(point.x, point.y, point.z);
}

// Each 2D drawing is the orthographic view seen by an observer in the
// corresponding direction. The screen axes match that observer's camera.
export function projectPoint(point, view) {
  // Top observer (+Y): +Z is toward the viewer, so it appears at the bottom.
  if (view === "plan") return { x: point.x, y: -point.z };
  // Front observer (+Z): +X is screen-right and +Y is screen-up.
  if (view === "elevation") return { x: point.x, y: point.y };
  // Right observer (+X): screen-right points toward -Z.
  if (view === "side") return { x: -point.z, y: point.y };
  throw new Error(`Unknown projection view: ${view}`);
}
