import { drawProjection } from "./viewRenderer.js";
export function updateAllProjections(model) {
  drawProjection(document.getElementById("planView"), model.vertices, "plan", model);
  drawProjection(document.getElementById("elevationView"), model.vertices, "elevation", model);
  drawProjection(document.getElementById("sideView"), model.vertices, "side", model);
}
