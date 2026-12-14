// Estado de expandido/colapsado del árbol lateral, compartido por todos los
// TreeItem y persistido entre sesiones (misma convención de localStorage que
// sort y spellcheck). Por defecto las carpetas de primer nivel van abiertas;
// en cuanto el usuario alterna una, su estado queda guardado por path.
const KEY = 'freemd:tree-expanded:v1';

function readPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

const expandedByPath = $state(readPrefs());

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...expandedByPath }));
  } catch {
    // Modo privado / cuota llena: el estado sigue vivo en memoria.
  }
}

export function isExpanded(path, depth) {
  const value = expandedByPath[path];
  return typeof value === 'boolean' ? value : depth === 0;
}

export function setExpanded(path, value) {
  expandedByPath[path] = value;
  persist();
}

// Colapsa recursivamente todas las carpetas del árbol (el botón del header).
export function collapseAll(nodes) {
  for (const node of nodes ?? []) {
    if (node.type === 'folder') {
      expandedByPath[node.path] = false;
      collapseAll(node.children);
    }
  }
  persist();
}
