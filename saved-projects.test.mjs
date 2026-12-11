import test from "node:test";
import assert from "node:assert/strict";
import { createSavedProjectStore, PROFILE_NAME_KEY, SAVED_PROJECTS_KEY } from "./savedProjects.js";

class MemoryStorage {
  #values = new Map();
  getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
  setItem(key, value) { this.#values.set(key, String(value)); }
  removeItem(key) { this.#values.delete(key); }
}

const snapshot = {
  schemaVersion: 1,
  controls: {
    objectType: { kind: "select", value: "solid" },
    solidReferencePlane: { kind: "select", value: "HP" },
    solidRestAngleHP: { kind: "number", value: "25" },
    toggleHP: { kind: "checkbox", checked: true }
  },
  runtime: { previousLaminaSupportPlane: "HP", previousSolidSupportPlane: "HP" }
};

test("profile name is trimmed, persisted and can be cleared", () => {
  const storage = new MemoryStorage();
  const store = createSavedProjectStore({ storage });
  assert.equal(store.getProfileName(), "");
  assert.equal(store.setProfileName("  Ashwin   Kumbhkar  "), "Ashwin Kumbhkar");
  assert.equal(store.getProfileName(), "Ashwin Kumbhkar");
  assert.equal(storage.getItem(PROFILE_NAME_KEY), "Ashwin Kumbhkar");
  store.setProfileName("");
  assert.equal(store.getProfileName(), "");
});

test("projects save, reopen by id, update and delete", () => {
  const storage = new MemoryStorage();
  const store = createSavedProjectStore({ storage });
  const saved = store.saveProject({ name: "  Cube test ", snapshot, summary: "Cube · Resting on HP" });
  assert.equal(saved.name, "Cube test");
  assert.deepEqual(store.getProject(saved.id).snapshot, snapshot);
  assert.equal(store.getProjects().length, 1);
  const reopenedStore = createSavedProjectStore({ storage });
  assert.deepEqual(reopenedStore.getProject(saved.id).snapshot, snapshot);
  const updated = reopenedStore.saveProject({ id: saved.id, name: "Cube updated", snapshot, summary: "Updated" });
  assert.equal(updated.id, saved.id);
  assert.equal(reopenedStore.getProjects().length, 1);
  assert.equal(reopenedStore.getProject(saved.id).name, "Cube updated");
  assert.equal(store.deleteProject(saved.id), true);
  assert.equal(store.deleteProject(saved.id), false);
  assert.equal(store.getProjects().length, 0);
  assert.equal(storage.getItem(SAVED_PROJECTS_KEY), "[]");
});

test("project names are required and the default 40-project limit is enforced", () => {
  const storage = new MemoryStorage();
  const store = createSavedProjectStore({ storage });
  assert.throws(() => store.saveProject({ name: "  ", snapshot }), /Enter a name/);
  for (let index = 1; index <= 40; index += 1) {
    store.saveProject({ name: `Project ${index}`, snapshot });
  }
  assert.throws(() => store.saveProject({ name: "Project 41", snapshot }), /40-project limit/);
  assert.equal(store.getProjects().length, 40);
});

test("unavailable storage reports a useful error when saving", () => {
  const store = createSavedProjectStore({ storage: null });
  assert.equal(store.getProfileName(), "");
  assert.throws(() => store.saveProject({ name: "Test", snapshot }), /Browser storage is unavailable/);
});
