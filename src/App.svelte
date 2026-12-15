<script>
  import Sidebar from './lib/Sidebar.svelte';
  import Editor from './lib/Editor.svelte';
  import Icon from './lib/Icon.svelte';
  import ActionSheet from './lib/ActionSheet.svelte';
  import SearchPalette from './lib/SearchPalette.svelte';
  import * as api from './lib/api.js';
  import { untrack } from 'svelte';
  import { router, navigate, pathToUrl, urlToCandidates } from './lib/router.svelte.js';

  let tree = $state(null);
  let root = $state('~/freemd');
  let current = $state(null);
  let content = $state('');
  let saved = $state('');

  // El modo del editor se recuerda entre notas y sesiones (misma convención
  // que la sidebar; los valores ajenos al whitelist caen en edit).
  const savedMode = localStorage.getItem('freemd:mode:v1');
  let mode = $state(
    savedMode === 'split' || savedMode === 'preview' ? savedMode : 'edit'
  );

  $effect(() => {
    localStorage.setItem('freemd:mode:v1', mode);
  });

  let resources = $state([]);
  let panelOpen = $state(false);
  let savedFlash = $state(false);

  let toast = $state(null);
  let toastTimer;
  let autosaveTimer;
  let flashTimer;
  let fileInput = $state(null);
  let createRequest = $state(0);
  let nodeSheet = $state(null);
  let renameTarget = $state(null);
  let folderPickerNode = $state(null);
  let paletteOpen = $state(false);

  const nodeSheetActions = $derived.by(() => {
    if (!nodeSheet) return [];
    // Snapshot: onclose() pone nodeSheet en null ANTES de ejecutar la acción.
    const node = nodeSheet;
    const images = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'];
    const icon = node.type === 'note' ? 'note' : images.includes(node.ext) ? 'image' : 'file';
    return [
      { label: 'Open', icon, onclick: () => openNode(node) },
      { label: 'Rename', icon: 'pencil', onclick: () => (renameTarget = node) },
      { label: 'Move to…', icon: 'folder', onclick: () => (folderPickerNode = node) },
      { label: 'Delete', icon: 'trash', danger: true, onclick: () => handleDelete(node) }
    ];
  });

  function collectFolders(nodes, acc = []) {
    for (const node of nodes) {
      if (node.type === 'folder') {
        acc.push(node);
        collectFolders(node.children ?? [], acc);
      }
    }
    return acc;
  }

  const folderPickerActions = $derived.by(() => {
    if (!folderPickerNode) return [];
    const node = folderPickerNode;
    const from = node.dir ?? node.path;
    const actions = [
      { label: 'Notes root', icon: 'folder', onclick: () => handleMove(from, '') }
    ];
    for (const folder of collectFolders(tree ?? [])) {
      if (folder.path === node.path || folder.path.startsWith(`${node.path}/`)) continue;
      actions.push({
        label: folder.path,
        icon: 'folder',
        onclick: () => handleMove(from, folder.path)
      });
    }
    return actions;
  });

  const mobileQuery =
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)') : null;
  let isMobile = $state(mobileQuery?.matches ?? false);

  $effect(() => {
    if (!mobileQuery) return;
    const update = () => (isMobile = mobileQuery.matches);
    update();
    mobileQuery.addEventListener('change', update);
    return () => mobileQuery.removeEventListener('change', update);
  });

  // En móvil el drawer arranca cerrado y no se persiste; en desktop se respeta
  // lo guardado (clave v2: la v1 quedó contaminada con estados de móvil).
  let sidebarOpen = $state(
    !mobileQuery?.matches && localStorage.getItem('freemd:sidebar:v2') !== '0'
  );

  $effect(() => {
    if (isMobile) return;
    localStorage.setItem('freemd:sidebar:v2', sidebarOpen ? '1' : '0');
  });

  // Sin nota seleccionada en desktop el sidebar siempre está abierto,
  // sin importar el valor persistido del toggle.
  const sidebarVisible = $derived(current === null && !isMobile ? true : sidebarOpen);

  function toggleSidebar() {
    sidebarOpen = !sidebarOpen;
  }

  function requestNewNote() {
    if (!sidebarVisible) sidebarOpen = true; // el formulario vive en el sidebar
    createRequest++;
  }

  const dirty = $derived(Boolean(current?.text) && content !== saved);

  const uploadDir = $derived.by(() => {
    if (!current) return null;
    const parts = current.path.split('/');
    parts.pop();
    const base = parts[parts.length - 1] ?? '';
    return base.endsWith('-md') ? parts.join('/') : null;
  });

  function notify(message, kind = 'ok') {
    toast = { message, kind };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 2600);
  }

  async function refresh() {
    try {
      const data = await api.getTree();
      tree = data.tree;
      root = data.root;
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function loadResources() {
    if (uploadDir === null) {
      resources = [];
      return;
    }
    try {
      resources = (await api.getResources(uploadDir)).files;
    } catch {
      resources = [];
    }
  }

  // Carga en el editor un path del API. Con fromUrl=true (carga directa,
  // atrás/adelante) NO se toca el historial: la URL ya está donde toca.
  async function loadFromPath(path, options = {}) {
    const file = await api.readFile(path);
    current = file;
    content = file.text ? file.content : '';
    saved = content;
    await loadResources();
    if (!options.fromUrl) navigate(pathToUrl(file.path));
  }

  async function openNode(node, options = {}) {
    const target = node.path;
    if (
      !options.force &&
      current &&
      target !== current.path &&
      dirty &&
      !confirm('There are unsaved changes. Continue without saving?')
    ) {
      return false;
    }
    try {
      await loadFromPath(target);
      if (isMobile) sidebarOpen = false; // seleccionar nota cierra el drawer
      return true;
    } catch (error) {
      notify(error.message, 'error');
      return false;
    }
  }

  // --- URL ↔ nota (rutas /note/...) ---------------------------------------
  const urlRoute = $derived(router.route);

  // Efecto de navegación: SOLO reacciona a cambios de ruta (push/replace
  // propios y popstate); `current`/`dirty` se leen con untrack porque son
  // estado interno, no dependencias (si no, re-arraancaría al escribir).
  $effect(() => {
    const route = urlRoute;
    untrack(() => {
      void syncRoute(route);
    });
  });

  async function syncRoute(route) {
    const url = `/note/${route.segments.map(encodeURIComponent).join('/')}`;
    if (route.name === 'note') {
      // La URL ya coincide con la nota abierta (push/replace propios).
      if (current && pathToUrl(current.path) === url) return;
      // Cancelación por cambios sin guardar: restauramos la URL anterior.
      if (dirty && !confirm('There are unsaved changes. Continue without saving?')) {
        navigate(current ? pathToUrl(current.path) : '/', { replace: true });
        return;
      }
      // Probamos candidatos en orden: nota primero (x-md/index.md), luego el
      // archivo suelto x.md si existe en la misma carpeta.
      for (const candidate of urlToCandidates(route.segments.join('/'))) {
        try {
          await loadFromPath(candidate, { fromUrl: true });
          return;
        } catch {}
      }
      notify('Note not found', 'error');
      navigate('/', { replace: true });
      return;
    }
    // Ruta reservada aún sin página (/settings…): tratamos como inicio.
    if (route.name === 'unknown' || route.name === 'notfound') {
      navigate('/', { replace: true });
      return;
    }
    // Volver (atrás) al inicio: vaciamos el editor (con confirm si hay cambios).
    if (current) {
      if (dirty && !confirm('There are unsaved changes. Continue without saving?')) {
        navigate(pathToUrl(current.path), { replace: true });
        return;
      }
      current = null;
      content = '';
      saved = '';
      resources = [];
    }
  }

  async function save(auto = false) {
    if (!current?.text) return;
    try {
      await api.saveFile(current.path, content);
      saved = content;
      if (auto) {
        savedFlash = true;
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => (savedFlash = false), 1600);
      } else {
        notify('Saved');
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  $effect(() => {
    const value = content;
    if (!current?.text || value === saved) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => save(true), 1200);
    return () => clearTimeout(autosaveTimer);
  });

  // El título de la pestaña sigue a la nota abierta (mejor con varias pestañas).
  $effect(() => {
    document.title = current ? `${current.name} · freemd` : 'freemd';
  });

  async function handleCreate(kind, name) {
    try {
      if (kind === 'note') {
        const result = await api.createNote(name);
        await refresh();
        await openNode({ path: result.path, type: 'file' }, { force: true });
        notify('Note created');
      } else {
        await api.createFolder('', name);
        await refresh();
        notify('Folder created');
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function uploadResource(file) {
    if (uploadDir === null) return null;
    try {
      const result = await api.uploadFile(uploadDir, file);
      await refresh();
      await loadResources();
      panelOpen = true;
      return result;
    } catch (error) {
      notify(error.message, 'error');
      return null;
    }
  }

  async function handleUpload(file) {
    const result = await uploadResource(file);
    if (result) notify(`Resource added: ${file.name}`);
  }

  // El pegado necesita el recurso con forma { name, path, type } para insertarlo.
  async function handlePasteImage(file) {
    const result = await uploadResource(file);
    if (!result) return null;
    const name = result.name ?? result.path.split('/').pop();
    notify(`Image pasted: ${name}`);
    return { name, path: result.path, type: 'image' };
  }

  async function handleRemoveResource(resource) {
    if (!confirm(`Delete "${resource.name}"?`)) return;
    try {
      await api.removeEntry(resource.path);
      await loadResources();
      notify('Resource deleted');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function handleExport(format) {
    if (!current?.text) return;
    try {
      if (dirty) await save(true);
      const { blob, filename } = await api.exportFile(current.path, format);
      // Nombre visible: la nota (mi-nota.md), no index.md
      const parts = current.path.split('/');
      let base = current.name.replace(/\.[^.]+$/, '');
      if (/^index$/i.test(base) && parts.length >= 2) {
        base = parts[parts.length - 2].replace(/-md$/, '') || base;
      }
      const name = filename ?? `${base}.${format}`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      URL.revokeObjectURL(url);
      notify(`Exported: ${name}`);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function handleDelete(node) {
    if (!confirm(`Delete "${node.name}"?`)) return;
    try {
      const target = node.dir ?? node.path;
      await api.removeEntry(target);
      if (current && (current.path === target || current.path.startsWith(`${target}/`))) {
        current = null;
        content = '';
        saved = '';
        resources = [];
        // La nota abierta ya no existe: volvemos al inicio sin ensuciar historial.
        navigate('/', { replace: true });
      }
      await refresh();
      notify('Deleted');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  // Recalcula nombre/crumb visibles tras un renombrado, conservando el buffer.
  function relabel(path) {
    const parts = path.split('/');
    const last = parts[parts.length - 1];
    const parent = parts.length >= 2 ? parts[parts.length - 2] : '';
    if (/^index\.md$/i.test(last) && parent.endsWith('-md')) {
      return {
        ...current,
        path,
        name: `${parent.slice(0, -3)}.md`,
        dir: parts.length >= 3 ? `${parts.slice(0, -2).join('/')}/` : ''
      };
    }
    return {
      ...current,
      path,
      name: last,
      dir: parts.length >= 2 ? `${parts.slice(0, -1).join('/')}/` : ''
    };
  }

  async function handleCreateNoteIn(folder, name) {
    try {
      const result = await api.createNote(name, folder.path);
      await refresh();
      await openNode({ path: result.path, type: 'file' }, { force: true });
      notify('Note created');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function handleMove(from, to) {
    const fromParent = from.includes('/') ? from.split('/').slice(0, -1).join('/') : '';
    if (fromParent === to) {
      notify('Already in that folder');
      return;
    }
    try {
      const result = await api.moveEntry(from, to);
      if (current && (current.path === from || current.path.startsWith(`${from}/`))) {
        current = relabel(`${result.path}${current.path.slice(from.length)}`);
        // La URL de la nota cambia con el move (reemplazo, no push).
        navigate(pathToUrl(current.path), { replace: true });
      }
      await refresh();
      notify('Moved');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function handleRename(node, name) {
    const target = node.dir ?? node.path;
    try {
      clearTimeout(autosaveTimer); // evita guardar en la ruta vieja a mitad del rename
      const result = await api.renameEntry(target, name);
      if (
        current &&
        result.path !== target &&
        (current.path === target || current.path.startsWith(`${target}/`))
      ) {
        current = relabel(`${result.path}${current.path.slice(target.length)}`);
        // La URL de la nota cambia con el rename (reemplazo, no push).
        navigate(pathToUrl(current.path), { replace: true });
      }
      await refresh();
      notify('Renamed');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  function pickUpload() {
    fileInput?.click();
  }

  async function handleFileChange(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) await handleUpload(file);
  }

  function handleKeydown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      paletteOpen = !paletteOpen;
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      save();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b') {
      event.preventDefault();
      toggleSidebar();
    }
  }

  function handleBeforeUnload(event) {
    if (dirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  refresh();
</script>

<svelte:window onkeydown={handleKeydown} onbeforeunload={handleBeforeUnload} />

<div class="app">
  {#if sidebarVisible && isMobile}
    <button
      class="drawer-backdrop"
      aria-label="Close sidebar"
      tabindex="-1"
      onclick={toggleSidebar}
    ></button>
  {/if}
  <div class="sidebar-slot" class:collapsed={!sidebarVisible}>
    <Sidebar
      {tree}
      {current}
      {root}
      {uploadDir}
      {createRequest}
      {isMobile}
      {renameTarget}
      onsearch={() => (paletteOpen = true)}
      onopen={openNode}
      oncreate={handleCreate}
      onpick={pickUpload}
      ondelete={handleDelete}
      onrename={handleRename}
      oncreatenotein={handleCreateNoteIn}
      onmove={handleMove}
      onactions={(node) => (nodeSheet = node)}
      onrenamehandled={() => (renameTarget = null)}
    />
  </div>
  <main class="main">
    {#if current}
      <Editor
        file={current}
        bind:content
        bind:mode
        {dirty}
        {savedFlash}
        {resources}
        resourcesEnabled={uploadDir !== null}
        bind:panelOpen
        {sidebarVisible}
        onsidebar={toggleSidebar}
        {isMobile}
        onsave={() => save()}
        onpick={pickUpload}
        onexport={handleExport}
        onremove={handleRemoveResource}
        onpasteimage={handlePasteImage}
      />
    {:else}
      <div class="empty">
        {#if !sidebarVisible && isMobile}
          <button class="icon-btn sidebar-open" title="Show notes" onclick={toggleSidebar}>
            <Icon name="panel" size={16} />
          </button>
        {/if}
        <p class="logo">free<span style="color: var(--green)">md</span></p>
        <p>
          {tree && tree.length === 0 ? 'No notes yet.' : 'Select a note in the sidebar.'}
        </p>
        <button class="primary-btn" onclick={requestNewNote}>
          <Icon name="plus" size={15} />
          New note
        </button>
      </div>
    {/if}
  </main>
  {#if toast}
    <div class="toast {toast.kind}">{toast.message}</div>
  {/if}
  {#if nodeSheet}
    <ActionSheet
      title={nodeSheet.name}
      actions={nodeSheetActions}
      onclose={() => (nodeSheet = null)}
    />
  {/if}
  {#if folderPickerNode}
    <ActionSheet
      title={`Move "${folderPickerNode.name}"`}
      actions={folderPickerActions}
      onclose={() => (folderPickerNode = null)}
    />
  {/if}
  {#if paletteOpen}
    <SearchPalette
      onopen={(node) => openNode(node)}
      onclose={() => (paletteOpen = false)}
    />
  {/if}
  <input type="file" hidden bind:this={fileInput} onchange={handleFileChange} />
</div>
