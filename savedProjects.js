const PROFILE_NAME_KEY = "trace-x-profile-name";
const SAVED_PROJECTS_KEY = "trace-x-saved-projects-v1";
const DEFAULT_PROJECT_LIMIT = 40;
const MAX_PROJECT_NAME_LENGTH = 80;

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `project-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeName(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_PROJECT_NAME_LENGTH);
}

export function createSavedProjectStore({ storage = defaultStorage(), maxProjects = DEFAULT_PROJECT_LIMIT } = {}) {
  function requireStorage() {
    if (!storage || typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
      throw new Error("Browser storage is unavailable. Open TRACE-X in a normal browser tab and try again.");
    }
    return storage;
  }

  function readProjects() {
    const activeStorage = requireStorage();
    const raw = activeStorage.getItem(SAVED_PROJECTS_KEY);
    if (!raw) return [];

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("Saved projects could not be read because the local project list is damaged. Do not clear browser storage; ask for help first.");
    }

    if (!Array.isArray(parsed)) {
      throw new Error("Saved projects could not be read because the local project list has an unexpected format.");
    }

    return parsed.filter(project =>
      project &&
      typeof project.id === "string" &&
      typeof project.name === "string" &&
      project.snapshot &&
      typeof project.snapshot === "object"
    );
  }

  function writeProjects(projects) {
    try {
      requireStorage().setItem(SAVED_PROJECTS_KEY, JSON.stringify(projects));
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Browser storage")) throw error;
      throw new Error("TRACE-X could not save this project. Your browser storage may be full or unavailable.");
    }
  }

  return {
    maxProjects,

    getProfileName() {
      try {
        return normalizeName(requireStorage().getItem(PROFILE_NAME_KEY) || "");
      } catch {
        return "";
      }
    },

    setProfileName(value) {
      const name = normalizeName(value);
      try {
        const activeStorage = requireStorage();
        if (name) activeStorage.setItem(PROFILE_NAME_KEY, name);
        else activeStorage.removeItem(PROFILE_NAME_KEY);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Browser storage")) throw error;
        throw new Error("TRACE-X could not save your profile name. Browser storage may be unavailable.");
      }
      return name;
    },

    getProjects() {
      return readProjects().sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0));
    },

    getProject(id) {
      return readProjects().find(project => project.id === id) || null;
    },

    saveProject({ name, snapshot, summary = "", id = null }) {
      const cleanName = normalizeName(name);
      if (!cleanName) throw new Error("Enter a name for this project.");
      if (!snapshot || typeof snapshot !== "object" || !snapshot.controls || typeof snapshot.controls !== "object") {
        throw new Error("This project could not be saved because its workspace settings are incomplete.");
      }

      const projects = readProjects();
      const existingIndex = id ? projects.findIndex(project => project.id === id) : -1;
      if (existingIndex < 0 && projects.length >= maxProjects) {
        throw new Error(`You have reached the ${maxProjects}-project limit. Delete an older project before saving another.`);
      }

      const now = new Date().toISOString();
      const existing = existingIndex >= 0 ? projects[existingIndex] : null;
      const project = {
        id: existing?.id || makeId(),
        name: cleanName,
        summary: String(summary || "").slice(0, 160),
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        snapshot
      };

      if (existingIndex >= 0) projects[existingIndex] = project;
      else projects.push(project);
      writeProjects(projects);
      return project;
    },

    deleteProject(id) {
      const projects = readProjects();
      const next = projects.filter(project => project.id !== id);
      if (next.length === projects.length) return false;
      writeProjects(next);
      return true;
    }
  };
}

export { PROFILE_NAME_KEY, SAVED_PROJECTS_KEY, DEFAULT_PROJECT_LIMIT, MAX_PROJECT_NAME_LENGTH };
