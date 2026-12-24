// Runs synchronously in <head> on every page, before the first paint, so the
// stored theme and view mode are applied without a visible flash.
// Kept as a file rather than an inline <script> so that script-src can stay
// 'self' without 'unsafe-inline'.

(function () {
    const root = document.documentElement;

    const saved = localStorage.getItem('theme');
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const dark = saved === 'dark' || ((!saved || saved === 'auto') && systemDark);
    root.classList.toggle('dark', dark);
    root.classList.toggle('light', !dark);

    // Pre-select the stored library view. Below 640px the list view is not
    // offered, so the grid wins regardless of what is stored.
    // Harmless on pages without those containers — the selectors match nothing.
    // A class rather than an injected <style>, which style-src 'self' would block.
    const view = window.innerWidth < 640 ? 'grid' : (localStorage.getItem('viewMode') || 'grid');
    root.classList.add(view === 'list' ? 'view-list' : 'view-grid');
})();
