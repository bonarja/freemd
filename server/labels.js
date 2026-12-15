// Compartido entre /api/tree y /api/search: una nota es una carpeta -md y se
// presenta como un archivo `<nombre>.md` cuyo `path` es su index.md.
export const isNoteName = (name) => name.endsWith('-md');

// Nombre visible de un archivo: las notas (index.md dentro de carpeta *-md)
// se muestran como `nota.md`; `dir` es la ruta de carpetas para el breadcrumb.
export function fileLabels(rel) {
  const parts = rel.split('/');
  const name = parts[parts.length - 1];
  const parent = parts.length >= 2 ? parts[parts.length - 2] : '';
  if (/^index\.md$/i.test(name) && parent.endsWith('-md')) {
    return {
      name: `${parent.slice(0, -3)}.md`,
      dir: parts.length >= 3 ? `${parts.slice(0, -2).join('/')}/` : ''
    };
  }
  return {
    name,
    dir: parts.length >= 2 ? `${parts.slice(0, -1).join('/')}/` : ''
  };
}
