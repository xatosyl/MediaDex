(() => {
    'use strict';

    const MENU_HIDDEN = ['opacity-0', 'scale-95', 'pointer-events-none'];
    const MENU_SHOWN  = ['opacity-100', 'scale-100', 'pointer-events-auto'];

    function updateTheme(mode) {
        const root = document.documentElement;
        const buttons = {
            auto: document.getElementById('btn-auto'),
            dark: document.getElementById('btn-dark'),
            light: document.getElementById('btn-light'),
        };
        Object.values(buttons).forEach(b => {
            if (!b) return;
            b.classList.remove('theme-btn-active', 'theme-btn-auto-active');
            b.setAttribute('aria-pressed', 'false');
        });

        root.classList.remove('dark', 'light');
        if (mode === 'dark') {
            root.classList.add('dark');
            buttons.dark?.classList.add('theme-btn-active');
            buttons.dark?.setAttribute('aria-pressed', 'true');
        } else if (mode === 'light') {
            root.classList.add('light');
            buttons.light?.classList.add('theme-btn-active');
            buttons.light?.setAttribute('aria-pressed', 'true');
        } else {
            root.classList.add(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
            buttons.auto?.classList.add('theme-btn-auto-active');
            buttons.auto?.setAttribute('aria-pressed', 'true');
        }
    }

    function setTheme(mode) {
        localStorage.setItem('theme', mode);
        updateTheme(mode);
    }

    function setLangMenuOpen(open) {
        const menu = document.getElementById('langMenu');
        const arrow = document.getElementById('langArrow');
        const btn = document.querySelector('[data-action="toggleLangMenu"]');
        if (!menu) return;
        (open ? MENU_HIDDEN : MENU_SHOWN).forEach(c => menu.classList.remove(c));
        (open ? MENU_SHOWN : MENU_HIDDEN).forEach(c => menu.classList.add(c));
        arrow?.classList.toggle('rotate-180', open);
        btn?.setAttribute('aria-expanded', String(open));
    }

    function toggleLangMenu() {
        const menu = document.getElementById('langMenu');
        if (menu) setLangMenuOpen(menu.classList.contains('opacity-0'));
    }

    async function testApiKey() {
        const input = document.getElementById('apiKeyInput');
        const btn = document.getElementById('testApiBtn');
        const icon = document.getElementById('btnIcon');
        const fb = document.getElementById('apiFeedback');
        if (!input || !fb) return;

        const key = input.value.trim();
        if (!key) { input.focus(); return; }

        btn?.classList.add('opacity-70', 'cursor-not-allowed');
        icon?.classList.remove('hidden');
        fb.classList.add('hidden');

        const showResult = (ok, txt) => {
            fb.textContent = txt;
            fb.className = ok
                ? 'mt-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400'
                : 'mt-1.5 text-xs font-medium text-red-600 dark:text-red-400';
            input.classList.toggle('border-emerald-500', ok);
            input.classList.toggle('border-red-500', !ok);
        };

        try {
            const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
            const response = await fetch('/api/test_tmdb', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
                body: JSON.stringify({ api_key: key })
            });
            if (!response.ok) throw new Error('Server returned ' + response.status);
            const data = await response.json();
            fb.classList.remove('hidden');
            showResult(data.status === 'success', data.status === 'success' ? (fb.dataset.msgSuccess || 'OK') : (fb.dataset.msgFail || 'Failed'));
        } catch (e) {
            console.error(e);
            fb.classList.remove('hidden');
            showResult(false, fb.dataset.msgError || 'Error: System not ready.');
        } finally {
            btn?.classList.remove('opacity-70', 'cursor-not-allowed');
            icon?.classList.add('hidden');
        }
    }

    const AUTH_ACTIONS = { toggleLangMenu, testApiKey };

    document.addEventListener('click', e => {
        const menu = document.getElementById('langMenu');
        const langBtn = document.querySelector('[data-action="toggleLangMenu"]');
        if (menu && !menu.classList.contains('opacity-0') && !menu.contains(e.target) && !langBtn?.contains(e.target)) {
            setLangMenuOpen(false);
        }

        const el = e.target.closest('[data-action]');
        if (!el) return;
        const action = el.getAttribute('data-action');
        if (action === 'set-theme') { setTheme(el.getAttribute('data-theme')); return; }
        AUTH_ACTIONS[action]?.(el, e);
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') setLangMenuOpen(false);
    });

    updateTheme(localStorage.getItem('theme') || 'auto');
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (!localStorage.getItem('theme') || localStorage.getItem('theme') === 'auto') {
            updateTheme('auto');
        }
    });
})();
