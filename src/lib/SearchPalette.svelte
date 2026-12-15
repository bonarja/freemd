<script>
  import { fly } from 'svelte/transition';
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { searchShortcut } from './platform.js';
  import * as api from './api.js';

  let { onopen, onclose } = $props();

  let q = $state('');
  let results = $state([]);
  let searched = $state(false);
  let busy = $state(false);
  let sel = $state(0);
  let list = $state(null);

  const query = $derived(q.trim());

  // Búsqueda as-you-type con debounce: el cleanup cancela la petición en vuelo
  // (flag `cancelled`), así nunca se pinta una respuesta fuera de orden.
  $effect(() => {
    const value = query;
    let cancelled = false;
    if (!value) {
      results = [];
      searched = false;
      busy = false;
      return;
    }
    busy = true;
    const timer = setTimeout(async () => {
      try {
        const found = await api.searchNotes(value);
        if (cancelled) return;
        results = found;
        sel = 0;
        searched = true;
      } catch {
        if (!cancelled) results = [];
      } finally {
        if (!cancelled) busy = false;
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  // El resultado seleccionado siempre visible al navegar con flechas.
  $effect(() => {
    const index = sel;
    untrack(() => list?.children[index]?.scrollIntoView({ block: 'nearest' }));
  });

  async function pick(result) {
    if (!result) return;
    // onopen devuelve false si la apertura se canceló (cambios sin guardar):
    // en ese caso la paleta permanece abierta.
    const ok = await onopen?.(result);
    if (ok !== false) onclose?.();
  }

  function handleKeydown(event) {
    if (event.key === 'Escape') {
      onclose?.();
    } else if (event.key === 'ArrowDown' || (event.ctrlKey && event.key === 'n')) {
      event.preventDefault();
      if (results.length) sel = (sel + 1) % results.length;
    } else if (event.key === 'ArrowUp' || (event.ctrlKey && event.key === 'p')) {
      event.preventDefault();
      if (results.length) sel = (sel - 1 + results.length) % results.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(results[sel]);
    }
  }

  function autofocus(node) {
    requestAnimationFrame(() => node.focus());
  }
</script>

<button
  class="palette-backdrop"
  tabindex="-1"
  aria-label="Close search"
  onclick={onclose}
></button>

<div
  class="search-palette"
  role="dialog"
  aria-label="Search notes"
  transition:fly={{ y: -12, duration: 160 }}
>
  <div class="palette-input-row">
    <span class="palette-search-icon"><Icon name="search" size={16} /></span>
    <input
      class="palette-input"
      type="text"
      placeholder={`Search notes… (${searchShortcut})`}
      aria-label="Search query"
      autocomplete="off"
      spellcheck="false"
      bind:value={q}
      use:autofocus
      onkeydown={handleKeydown}
    />
    <span class="palette-hint">{busy ? 'Searching…' : 'Esc'}</span>
  </div>

  <div class="palette-results" bind:this={list}>
    {#each results as result, i (result.path)}
      <button
        class="palette-item"
        class:active={i === sel}
        onclick={() => pick(result)}
        onmouseenter={() => (sel = i)}
      >
        <span class="palette-item-top">
          <span class="palette-item-icon"><Icon name={result.type} size={14} /></span>
          <span class="palette-name">{result.name}</span>
          {#if result.dir}
            <span class="palette-dir">{result.dir.replace(/\/$/, '')}</span>
          {/if}
        </span>
        {#if result.snippet}
          <span class="palette-snippet"
            >{result.snippet.slice(0, result.matchStart)}<mark
              >{result.snippet.slice(
                result.matchStart,
                result.matchStart + result.matchLength
              )}</mark
            >{result.snippet.slice(result.matchStart + result.matchLength)}</span
          >
        {/if}
      </button>
    {/each}
    {#if query && searched && !busy && results.length === 0}
      <p class="palette-empty">No matches for “{query}”.</p>
    {/if}
  </div>
</div>
