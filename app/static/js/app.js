(() => {
    'use strict';

    // Page config arrives as inert JSON so script-src stays 'self' without 'unsafe-inline'.
    const pageDataEl = document.getElementById('page-data');
    const pageData = pageDataEl ? JSON.parse(pageDataEl.textContent) : {};
    const i18n = pageData.i18n || {};
    const routes = pageData.routes || {};

    const t = key => (i18n[key] !== undefined ? i18n[key] : key);

    function getCsrfToken() {
        return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
    }

    function csrfHeaders(extra = {}) {
        return Object.assign({ 'X-CSRFToken': getCsrfToken() }, extra);
    }

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function escapeAttr(str) {
        return escapeHtml(str).replace(/\\/g, '&#92;');
    }

    function sanitizePosterUrl(raw) {
        try {
            const u = new URL(String(raw || ''), window.location.origin);
            return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
        } catch (_) {
            return '';
        }
    }

    const PLACEHOLDER_COVER = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMDAiIGhlaWdodD0iNDUwIiB2aWV3Qm94PSIwIDAgMzAwIDQ1MCIgZmlsbD0iIzMzNDE1NSI+PHJlY3Qgd2lkdGg9IjEwMCUiIGhlaWdodD0iMTAwJSIgZmlsbD0iIzFlMjkzYiIvPjwvc3ZnPg==';
    const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const FILTER_STATE_KEY = 'mediadex-filters';
    const DEFAULT_PER_PAGE = 50;
    const FILTER_CONTROLS = {
        q: 'globalSearch', type: 'filterType', format: 'filterFormat', storage: 'filterStorage',
        quality: 'filterQuality', hdr: 'filterHdr', audio: 'filterAudio', year: 'filterYear',
    };
    const DROPDOWNS = {
        toggleLangMenu:     { menu: 'langMenu',     icon: 'langArrow',    rotation: 'rotate-180' },
        toggleSettingsMenu: { menu: 'settingsMenu', icon: 'settingsGear', rotation: 'rotate-90' },
        toggleSortMenu:     { menu: 'sortMenu',     icon: 'sortArrow',    rotation: 'rotate-180' },
    };
    const MENU_HIDDEN = ['opacity-0', 'scale-95', 'pointer-events-none'];
    const MENU_SHOWN  = ['opacity-100', 'scale-100', 'pointer-events-auto'];

    let currentPage = 1;
    let currentPerPage = DEFAULT_PER_PAGE;
    let activeView = window.innerWidth < 640 ? 'grid' : (localStorage.getItem('viewMode') || 'grid');
    let lastItems = [];
    let renderedView = null;
    let selectedIds = new Set();
    let mediaFetchController = null;
    let currentDetailElement = null;
    let currentTrailerKey = null;
    let selectModeActive = false;
    let confirmResolver = null;
    let bulkEditOriginalValues = {};
    let searchTimeout = null;
    let liveSearchTimeout = null;
    let viewResizeTimer = null;

    const currentSort = { column: null, direction: null };
    const focusReturn = new Map();
    const closeTimers = new Map();

    function showToast(message, type = 'info') {
        const container = document.getElementById('toastContainer');
        if (!container || !message) return;

        const palette = {
            success: 'bg-emerald-600 text-white border-emerald-500/40',
            error:   'bg-red-600 text-white border-red-500/40',
            info:    'bg-slate-900 dark:bg-slate-800 text-white border-slate-700',
        };
        const toast = document.createElement('div');
        toast.className = `toast-item pointer-events-auto flex items-center justify-between gap-3 px-4 py-3 rounded-xl shadow-xl border text-sm font-medium ${palette[type] || palette.info}`;
        toast.setAttribute('role', 'status');

        const text = document.createElement('span');
        text.textContent = message;

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'shrink-0 opacity-75 hover:opacity-100 transition p-0.5 rounded-md';
        closeBtn.setAttribute('aria-label', t('close'));
        closeBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>';

        let dismissed = false;
        const dismiss = () => {
            if (dismissed) return;
            dismissed = true;
            toast.classList.remove('toast-show');
            setTimeout(() => toast.remove(), 220);
        };
        closeBtn.addEventListener('click', dismiss);

        toast.append(text, closeBtn);
        container.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('toast-show'));
        setTimeout(dismiss, type === 'error' ? 5500 : 3800);
    }

    function showConfirm({ title = null, message, confirmText = null, danger = false }) {
        return new Promise((resolve) => {
            if (confirmResolver) confirmResolver(false);
            confirmResolver = resolve;

            document.getElementById('confirmModalTitle').textContent = title || t('confirm_title');
            document.getElementById('confirmModalMessage').textContent = message;

            const okBtn = document.getElementById('confirmOkBtn');
            okBtn.textContent = confirmText || t('confirm');
            okBtn.className = danger
                ? 'px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition shadow-xs'
                : 'px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition shadow-xs';

            toggleModal('confirmModal', true);
        });
    }

    function resolveConfirm(result) {
        const resolver = confirmResolver;
        confirmResolver = null;
        if (document.getElementById('confirmModal')?.classList.contains('modal-open')) {
            toggleModal('confirmModal', false);
        }
        if (resolver) resolver(result);
    }

    function setTheme(mode) {
        localStorage.setItem('theme', mode);
        updateTheme(mode);
    }

    function updateTheme(mode) {
        const html = document.documentElement;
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

        html.classList.remove('dark', 'light');
        if (mode === 'dark') {
            html.classList.add('dark');
            buttons.dark?.classList.add('theme-btn-active');
            buttons.dark?.setAttribute('aria-pressed', 'true');
        } else if (mode === 'light') {
            html.classList.add('light');
            buttons.light?.classList.add('theme-btn-active');
            buttons.light?.setAttribute('aria-pressed', 'true');
        } else {
            html.classList.add(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
            buttons.auto?.classList.add('theme-btn-auto-active');
            buttons.auto?.setAttribute('aria-pressed', 'true');
        }
    }

    updateTheme(localStorage.getItem('theme') || 'auto');
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (!localStorage.getItem('theme') || localStorage.getItem('theme') === 'auto') {
            updateTheme('auto');
        }
    });

    function toggleSecretField(inputId, btnId, openId, closedId, showKey, hideKey) {
        const input = document.getElementById(inputId);
        const btn = document.getElementById(btnId);
        const eyeOpen = document.getElementById(openId);
        const eyeClosed = document.getElementById(closedId);
        if (!input || !btn || !eyeOpen || !eyeClosed) return;

        const revealing = input.type === 'password';
        input.type = revealing ? 'text' : 'password';
        eyeOpen.classList.toggle('hidden', revealing);
        eyeClosed.classList.toggle('hidden', !revealing);
        const label = t(revealing ? hideKey : showKey);
        btn.setAttribute('title', label);
        btn.setAttribute('aria-label', label);
    }

    function toggleAccountApiVisibility() {
        toggleSecretField('accountApiInput', 'toggleAccountApiVisibilityBtn', 'accountApiEyeOpen', 'accountApiEyeClosed', 'show_api_key', 'hide_api_key');
    }

    function toggleImportTokenVisibility() {
        toggleSecretField('importTokenInput', 'toggleImportTokenVisibilityBtn', 'importTokenEyeOpen', 'importTokenEyeClosed', 'show_token', 'hide_token');
    }

    async function testAccountApiKey() {
        const input = document.getElementById('accountApiInput');
        const btn = document.getElementById('testAccountApiBtn');
        const icon = document.getElementById('accountBtnIcon');
        const fb = document.getElementById('accountApiFeedback');
        const key = input.value.trim();
        if (!key) { input.focus(); return; }

        btn.classList.add('opacity-70', 'cursor-not-allowed');
        icon.classList.remove('hidden');
        fb.classList.add('hidden');

        try {
            const response = await fetch('/api/test_tmdb', {
                method: 'POST',
                headers: csrfHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ api_key: key })
            });
            const data = await response.json();
            fb.classList.remove('hidden');

            const ok = data.status === 'success';
            fb.textContent = t(ok ? 'api_success' : 'api_fail');
            fb.className = ok
                ? 'mt-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400'
                : 'mt-1.5 text-xs font-medium text-red-600 dark:text-red-400';
            input.classList.toggle('border-emerald-500', ok);
            input.classList.toggle('border-red-500', !ok);
        } catch (_) {
            fb.textContent = t('js_generic_error');
            fb.classList.remove('hidden');
            fb.className = 'mt-1.5 text-xs font-medium text-red-600 dark:text-red-400';
        } finally {
            btn.classList.remove('opacity-70', 'cursor-not-allowed');
            icon.classList.add('hidden');
        }
    }

    async function postImportTokenAction(action) {
        const pwInput = document.querySelector('#accountModal input[name="current_password"]');
        const tokenInput = document.getElementById('importTokenInput');
        const fb = document.getElementById('importTokenFeedback');
        const pw = pwInput ? pwInput.value : '';
        if (!pw) {
            fb.textContent = t('current_password_required');
            fb.className = 'mt-1.5 text-xs font-medium text-red-600 dark:text-red-400';
            fb.classList.remove('hidden');
            pwInput?.focus();
            return;
        }
        try {
            const resp = await fetch('/api/import_token', {
                method: 'POST',
                headers: csrfHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ action, current_password: pw })
            });
            const data = await resp.json();
            fb.classList.remove('hidden');
            if (data.status === 'success') {
                tokenInput.value = data.token || '';
                fb.textContent = t(action === 'generate' ? 'js_token_generated' : 'js_token_cleared');
                fb.className = 'mt-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400';
            } else {
                fb.textContent = t(data.code === 'wrong_password' ? 'msg_pw_incorrect' : 'js_generic_error');
                fb.className = 'mt-1.5 text-xs font-medium text-red-600 dark:text-red-400';
            }
        } catch (_) {
            fb.textContent = t('js_connection_error');
            fb.className = 'mt-1.5 text-xs font-medium text-red-600 dark:text-red-400';
            fb.classList.remove('hidden');
        }
    }

    function toggleSelectMode(forceState) {
        selectModeActive = typeof forceState === 'boolean' ? forceState : !selectModeActive;
        document.body.classList.toggle('select-mode', selectModeActive);
        const btn = document.getElementById('selectModeBtn');
        if (btn) {
            btn.setAttribute('aria-pressed', String(selectModeActive));
            btn.classList.toggle('bg-blue-600', selectModeActive);
            btn.classList.toggle('text-white', selectModeActive);
            btn.classList.toggle('border-blue-600', selectModeActive);
        }
        if (!selectModeActive && selectedIds.size > 0) clearSelection();
    }

    function syncCheckboxes() {
        document.querySelectorAll('.bulk-checkbox[data-id]').forEach(cb => {
            const on = selectedIds.has(parseInt(cb.getAttribute('data-id')));
            cb.checked = on;
            cb.closest('.media-item')?.querySelector('.grid-checkbox-container')?.classList.toggle('selected', on);
        });
    }

    function setSelected(id, checked) {
        if (checked) selectedIds.add(id); else selectedIds.delete(id);
        syncCheckboxes();
        updateBulkUI();
    }

    function clearSelection() {
        selectedIds.clear();
        const selectAllGrid = document.getElementById('selectAllCheckbox');
        if (selectAllGrid) selectAllGrid.checked = false;
        const selectAllList = document.querySelector('#listView thead input[type="checkbox"]');
        if (selectAllList) selectAllList.checked = false;
        syncCheckboxes();
        updateBulkUI();
    }

    function toggleAllVisible(master) {
        const viewId = master.getAttribute('data-select-all') === 'list' ? 'listView' : 'gridView';
        document.getElementById(viewId).querySelectorAll('.bulk-checkbox[data-id]').forEach(cb => {
            const id = parseInt(cb.getAttribute('data-id'));
            if (master.checked) selectedIds.add(id); else selectedIds.delete(id);
        });
        syncCheckboxes();
        updateBulkUI();
    }

    function updateBulkUI() {
        const count = selectedIds.size;
        document.getElementById('bulkActionToolbar').classList.toggle('show', count > 0);
        const label = document.getElementById('bulkSelectedCount');
        if (label) label.textContent = t('selected_count').replace('{count}', count);
    }

    async function deleteSelected() {
        const confirmed = await showConfirm({
            title: t('delete_selected'),
            message: t('delete_bulk_confirm'),
            confirmText: t('delete'),
            danger: true,
        });
        if (!confirmed) return;

        try {
            const response = await fetch('/delete_bulk', {
                method: 'POST',
                headers: csrfHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ ids: Array.from(selectedIds) })
            });
            const result = await response.json();
            if (result.status === 'success') {
                clearSelection();
                if (selectModeActive) toggleSelectMode(false);
                showToast(t('msg_bulk_deleted'), 'success');
                fetchAndRenderMedia(currentPage);
            } else {
                showToast(t('js_error_generic'), 'error');
            }
        } catch (_) {
            showToast(t('js_error_generic'), 'error');
        }
    }

    async function deleteMedia(id, closeDetail = false) {
        const confirmed = await showConfirm({
            title: t('delete'),
            message: t('delete_confirm'),
            confirmText: t('delete'),
            danger: true,
        });
        if (!confirmed) return;

        try {
            const response = await fetch('/delete/' + id, { method: 'POST', headers: csrfHeaders() });
            if (response.ok || response.redirected) {
                selectedIds.delete(id);
                updateBulkUI();
                if (closeDetail && document.getElementById('detailModal')?.classList.contains('modal-open')) {
                    toggleModal('detailModal', false);
                }
                showToast(t('msg_entry_deleted'), 'success');
                fetchAndRenderMedia(currentPage);
            } else {
                showToast(t('js_error_generic'), 'error');
            }
        } catch (_) {
            showToast(t('js_error_generic'), 'error');
        }
    }

    function toggleModal(modalId, forceOpen) {
        const modal = document.getElementById(modalId);
        if (!modal) return;
        const isOpen = modal.classList.contains('modal-open');
        const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !isOpen;
        if (shouldOpen === isOpen) return;

        if (shouldOpen) {
            const pending = closeTimers.get(modalId);
            if (pending) { clearTimeout(pending); closeTimers.delete(modalId); }
            const trigger = document.activeElement;
            // Only restore focus on close when opened via keyboard so mouse clicks do not leave cards stuck focused.
            const fromKeyboard = Boolean(trigger && trigger !== document.body && trigger.matches?.(':focus-visible'));
            focusReturn.set(modalId, { el: trigger, fromKeyboard });
            modal.classList.remove('hidden');
            void modal.offsetWidth;
            modal.classList.remove('modal-closed');
            modal.classList.add('modal-open');
            modal.setAttribute('aria-modal', 'true');
            modal.removeAttribute('aria-hidden');

            const preferred = modalId === 'addModal'
                ? document.getElementById('searchTitle')
                : modalId === 'confirmModal'
                    ? document.getElementById('confirmOkBtn')
                    : modal.querySelector(FOCUSABLE);
            if (preferred) preferred.focus();
            else { modal.setAttribute('tabindex', '-1'); modal.focus(); }
        } else {
            modal.classList.remove('modal-open');
            modal.classList.add('modal-closed');
            modal.setAttribute('aria-hidden', 'true');
            modal.removeAttribute('aria-modal');
            closeTimers.set(modalId, setTimeout(() => {
                modal.classList.add('hidden');
                closeTimers.delete(modalId);
            }, 260));
            if (modalId === 'trailerModal') {
                const frame = document.getElementById('trailerFrame');
                if (frame) frame.src = '';
            }
            const returnTo = focusReturn.get(modalId);
            focusReturn.delete(modalId);
            if (returnTo?.fromKeyboard && returnTo.el && document.contains(returnTo.el)) {
                returnTo.el.focus();
            } else if (document.activeElement && modal.contains(document.activeElement)) {
                document.activeElement.blur();
            }
        }
        document.body.classList.toggle('modal-lock', document.querySelectorAll('.modal-open').length > 0);
    }

    function topmostModal() {
        const open = document.querySelectorAll('.modal-open');
        return open.length ? open[open.length - 1] : null;
    }

    document.addEventListener('keydown', (e) => {
        const modal = topmostModal();

        if (e.key === 'Escape') {
            if (modal && modal.id === 'confirmModal') { resolveConfirm(false); return; }
            if (modal && modal.id) { toggleModal(modal.id, false); return; }
            Object.keys(DROPDOWNS).forEach(name => { if (isMenuOpen(name)) setMenuOpen(name, false); });
            return;
        }

        if (e.key === 'Tab' && modal) {
            const items = Array.from(modal.querySelectorAll(FOCUSABLE)).filter(el => el.offsetParent !== null);
            if (items.length === 0) return;
            const first = items[0], last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    });

    function setMenuOpen(name, open) {
        const { menu, icon, rotation } = DROPDOWNS[name];
        const el = document.getElementById(menu);
        if (!el) return;
        (open ? MENU_HIDDEN : MENU_SHOWN).forEach(c => el.classList.remove(c));
        (open ? MENU_SHOWN : MENU_HIDDEN).forEach(c => el.classList.add(c));
        document.getElementById(icon)?.classList.toggle(rotation, open);
        document.querySelector(`[data-action="${name}"]`)?.setAttribute('aria-expanded', String(open));
    }

    function isMenuOpen(name) {
        return !document.getElementById(DROPDOWNS[name].menu)?.classList.contains('opacity-0');
    }

    function applySortFromMenu(column, direction) {
        setMenuOpen('toggleSortMenu', false);
        currentSort.column = column && direction ? column : null;
        currentSort.direction = column && direction ? direction : null;
        updateSortIcons();
        fetchAndRenderMedia(1);
    }

    document.addEventListener('click', e => {
        Object.entries(DROPDOWNS).forEach(([name, { menu }]) => {
            if (!isMenuOpen(name)) return;
            const inside = document.getElementById(menu)?.contains(e.target);
            const onButton = document.querySelector(`[data-action="${name}"]`)?.contains(e.target);
            if (!inside && !onButton) setMenuOpen(name, false);
        });

        const dropdown = document.getElementById('tmdbSearchDropdown');
        const searchBtn = e.target.closest('[data-action="openTmdbSearch"]');
        if (dropdown && !dropdown.classList.contains('opacity-0') && !dropdown.contains(e.target) && !searchBtn) {
            closeTmdbSearch();
        }
    });

    function renderQualityPills(container, qualityStr) {
        container.innerHTML = '';
        if (!qualityStr || !qualityStr.trim()) {
            const dash = document.createElement('span');
            dash.className = 'text-sm text-slate-400';
            dash.textContent = '–';
            container.appendChild(dash);
            return;
        }
        qualityStr.split(' • ').forEach((part, idx) => {
            const pill = document.createElement('span');
            pill.className = idx === 0
                ? 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/20'
                : 'px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700';
            pill.textContent = part;
            container.appendChild(pill);
        });
    }

    function renderCastPills(container, castCont, castStr) {
        container.innerHTML = '';
        const actors = (castStr || '').split(',').map(s => s.trim()).filter(Boolean);
        castCont.classList.toggle('hidden', actors.length === 0);
        actors.forEach(actor => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-action', 'search-actor');
            btn.setAttribute('data-actor', actor);
            btn.title = t('search_by_actor').replace('{name}', actor);
            btn.className = 'px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800/90 hover:bg-blue-600 dark:hover:bg-blue-600 text-slate-700 dark:text-slate-200 hover:text-white border border-slate-200/90 dark:border-slate-700/80 hover:border-blue-600 transition-colors cursor-pointer';
            btn.textContent = actor;
            container.appendChild(btn);
        });
    }

    function searchByActor(actor) {
        if (!actor) return;
        toggleModal('detailModal', false);
        const input = document.getElementById('globalSearch');
        if (input) {
            input.value = actor;
            updateClearButton();
        }
        fetchAndRenderMedia(1);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function openDetailModal(el) {
        currentDetailElement = el;

        const cover = el.getAttribute('data-cover');
        const title = el.getAttribute('data-title');
        const year = el.getAttribute('data-year');
        const format = el.getAttribute('data-format');
        const storage = el.getAttribute('data-storage');
        const type = el.getAttribute('data-type');
        const quality = el.getAttribute('data-quality');
        const season = el.getAttribute('data-season');
        const note = el.getAttribute('data-note');
        const cast = el.getAttribute('data-cast') || '';
        const rating = parseFloat(el.getAttribute('data-rating') || 0);
        const desc = el.querySelector('.detail-data-desc')?.textContent || '';

        const detailCover = document.getElementById('detailCover');
        detailCover.src = cover || PLACEHOLDER_COVER;
        detailCover.alt = title || '';

        document.getElementById('detailTitle').textContent = title || '';
        document.getElementById('detailYear').textContent = year || '–';
        document.getElementById('detailFormat').textContent = format || '–';

        const storageEl = document.getElementById('detailStorage');
        const storageSep = document.getElementById('detailStorageSep');
        const hasStorage = Boolean(storage && storage.trim());
        storageEl.textContent = storage || '';
        storageEl.classList.toggle('hidden', !hasStorage);
        storageSep.classList.toggle('hidden', !hasStorage);

        document.getElementById('detailType').textContent = i18n[type] || type;
        document.getElementById('detailDesc').textContent = desc || '–';
        renderCastPills(
            document.getElementById('detailCast'),
            document.getElementById('detailCastContainer'),
            cast
        );
        renderQualityPills(document.getElementById('detailQuality'), quality);

        const badge = document.getElementById('detailRatingBadge');
        if (rating > 0) {
            badge.innerHTML = `<span class="text-amber-400" aria-hidden="true">★</span><span>${rating.toFixed(1)}</span>`;
            badge.className = 'absolute top-3.5 left-3.5 px-2.5 py-1 rounded-full border text-white font-bold text-xs shadow-lg inline-flex items-center gap-1 tabular-nums ' +
                (rating >= 7 ? 'bg-emerald-950/85 border-emerald-500/60' : rating >= 5 ? 'bg-amber-950/85 border-amber-500/60' : 'bg-slate-900/85 border-slate-500/60');
        } else {
            badge.classList.add('hidden');
            badge.classList.remove('inline-flex');
        }

        const seasonBadge = document.getElementById('detailSeasonBadge');
        if (season) {
            seasonBadge.textContent = t('season_prefix') + season;
            seasonBadge.classList.remove('hidden');
        } else {
            seasonBadge.classList.add('hidden');
        }

        const noteEl = document.getElementById('detailNote');
        const noteCont = document.getElementById('detailNoteContainer');
        const hasNote = Boolean(note && note.trim());
        if (hasNote) noteEl.textContent = note;
        noteCont.classList.toggle('hidden', !hasNote);

        const mediaId = parseInt(el.getAttribute('data-id')) || 0;
        const trailerBtn = document.getElementById('detailTrailerBtn');
        trailerBtn.classList.add('hidden');
        currentTrailerKey = null;
        if (mediaId) {
            fetch(`/api/trailer/${mediaId}`)
                .then(r => r.json())
                .then(data => {
                    if (data.youtube_key && currentDetailElement === el) {
                        currentTrailerKey = data.youtube_key;
                        trailerBtn.classList.remove('hidden');
                    }
                })
                .catch(() => {});
        }

        toggleModal('detailModal', true);
    }

    function openTrailerModal() {
        if (!currentTrailerKey) return;
        document.getElementById('trailerFrame').src = `https://www.youtube.com/embed/${currentTrailerKey}?autoplay=1&rel=0`;
        toggleModal('trailerModal', true);
    }

    function resetAddForm() {
        const form = document.getElementById('addForm');
        if (!form) return;
        form.reset();
        ['finalTitle', 'finalCover', 'finalDesc', 'finalYear', 'finalQuality', 'finalTmdbId'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const ratingEl = document.getElementById('finalRating');
        if (ratingEl) ratingEl.value = '0';
        form.querySelectorAll('.add-tag').forEach(btn => setTagState(btn, false));
        document.getElementById('previewImage').src = PLACEHOLDER_COVER;
        document.getElementById('previewTitle').textContent = '';
        document.getElementById('previewYear').textContent = '';
        document.getElementById('searchResults').classList.add('hidden');
        toggleSeasonField();
    }

    function openAddModal() {
        resetAddForm();
        toggleModal('addModal', true);
    }

    function handleTypeChange() {
        const query = document.getElementById('searchTitle')?.value.trim();
        if (query && query.length >= 2) fetchMetadata();
        toggleSeasonField();
    }

    function toggleSeasonField() {
        const isSeries = document.getElementById('finalType')?.value === 'series';
        document.getElementById('seasonWrapper')?.classList.toggle('hidden', !isSeries);
    }

    function setTagState(btn, active) {
        btn.classList.toggle('tag-active', active);
        btn.classList.toggle('tag-inactive', !active);
        btn.setAttribute('aria-pressed', String(active));
    }

    function toggleTag(btn) { setTagState(btn, !btn.classList.contains('tag-active')); }

    function buildQualityString(form, resSelectId) {
        const resolution = document.getElementById(resSelectId).value;
        const tags = Array.from(form.querySelectorAll('.tag-active')).map(b => b.getAttribute('data-val'));
        return tags.length ? [resolution, ...tags].join(' • ') : resolution;
    }

    function prepareSubmission() {
        const searchInput = document.getElementById('searchTitle');
        const titleInput = document.getElementById('finalTitle');
        const typedTitle = searchInput ? searchInput.value.trim() : '';
        if (typedTitle && typedTitle !== titleInput.value.trim()) {
            titleInput.value = typedTitle;
            document.getElementById('finalTmdbId').value = '';
        }
        document.getElementById('finalQuality').value =
            buildQualityString(document.getElementById('addForm'), 'resSelect');
    }

    document.getElementById('addForm')?.addEventListener('submit', async function (e) {
        e.preventDefault();
        prepareSubmission();

        const submitBtn = document.getElementById('addSubmitBtn');
        if (submitBtn) submitBtn.disabled = true;

        try {
            const response = await fetch(this.action, {
                method: 'POST',
                headers: csrfHeaders({ 'X-Requested-With': 'fetch' }),
                body: new FormData(this)
            });
            const data = await response.json().catch(() => ({}));
            if (response.ok && data.status === 'success') {
                toggleModal('addModal', false);
                resetAddForm();
                showToast(t('msg_entry_added'), 'success');
                fetchAndRenderMedia(1);
            } else {
                showToast(data.message || t('js_error_saving'), 'error');
            }
        } catch (err) {
            console.error(err);
            showToast(t('js_error_generic'), 'error');
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });

    function openEditModal(el) {
        const id = el.getAttribute('data-id');
        const type = el.getAttribute('data-type');
        const qualityStr = el.getAttribute('data-quality');
        const cover = el.getAttribute('data-cover');

        document.getElementById('editForm').action = '/edit/' + id;
        document.getElementById('editTitleInput').value = el.getAttribute('data-title') || '';
        document.getElementById('editMediaType').value = type || 'movie';
        document.getElementById('editStorage').value = el.getAttribute('data-storage') || '';
        document.getElementById('editNote').value = el.getAttribute('data-note') || '';
        document.getElementById('editFormat').value = el.getAttribute('data-format') || 'HDD';
        document.getElementById('editDescription').value = el.querySelector('.detail-data-desc')?.textContent || '';
        document.getElementById('editCoverUrl').value = cover || '';
        document.getElementById('editPreviewImage').src = cover || PLACEHOLDER_COVER;
        document.getElementById('editYearInput').value = el.getAttribute('data-year') || '';
        document.getElementById('editTmdbId').value = '';

        const sDiv = document.getElementById('editSeasonContainer');
        if (type === 'series') {
            sDiv.classList.remove('hidden');
            document.getElementById('editSeason').value = el.getAttribute('data-season') || '';
        } else {
            sDiv.classList.add('hidden');
        }

        const parts = qualityStr ? qualityStr.split(' • ') : [];
        const activeTags = new Set(parts.slice(1));
        document.getElementById('editResSelect').value = parts[0] || '2160p';
        document.getElementById('editForm')
            .querySelectorAll('.edit-tag')
            .forEach(btn => setTagState(btn, activeTags.has(btn.getAttribute('data-val'))));

        toggleModal('editModal', true);
    }

    document.getElementById('editForm')?.addEventListener('submit', async function (e) {
        e.preventDefault();
        document.getElementById('editFinalQuality').value = buildQualityString(this, 'editResSelect');

        try {
            const response = await fetch(this.action, {
                method: 'POST',
                headers: csrfHeaders(),
                body: new FormData(this)
            });
            if (response.ok) {
                toggleModal('editModal', false);
                showToast(t('msg_entry_updated'), 'success');
                fetchAndRenderMedia(currentPage);
            } else {
                showToast(t('js_error_saving'), 'error');
            }
        } catch (error) {
            console.error(error);
            showToast(t('js_error_generic'), 'error');
        }
    });

    async function runSingleFix(id, btn, reopenDetail = false) {
        const icon = btn?.querySelector('svg');
        icon?.classList.add('animate-spin');
        try {
            const res = await fetch('/fix_metadata/' + id, { method: 'POST', headers: csrfHeaders() });
            const data = await res.json();
            if (data.status === 'success') {
                showToast(t('msg_metadata_updated'), 'success');
                await fetchAndRenderMedia(currentPage);
                if (reopenDetail) {
                    const updated = document.querySelector(`.media-item[data-id="${id}"]`);
                    if (updated) openDetailModal(updated);
                }
            } else {
                showToast(t('js_no_data'), 'error');
            }
        } catch (e) {
            console.error(e);
            showToast(t('js_generic_error'), 'error');
        } finally {
            icon?.classList.remove('animate-spin');
        }
    }

    function showBulkProgress(done, total) {
        let card = document.getElementById('bulkFixProgress');
        if (!card) {
            card = document.createElement('div');
            card.id = 'bulkFixProgress';
            card.setAttribute('role', 'status');
            card.setAttribute('aria-live', 'polite');
            card.className = 'fixed top-20 left-1/2 -translate-x-1/2 z-[85] w-[min(92vw,360px)] rounded-2xl px-4 py-3.5 shadow-2xl border border-blue-500/40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md';
            card.innerHTML = `
                <div class="flex items-center justify-between gap-3 mb-2.5">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <span class="w-4 h-4 shrink-0 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" aria-hidden="true"></span>
                        <span class="text-xs font-semibold text-slate-900 dark:text-white truncate">${escapeHtml(t('metadata_check'))}</span>
                    </div>
                    <span id="bulkFixProgressText" class="text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums shrink-0"></span>
                </div>
                <progress id="bulkFixProgressBar" value="0" max="100" class="bulk-progress-bar"></progress>
            `;
            document.body.appendChild(card);
        }
        const numericTotal = Number(total);
        const numericDone = Number(done);
        const pct = numericTotal > 0 ? Math.min(100, Math.round((numericDone / numericTotal) * 100)) : 0;
        const textEl = document.getElementById('bulkFixProgressText');
        const barEl = document.getElementById('bulkFixProgressBar');
        if (textEl) {
            textEl.textContent = numericTotal > 0
                ? `${numericDone} / ${numericTotal} (${pct}%)`
                : t('js_bulk_fix_progress').replace('{done}', done).replace('{total}', total);
        }
        if (barEl) {
            barEl.max = numericTotal > 0 ? numericTotal : 100;
            barEl.value = numericTotal > 0 ? numericDone : 5;
        }
    }

    async function runBulkFix() {
        setMenuOpen('toggleSettingsMenu', false);
        const confirmed = await showConfirm({
            title: t('metadata_check'),
            message: t('js_bulk_fix_confirm'),
            confirmText: t('confirm'),
        });
        if (!confirmed) return;

        const icon = document.getElementById('bulkFixMenuIcon');
        icon?.classList.add('animate-spin');

        let offset = 0, fixed = 0;
        try {
            showBulkProgress(0, '…');
            while (true) {
                const res = await fetch('/fix_metadata_bulk', {
                    method: 'POST',
                    headers: csrfHeaders({ 'Content-Type': 'application/json' }),
                    body: JSON.stringify({ offset })
                });
                const data = await res.json();
                if (data.status !== 'success') throw new Error('bulk fix failed');

                fixed += data.count;
                offset = data.processed;
                showBulkProgress(data.processed, data.total);
                if (data.done) break;
            }
            showToast(t('js_bulk_fix_done').replace('{count}', fixed), 'success');
            fetchAndRenderMedia(currentPage);
        } catch (e) {
            console.error(e);
            showToast(t('js_update_error'), 'error');
        } finally {
            document.getElementById('bulkFixProgress')?.remove();
            icon?.classList.remove('animate-spin');
        }
    }

    function validateAccountForm() {
        const password = document.getElementById('newPass').value;
        const confirmation = document.getElementById('confirmPass').value;
        if ((password || confirmation) && password !== confirmation) {
            showToast(t('passwords_do_not_match'), 'error');
            return false;
        }
        return true;
    }

    function toggleFilterSection() {
        const open = document.getElementById('filterSection').classList.toggle('open');
        const button = document.getElementById('filterBtn');
        button.setAttribute('aria-expanded', String(open));
        button.classList.toggle('border-blue-500', open);
        button.classList.toggle('text-blue-600', open);
        button.classList.toggle('dark:text-blue-400', open);
    }

    // Shared TMDB search renderer for both Add and Edit modals.
    function renderTmdbResults(container, results, onSelect) {
        if (!results || results.length === 0) {
            container.innerHTML = `<div class="p-3 text-center text-xs text-slate-500">${escapeHtml(t('js_no_results'))}</div>`;
            return;
        }
        container.innerHTML = '';
        results.forEach(r => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'w-full text-left flex items-center gap-3 p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition';
            btn.addEventListener('click', () => onSelect(r));

            const poster = sanitizePosterUrl(r.poster_path);
            const img = document.createElement('img');
            img.className = 'w-9 h-13 object-cover rounded-md bg-slate-800 shrink-0';
            img.src = poster || PLACEHOLDER_COVER;
            img.alt = '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';

            const info = document.createElement('div');
            info.className = 'min-w-0 flex-1';

            const title = document.createElement('div');
            title.className = 'font-semibold text-sm truncate text-slate-900 dark:text-slate-100';
            title.textContent = String(r.title || '');

            const meta = document.createElement('div');
            meta.className = 'text-xs text-slate-500 dark:text-slate-400 tabular-nums';
            const rating = typeof r.vote_average === 'number' && r.vote_average > 0 ? ` · ★ ${r.vote_average.toFixed(1)}` : '';
            meta.textContent = (r.year || t('js_unknown')) + rating;

            info.append(title, meta);
            if (r.original_title && r.original_title !== r.title) {
                const orig = document.createElement('div');
                orig.className = 'text-[11px] text-slate-400 truncate';
                orig.textContent = String(r.original_title);
                info.appendChild(orig);
            }

            btn.append(img, info);
            container.appendChild(btn);
        });
    }

    async function queryTmdb(query, type) {
        const res = await fetch('/api/search_tmdb', {
            method: 'POST',
            headers: csrfHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ query, type })
        });
        return res.json();
    }

    function debounceLiveSearch() {
        const query = document.getElementById('searchTitle').value.trim();
        const results = document.getElementById('searchResults');
        if (query.length < 2) {
            results.classList.add('hidden');
            return;
        }
        clearTimeout(liveSearchTimeout);
        liveSearchTimeout = setTimeout(fetchMetadata, 380);
    }

    async function fetchMetadata() {
        const query = document.getElementById('searchTitle').value.trim();
        const type = document.getElementById('finalType').value;
        const container = document.getElementById('searchResults');
        if (!query) return;

        container.innerHTML = '<div class="p-4 text-center"><div class="animate-spin inline-block w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full"></div></div>';
        container.classList.remove('hidden');

        try {
            const data = await queryTmdb(query, type);
            if (data.status === 'success') {
                renderTmdbResults(container, data.results, selectMedia);
            } else {
                container.innerHTML = `<div class="p-3 text-center text-xs text-red-500">${escapeHtml(t('js_search_error'))}</div>`;
            }
        } catch (_) {
            container.innerHTML = `<div class="p-3 text-center text-xs text-red-500">${escapeHtml(t('js_connection_error'))}</div>`;
        }
    }

    function selectMedia(i) {
        const safePoster = sanitizePosterUrl(i.poster_path);
        const title = String(i.title || '').trim();
        document.getElementById('finalTitle').value = title;
        document.getElementById('searchTitle').value = title;
        document.getElementById('finalCover').value = safePoster;
        document.getElementById('finalDesc').value = i.overview || '';
        document.getElementById('finalYear').value = i.year || '';
        document.getElementById('finalRating').value = i.vote_average || 0;
        document.getElementById('finalTmdbId').value = i.id || '';
        document.getElementById('previewImage').src = safePoster || PLACEHOLDER_COVER;
        document.getElementById('previewTitle').textContent = title;
        document.getElementById('previewYear').textContent = i.year || '';
        document.getElementById('searchResults').classList.add('hidden');
    }

    async function openTmdbSearch() {
        const query = document.getElementById('editTitleInput').value.trim();
        const type = document.getElementById('editMediaType').value || 'movie';
        const dropdown = document.getElementById('tmdbSearchDropdown');
        const container = document.getElementById('tmdbSearchResults');

        if (!query) {
            showToast(t('js_enter_title_first'), 'info');
            document.getElementById('editTitleInput').focus();
            return;
        }

        dropdown.classList.remove(...MENU_HIDDEN);
        dropdown.classList.add(...MENU_SHOWN);
        container.innerHTML = `<div class="p-4 text-center text-xs text-slate-500">${escapeHtml(t('js_searching'))}</div>`;

        try {
            const data = await queryTmdb(query, type);
            if (data.status === 'success') {
                renderTmdbResults(container, data.results, selectTmdbResult);
            } else {
                container.innerHTML = `<div class="p-3 text-center text-xs text-red-500">${escapeHtml(t('js_search_error'))}</div>`;
            }
        } catch (_) {
            container.innerHTML = `<div class="p-3 text-center text-xs text-red-500">${escapeHtml(t('js_connection_error'))}</div>`;
        }
    }

    function closeTmdbSearch() {
        const d = document.getElementById('tmdbSearchDropdown');
        if (!d) return;
        d.classList.add(...MENU_HIDDEN);
        d.classList.remove(...MENU_SHOWN);
    }

    function selectTmdbResult(result) {
        document.getElementById('editTitleInput').value = result.title || '';
        document.getElementById('editYearInput').value = result.year || '';
        document.getElementById('editDescription').value = result.overview || '';
        document.getElementById('editTmdbId').value = result.id || '';
        const poster = sanitizePosterUrl(result.poster_path);
        if (poster) {
            document.getElementById('editCoverUrl').value = poster;
            document.getElementById('editPreviewImage').src = poster;
        }
        closeTmdbSearch();
    }

    // Render only the active view so switching pages/filters builds half the DOM nodes.
    function renderActiveView() {
        const gridEl = document.getElementById('gridView');
        const listBody = document.getElementById('listView').querySelector('tbody');
        if (activeView === 'grid') {
            gridEl.innerHTML = renderGridView(lastItems);
            listBody.innerHTML = '';
        } else {
            listBody.innerHTML = renderListView(lastItems);
            gridEl.innerHTML = '';
        }
        renderedView = activeView;
    }

    function switchView(v) {
        const effective = window.innerWidth < 640 ? 'grid' : v;
        activeView = effective;

        const g = document.getElementById('gridView');
        const l = document.getElementById('listView');
        const bg = document.getElementById('viewGrid');
        const bl = document.getElementById('viewList');
        const selectAllContainer = document.getElementById('selectAllContainer');
        const sortContainer = document.getElementById('sortContainer');

        const isGrid = effective === 'grid';
        g.classList.toggle('hidden', !isGrid);
        l.classList.toggle('hidden', isGrid);
        bg.classList.toggle('view-btn-active', isGrid);
        bl.classList.toggle('view-btn-active', !isGrid);
        bg.setAttribute('aria-pressed', String(isGrid));
        bl.setAttribute('aria-pressed', String(!isGrid));
        selectAllContainer.classList.toggle('hidden', !isGrid);
        selectAllContainer.classList.toggle('sm:flex', isGrid);
        sortContainer.classList.toggle('hidden', !isGrid);

        if (window.innerWidth >= 640) localStorage.setItem('viewMode', effective);
        if (renderedView !== null && renderedView !== activeView) renderActiveView();
    }

    window.addEventListener('load', () => {
        setTimeout(() => document.body.classList.remove('preload'), 50);
        document.documentElement.classList.remove('view-list', 'view-grid');
        switchView(localStorage.getItem('viewMode') || 'grid');
    });

    window.addEventListener('resize', () => {
        clearTimeout(viewResizeTimer);
        viewResizeTimer = setTimeout(() => switchView(localStorage.getItem('viewMode') || 'grid'), 150);
    });

    function updateClearButton() {
        const hasVal = document.getElementById('globalSearch').value.length > 0;
        const clearBtn = document.getElementById('clearSearchBtn');
        clearBtn.classList.toggle('opacity-100', hasVal);
        clearBtn.classList.toggle('pointer-events-auto', hasVal);
        clearBtn.classList.toggle('opacity-0', !hasVal);
        clearBtn.classList.toggle('pointer-events-none', !hasVal);
    }

    function handleSearchInput() {
        updateClearButton();
        applyFilters();
    }

    function clearSearch() {
        document.getElementById('globalSearch').value = '';
        updateClearButton();
        fetchAndRenderMedia(1);
    }

    function applyFilters() {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => fetchAndRenderMedia(1), 250);
    }

    function quickFilterType(type) {
        const select = document.getElementById('filterType');
        select.value = select.value === type ? 'all' : type;
        fetchAndRenderMedia(1);
    }

    function sortTable(column) {
        if (currentSort.column === column) {
            if (currentSort.direction === null) currentSort.direction = 'asc';
            else if (currentSort.direction === 'asc') currentSort.direction = 'desc';
            else { currentSort.direction = null; currentSort.column = null; }
        } else {
            currentSort.column = column;
            currentSort.direction = (column === 'rating' || column === 'year') ? 'desc' : 'asc';
        }
        updateSortIcons();
        fetchAndRenderMedia(1);
    }

    function updateSortIcons() {
        document.querySelectorAll('.sortable-header').forEach(header => {
            header.classList.remove('sort-active');
            header.setAttribute('aria-sort', 'none');
            header.querySelector('.sort-icon')?.classList.remove('rotate-180');
        });

        if (currentSort.column && currentSort.direction) {
            const activeHeader = document.querySelector(`.sortable-header[data-sort="${currentSort.column}"]`);
            if (activeHeader) {
                activeHeader.classList.add('sort-active');
                activeHeader.setAttribute('aria-sort', currentSort.direction === 'desc' ? 'descending' : 'ascending');
                if (currentSort.direction === 'desc') {
                    activeHeader.querySelector('.sort-icon')?.classList.add('rotate-180');
                }
            }
        }

        const sortLabel = document.getElementById('sortBtnLabel');
        let matchedLabel = t('sort');
        document.querySelectorAll('.sort-option').forEach(btn => {
            const col = btn.getAttribute('data-sort-col') || '';
            const dir = btn.getAttribute('data-sort-dir') || '';
            const active = (col === (currentSort.column || '') && dir === (currentSort.direction || ''));
            btn.classList.toggle('sort-item-active', active);
            btn.querySelector('.sort-check')?.remove();
            if (active) {
                matchedLabel = btn.getAttribute('data-sort-label') || t('sort');
                const check = document.createElement('span');
                check.className = 'sort-check text-blue-600 dark:text-blue-400 font-bold';
                check.setAttribute('aria-hidden', 'true');
                check.textContent = '✓';
                btn.appendChild(check);
            }
        });
        if (sortLabel) sortLabel.textContent = matchedLabel;
    }

    function resetFilters() {
        document.getElementById('globalSearch').value = '';
        document.getElementById('filterType').value = 'all';
        document.getElementById('filterQuality').value = 'all';
        document.getElementById('filterYear').value = '';
        document.getElementById('filterFormat').value = 'all';
        document.getElementById('filterStorage').value = 'all';
        document.getElementById('filterHdr').value = 'all';
        document.getElementById('filterAudio').value = 'all';
        document.getElementById('filterDuplicates').checked = false;
        updateClearButton();

        currentSort.column = null;
        currentSort.direction = null;
        updateSortIcons();
        fetchAndRenderMedia(1);
    }

    function updateActiveFilterUI() {
        const chips = [];
        const addSelectChip = (id, labelKey, paramKey) => {
            const el = document.getElementById(id);
            if (!el || !el.value || el.value === 'all') return;
            const opt = el.options[el.selectedIndex];
            const text = opt ? opt.text.replace(/\s*\(\d+\)$/, '') : el.value;
            chips.push({ key: paramKey, label: `${t(labelKey)}: ${text}` });
        };

        addSelectChip('filterType', 'type', 'type');
        addSelectChip('filterFormat', 'medium', 'format');
        addSelectChip('filterStorage', 'storage', 'storage');
        addSelectChip('filterQuality', 'quality', 'quality');
        addSelectChip('filterHdr', 'filter_hdr', 'hdr');
        addSelectChip('filterAudio', 'filter_audio', 'audio');

        const yearVal = document.getElementById('filterYear').value.trim();
        if (yearVal) chips.push({ key: 'year', label: `${t('year')}: ${yearVal}` });
        if (document.getElementById('filterDuplicates').checked) {
            chips.push({ key: 'duplicates', label: t('only_duplicates') });
        }

        const activeType = document.getElementById('filterType').value;
        document.querySelectorAll('.quick-stat-btn').forEach(btn => {
            const on = btn.getAttribute('data-type') === activeType;
            btn.classList.toggle('bg-blue-600/15', on);
            btn.classList.toggle('text-blue-600', on);
            btn.classList.toggle('dark:text-blue-400', on);
        });

        const badge = document.getElementById('activeFilterCount');
        if (badge) {
            badge.textContent = String(chips.length);
            badge.classList.toggle('hidden', chips.length === 0);
        }

        const bar = document.getElementById('activeFiltersBar');
        if (!bar) return;
        if (chips.length === 0) {
            bar.classList.add('hidden');
            bar.innerHTML = '';
            return;
        }

        bar.classList.remove('hidden');
        bar.innerHTML = '';
        chips.forEach(chip => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-action', 'remove-filter');
            btn.setAttribute('data-filter-key', chip.key);
            btn.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/25 text-xs font-medium transition';
            btn.innerHTML = `<span>${escapeHtml(chip.label)}</span><svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5 opacity-75" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>`;
            bar.appendChild(btn);
        });

        const clearAll = document.createElement('button');
        clearAll.type = 'button';
        clearAll.setAttribute('data-action', 'resetFilters');
        clearAll.className = 'text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white underline underline-offset-2 ml-1 transition';
        clearAll.textContent = t('clear_all_filters');
        bar.appendChild(clearAll);
    }

    function removeSingleFilter(key) {
        if (key === 'duplicates') document.getElementById('filterDuplicates').checked = false;
        else if (key === 'year') document.getElementById('filterYear').value = '';
        else if (FILTER_CONTROLS[key]) document.getElementById(FILTER_CONTROLS[key]).value = 'all';
        fetchAndRenderMedia(1);
    }

    function renderGridView(items) {
        if (!items || items.length === 0) return '';

        return items.map(media => {
            const qualityDisplay = media.quality ? (media.quality.includes(' • ') ? media.quality.split(' • ')[0] : media.quality) : '';
            const qualityBadge = qualityDisplay
                ? `<div class="absolute top-2.5 left-2.5 bg-slate-950/85 px-2 py-0.5 text-[11px] font-semibold rounded-md text-white border border-white/15 max-w-[75%] truncate">${escapeHtml(qualityDisplay)}</div>`
                : '';

            const ratingVal = parseFloat(media.rating) || 0;
            const ratingBadge = ratingVal > 0
                ? `<span class="inline-flex items-center gap-0.5 bg-slate-950/85 px-2 py-0.5 text-[11px] font-semibold rounded-md text-white border border-white/15 tabular-nums"><span class="text-amber-400" aria-hidden="true">★</span>${ratingVal.toFixed(1)}</span>`
                : '';
            const seasonBadge = media.season
                ? `<span class="bg-amber-500/95 px-2 py-0.5 text-[11px] font-bold rounded-md text-slate-950 shadow-xs">S${escapeHtml(media.season)}</span>`
                : '';

            const isSelected = selectedIds.has(media.id);
            const safeId = parseInt(media.id) || 0;
            const storageBadge = media.storage_location
                ? `<span class="text-[11px] text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md font-medium truncate max-w-[65%]">${escapeHtml(media.storage_location)}</span>`
                : '';

            return `
            <article class="media-item group relative"
                data-title="${escapeAttr(media.title)}"
                data-type="${escapeAttr(media.type)}"
                data-quality="${escapeAttr(media.quality)}"
                data-year="${escapeAttr(media.year)}"
                data-storage="${escapeAttr(media.storage_location)}"
                data-note="${escapeAttr(media.note)}"
                data-season="${escapeAttr(media.season)}"
                data-id="${safeId}"
                data-format="${escapeAttr(media.format)}"
                data-rating="${ratingVal}"
                data-cover="${escapeAttr(media.cover_url)}"
                data-cast="${escapeAttr(media.cast || '')}">

                <div class="hidden detail-data-desc">${escapeHtml(media.description)}</div>

                <div class="card-frame relative card-bg rounded-2xl overflow-hidden border shadow-sm">
                    <button type="button" data-action="open-detail" aria-label="${escapeAttr(t('details_for') + ' ' + (media.title || ''))}" class="absolute inset-0 z-10 rounded-2xl focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"></button>

                    <div class="grid-checkbox-container ${isSelected ? 'selected' : ''}">
                        <input type="checkbox" class="bulk-checkbox" data-id="${safeId}" aria-label="${escapeAttr(media.title || '')}" ${isSelected ? 'checked' : ''}>
                    </div>

                    <div class="aspect-[2/3] overflow-hidden relative bg-slate-900">
                        <img src="${escapeAttr(media.cover_url || PLACEHOLDER_COVER)}" loading="lazy" decoding="async" alt="" class="cover-img w-full h-full object-cover">
                        <div class="absolute inset-0 poster-scrim pointer-events-none"></div>

                        ${qualityBadge}

                        <div class="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 z-10 pointer-events-none">
                            ${ratingBadge}
                            ${seasonBadge}
                        </div>

                        <div class="card-actions absolute bottom-2.5 right-2.5 flex flex-col gap-1.5 z-20">
                            <button type="button" data-action="edit" class="bg-slate-950/90 hover:bg-blue-600 text-white w-8 h-8 rounded-full flex items-center justify-center shadow-md border border-white/15 transition-colors" title="${escapeAttr(t('edit'))}" aria-label="${escapeAttr(t('edit'))}">
                                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                            </button>
                            <button type="button" data-action="delete" class="bg-slate-950/90 hover:bg-red-600 text-red-400 hover:text-white w-8 h-8 rounded-full flex items-center justify-center shadow-md border border-white/15 transition-colors" title="${escapeAttr(t('delete'))}" aria-label="${escapeAttr(t('delete'))}">
                                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                            </button>
                        </div>
                    </div>

                    <div class="p-3">
                        <h3 class="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate title-display">${escapeHtml(media.title)}</h3>
                        <div class="flex justify-between items-center gap-2 mt-1.5 min-h-[20px]">
                            <span class="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">${escapeHtml(media.year || '–')}</span>
                            ${storageBadge}
                        </div>
                    </div>
                </div>
            </article>`;
        }).join('');
    }

    function renderListView(items) {
        if (!items || items.length === 0) return '';

        return items.map(media => {
            const seasonDisplay = media.season
                ? `<span class="inline-block ml-2 px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[11px] font-semibold align-middle">S${escapeHtml(media.season)}</span>`
                : '';
            const yearDisplay = media.year && String(media.year).trim() !== '' ? escapeHtml(media.year) : '–';
            const ratingVal = parseFloat(media.rating) || 0;
            const ratingDisplay = ratingVal > 0
                ? `<span class="inline-flex items-center gap-1 text-xs font-semibold tabular-nums whitespace-nowrap"><span class="text-amber-500" aria-hidden="true">★</span>${ratingVal.toFixed(1)}</span>`
                : '<span class="text-slate-400">–</span>';

            const qualityPills = media.quality && media.quality.trim()
                ? `<div class="flex flex-wrap items-center gap-1">${media.quality.split(' • ').map((part, idx) =>
                    idx === 0
                        ? `<span class="px-1.5 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/20">${escapeHtml(part)}</span>`
                        : `<span class="px-1.5 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/70">${escapeHtml(part)}</span>`
                ).join('')}</div>`
                : '<span class="text-slate-400">–</span>';

            const storagePill = media.storage_location
                ? `<span class="inline-block px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 font-semibold text-xs whitespace-nowrap">${escapeHtml(media.storage_location)}</span>`
                : '<span class="text-slate-400">–</span>';

            const isSelected = selectedIds.has(media.id);
            const safeId = parseInt(media.id) || 0;

            return `
            <tr class="media-item table-row transition-colors cursor-pointer"
                data-title="${escapeAttr(media.title)}"
                data-type="${escapeAttr(media.type)}"
                data-quality="${escapeAttr(media.quality)}"
                data-year="${escapeAttr(media.year)}"
                data-storage="${escapeAttr(media.storage_location)}"
                data-note="${escapeAttr(media.note)}"
                data-season="${escapeAttr(media.season)}"
                data-id="${safeId}"
                data-format="${escapeAttr(media.format)}"
                data-rating="${ratingVal}"
                data-cover="${escapeAttr(media.cover_url)}"
                data-cast="${escapeAttr(media.cast || '')}">

                <td class="hidden detail-data-desc">${escapeHtml(media.description)}</td>
                <td class="py-2.5 pl-4 pr-2 w-px">
                    <input type="checkbox" class="bulk-checkbox" data-id="${safeId}" aria-label="${escapeAttr(media.title || '')}" ${isSelected ? 'checked' : ''}>
                </td>
                <td class="py-2.5 px-2 w-px">
                    <img src="${escapeAttr(media.cover_url || PLACEHOLDER_COVER)}" loading="lazy" decoding="async" alt="" class="cover-thumb w-9 h-[52px] object-cover rounded-md bg-slate-800 shadow-xs shrink-0">
                </td>
                <td class="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100 title-display">
                    <button type="button" data-action="open-detail" class="text-left hover:text-blue-600 dark:hover:text-blue-400 transition leading-snug">
                        ${escapeHtml(media.title)}${seasonDisplay}
                    </button>
                </td>
                <td class="py-2.5 px-3 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">${yearDisplay}</td>
                <td class="py-2.5 px-3 whitespace-nowrap">${ratingDisplay}</td>
                <td class="py-2.5 px-3 whitespace-nowrap">
                    <span class="bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap">${escapeHtml(media.format)}</span>
                </td>
                <td class="py-2.5 px-3 whitespace-nowrap">
                    <span class="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md text-xs font-medium whitespace-nowrap">${escapeHtml(i18n[media.type] || media.type)}</span>
                </td>
                <td class="py-2.5 px-3">${qualityPills}</td>
                <td class="py-2.5 px-3 whitespace-nowrap">${storagePill}</td>
                <td class="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400 max-w-[140px] truncate" title="${escapeAttr(media.note || '')}">${escapeHtml(media.note || '')}</td>
                <td class="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                    <div class="inline-flex items-center justify-end gap-1.5">
                        <button type="button" data-action="fix" class="bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500 hover:text-white p-1.5 rounded-lg transition-colors border border-amber-500/20" title="Auto-Fix" aria-label="Auto-Fix">
                            <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                        </button>
                        <button type="button" data-action="edit" class="bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white p-1.5 rounded-lg transition-colors border border-blue-500/20" title="${escapeAttr(t('edit'))}" aria-label="${escapeAttr(t('edit'))}">
                            <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                        </button>
                        <button type="button" data-action="delete" class="bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-600 hover:text-white p-1.5 rounded-lg transition-colors border border-red-500/20" title="${escapeAttr(t('delete'))}" aria-label="${escapeAttr(t('delete'))}">
                            <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        </button>
                    </div>
                </td>
            </tr>`;
        }).join('');
    }

    function updateStorageFilter(locations) {
        const select = document.getElementById('filterStorage');
        const current = select.value;
        const labels = locations.map(l => `${l.name} (${l.count})`);
        const known = Array.from(select.options).slice(1).map(o => o.text);
        if (known.length === labels.length && known.every((v, i) => v === labels[i])) return;

        select.length = 1;
        locations.forEach((l, i) => select.add(new Option(labels[i], l.name)));
        document.getElementById('storageOptions').replaceChildren(...locations.map(l => {
            const option = document.createElement('option');
            option.value = l.name;
            return option;
        }));
        if (current === 'all' || locations.some(l => l.name === current)) {
            select.value = current;
        } else {
            select.value = 'all';
            fetchAndRenderMedia(1);
        }
    }

    function currentFilterState() {
        const state = new URLSearchParams();
        for (const [key, id] of Object.entries(FILTER_CONTROLS)) {
            const value = document.getElementById(id).value;
            if (value && value !== 'all') state.set(key, value);
        }
        if (document.getElementById('filterDuplicates').checked) state.set('duplicates', '1');
        if (currentSort.column && currentSort.direction) {
            state.set('sort_by', currentSort.column);
            state.set('sort_dir', currentSort.direction);
        }
        return state;
    }

    function saveFilterState(state) {
        const query = state.toString();
        history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
        try { sessionStorage.setItem(FILTER_STATE_KEY, query); } catch (_) {}
    }

    function restoreFilterState() {
        let query = window.location.search.slice(1);
        if (!query) {
            try { query = sessionStorage.getItem(FILTER_STATE_KEY) || ''; } catch (_) { query = ''; }
        }
        const params = new URLSearchParams(query);

        for (const [key, id] of Object.entries(FILTER_CONTROLS)) {
            const value = params.get(key);
            if (value === null) continue;
            const control = document.getElementById(id);
            if (control.tagName === 'SELECT' && !Array.from(control.options).some(o => o.value === value)) {
                if (key !== 'storage') continue;
                control.add(new Option(value, value));
            }
            control.value = value;
        }
        if (params.get('duplicates') === '1') {
            document.getElementById('filterDuplicates').checked = true;
        }
        if (params.get('sort_by')) {
            currentSort.column = params.get('sort_by');
            currentSort.direction = params.get('sort_dir') === 'desc' ? 'desc' : 'asc';
        }
        const perPage = parseInt(params.get('per_page'));
        if ([10, 25, 50, 100, 250].includes(perPage)) currentPerPage = perPage;

        updateClearButton();
        updateSortIcons();
        return Math.max(1, parseInt(params.get('page')) || 1);
    }

    function setLibraryLoading(loading) {
        document.getElementById(activeView === 'grid' ? 'gridView' : 'listView')?.classList.toggle('library-loading', loading);
    }

    async function fetchAndRenderMedia(page = 1) {
        currentPage = page;

        const state = currentFilterState();
        const url = new URL(window.location.origin + routes.librarySearch);
        url.search = state.toString();
        url.searchParams.set('page', page);
        url.searchParams.set('per_page', currentPerPage);

        if (page > 1) state.set('page', page);
        if (currentPerPage !== DEFAULT_PER_PAGE) state.set('per_page', currentPerPage);
        saveFilterState(state);

        if (mediaFetchController) mediaFetchController.abort();
        mediaFetchController = new AbortController();
        setLibraryLoading(true);

        try {
            const response = await fetch(url, { signal: mediaFetchController.signal });
            const data = await response.json();

            const selectAllGrid = document.getElementById('selectAllCheckbox');
            if (selectAllGrid) selectAllGrid.checked = false;
            const selectAllList = document.querySelector('#listView thead input[type="checkbox"]');
            if (selectAllList) selectAllList.checked = false;

            lastItems = data.items || [];
            renderActiveView();
            updatePaginationControls(data);
            updateStorageFilter(data.storage_locations || []);
            updateActiveFilterUI();

            if (data.stats) {
                document.querySelectorAll('[data-stat="movies"]').forEach(el => { el.textContent = data.stats.movies; });
                document.querySelectorAll('[data-stat="series"]').forEach(el => { el.textContent = data.stats.series; });
            }

            document.getElementById('emptyState').classList.toggle('hidden', data.total_items > 0);
        } catch (error) {
            if (error.name !== 'AbortError') console.error('Error fetching media:', error);
        } finally {
            setLibraryLoading(false);
        }
    }

    function updatePaginationControls(data) {
        const controls = document.getElementById('paginationControls');
        controls.innerHTML = '';
        if (data.total_items === 0) return;

        const perPageOptions = [10, 25, 50, 100, 250];
        let perPageSelect = `<div class="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
            <span>${escapeHtml(t('entries_per_page'))}</span>
            <select data-role="per-page" aria-label="${escapeAttr(t('entries_per_page'))}" class="input-field border rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer tabular-nums">`;
        perPageOptions.forEach(opt => {
            perPageSelect += `<option value="${opt}" ${parseInt(currentPerPage) === opt ? 'selected' : ''}>${opt}</option>`;
        });
        perPageSelect += '</select></div>';

        let links = '<div class="flex items-center gap-2">';
        links += data.has_prev
            ? `<button type="button" data-page="${data.prev_page}" class="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition shadow-xs" title="${escapeAttr(t('prev'))}" aria-label="${escapeAttr(t('prev'))}"><svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" /></svg></button>`
            : '<span class="p-2 rounded-xl bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-600 cursor-not-allowed"><svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" /></svg></span>';

        let pageJump = `<div class="flex items-center gap-2 text-xs font-medium mx-1 tabular-nums">
            <span class="text-slate-500 dark:text-slate-400 hidden sm:inline">${escapeHtml(t('page_word'))}</span>
            <select data-role="page-jump" aria-label="${escapeAttr(t('page_word'))}" class="input-field border rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer tabular-nums min-w-[3.5rem]">`;
        for (let i = 1; i <= data.total_pages; i++) {
            pageJump += `<option value="${i}" ${parseInt(data.page) === i ? 'selected' : ''}>${i}</option>`;
        }
        pageJump += `</select><span class="text-slate-500 dark:text-slate-400">${escapeHtml(t('of_word'))} ${data.total_pages}</span></div>`;
        links += pageJump;

        links += data.has_next
            ? `<button type="button" data-page="${data.next_page}" class="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition shadow-xs" title="${escapeAttr(t('next'))}" aria-label="${escapeAttr(t('next'))}"><svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg></button>`
            : '<span class="p-2 rounded-xl bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-600 cursor-not-allowed"><svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg></span>';
        links += '</div>';

        const info = `<div class="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">${escapeHtml(t('total_word'))} <span class="font-semibold text-slate-900 dark:text-white">${data.total_items}</span></div>`;
        controls.innerHTML = `<div class="glass px-5 py-3.5 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 w-full">${perPageSelect}${links}${info}</div>`;
    }

    async function handleFileSelect(input) {
        if (!input.files || !input.files[0]) return;
        setMenuOpen('toggleSettingsMenu', false);
        const isDb = input.files[0].name.endsWith('.db');
        const confirmed = await showConfirm({
            title: t('restore'),
            message: t(isDb ? 'restore_confirm_db' : 'restore_confirm_json'),
            confirmText: t('restore'),
            danger: isDb,
        });
        if (confirmed) document.getElementById('restoreForm').submit();
        else input.value = '';
    }

    function openBulkEditModal() {
        const count = selectedIds.size;
        if (count === 0) return;

        document.getElementById('bulkEditCount').textContent = count;
        document.getElementById('bulkEditIds').value = Array.from(selectedIds).join(',');

        const selectedItems = [];
        selectedIds.forEach(id => {
            const item = document.querySelector(`.media-item[data-id="${id}"]`);
            if (item) {
                selectedItems.push({
                    storage: item.getAttribute('data-storage') || '',
                    note: item.getAttribute('data-note') || '',
                    format: item.getAttribute('data-format') || 'HDD'
                });
            }
        });

        const formatSelect = document.getElementById('bulkFormat');
        const mixedOption = document.getElementById('bulkFormatMixed');
        if (selectedItems.length > 0) {
            const first = selectedItems[0];
            const allSameStorage = selectedItems.every(i => i.storage === first.storage);
            const allSameNote = selectedItems.every(i => i.note === first.note);
            const allSameFormat = selectedItems.every(i => i.format === first.format);

            document.getElementById('bulkStorage').value = allSameStorage ? first.storage : '';
            document.getElementById('bulkStorage').placeholder = allSameStorage ? (first.storage || t('storage_placeholder')) : t('multiple_values');
            document.getElementById('bulkNote').value = allSameNote ? first.note : '';
            document.getElementById('bulkNote').placeholder = allSameNote ? (first.note || '…') : t('multiple_values');

            if (allSameFormat) {
                if (mixedOption) { mixedOption.hidden = true; mixedOption.disabled = true; }
                formatSelect.value = first.format;
            } else {
                if (mixedOption) {
                    mixedOption.textContent = `— ${t('multiple_values')} —`;
                    mixedOption.hidden = false;
                    mixedOption.disabled = false;
                }
                formatSelect.value = '';
            }

            bulkEditOriginalValues = {
                storage: document.getElementById('bulkStorage').value,
                note: document.getElementById('bulkNote').value,
                format: formatSelect.value
            };
        } else {
            if (mixedOption) { mixedOption.hidden = true; mixedOption.disabled = true; }
            document.getElementById('bulkEditForm').reset();
            bulkEditOriginalValues = {};
        }

        toggleModal('bulkEditModal', true);
    }

    document.getElementById('bulkEditForm')?.addEventListener('submit', async function (e) {
        e.preventDefault();
        const formData = new FormData(this);
        const ids = formData.get('ids').split(',').map(id => parseInt(id));
        const updates = {};

        const currentStorage = formData.get('storage_location');
        const currentNote = formData.get('note');
        const currentFormat = formData.get('format');

        if (currentStorage !== bulkEditOriginalValues.storage) updates.storage_location = currentStorage;
        if (currentNote !== bulkEditOriginalValues.note) updates.note = currentNote;
        if (currentFormat && currentFormat !== bulkEditOriginalValues.format) updates.format = currentFormat;

        if (Object.keys(updates).length === 0) {
            showToast(t('bulk_edit_no_changes'), 'info');
            return;
        }

        try {
            const response = await fetch('/bulk_edit', {
                method: 'POST',
                headers: csrfHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ ids, updates })
            });
            const result = await response.json();
            if (result.status === 'success') {
                toggleModal('bulkEditModal', false);
                clearSelection();
                if (selectModeActive) toggleSelectMode(false);
                showToast(t('msg_bulk_updated').replace('{count}', result.count || ids.length), 'success');
                fetchAndRenderMedia(currentPage);
            } else {
                showToast(t('error_occurred'), 'error');
            }
        } catch (err) {
            console.error(err);
            showToast(t('error_occurred'), 'error');
        }
    });

    function onLibraryClick(e) {
        const item = e.target.closest('.media-item');
        if (!item || e.target.closest('.bulk-checkbox, .grid-checkbox-container')) return;
        const id = parseInt(item.getAttribute('data-id')) || 0;

        const actionBtn = e.target.closest('[data-action]');
        if (actionBtn) {
            const action = actionBtn.getAttribute('data-action');
            if (action === 'fix') { runSingleFix(id, actionBtn); return; }
            if (action === 'edit') { openEditModal(item); return; }
            if (action === 'delete') { deleteMedia(id); return; }
        }

        if (selectModeActive) setSelected(id, !selectedIds.has(id));
        else openDetailModal(item);
    }

    function onLibraryChange(e) {
        const cb = e.target.closest('.bulk-checkbox');
        if (!cb) return;
        if (cb.hasAttribute('data-select-all')) toggleAllVisible(cb);
        else if (cb.hasAttribute('data-id')) setSelected(parseInt(cb.getAttribute('data-id')), cb.checked);
    }

    const ACTION_MAPS = {
        click: {
            toggleLangMenu: () => setMenuOpen('toggleLangMenu', !isMenuOpen('toggleLangMenu')),
            toggleSettingsMenu: () => setMenuOpen('toggleSettingsMenu', !isMenuOpen('toggleSettingsMenu')),
            toggleSortMenu: () => setMenuOpen('toggleSortMenu', !isMenuOpen('toggleSortMenu')),
            openAddModal, toggleFilterSection, resetFilters, clearSearch,
            toggleSelectMode, clearSelection,
            runBulkFix, deleteSelected, openBulkEditModal,
            openTmdbSearch, closeTmdbSearch, openTrailerModal,
            testAccountApiKey, toggleAccountApiVisibility,
            generateImportToken: () => postImportTokenAction('generate'),
            clearImportToken: () => postImportTokenAction('clear'),
            toggleImportTokenVisibility,
            'confirm-ok': () => resolveConfirm(true),
            'confirm-cancel': () => resolveConfirm(false),
            'detail-edit': () => {
                if (!currentDetailElement) return;
                const target = currentDetailElement;
                toggleModal('detailModal', false);
                openEditModal(target);
            },
            'detail-fix': (el) => {
                const id = parseInt(currentDetailElement?.getAttribute('data-id')) || 0;
                if (id) runSingleFix(id, el, true);
            },
            'detail-delete': () => {
                const id = parseInt(currentDetailElement?.getAttribute('data-id')) || 0;
                if (id) deleteMedia(id, true);
            },
        },
        change: {
            'apply-filters': applyFilters,
            'type-change': handleTypeChange,
            'file-select': handleFileSelect,
        },
        input: {
            'apply-filters': applyFilters,
            'search-input': handleSearchInput,
            'live-search': debounceLiveSearch,
            'preview-cover': el => { document.getElementById('editPreviewImage').src = el.value.trim() || PLACEHOLDER_COVER; },
        },
    };

    function dispatchAction(type, e) {
        const el = e.target.closest('[data-action]');
        if (!el) return;
        const action = el.getAttribute('data-action');

        if (type === 'click') {
            switch (action) {
                case 'toggle-modal':
                    if (el.closest('#settingsMenu')) setMenuOpen('toggleSettingsMenu', false);
                    toggleModal(el.getAttribute('data-modal'));
                    return;
                case 'toggle-tag':    toggleTag(el); return;
                case 'set-theme':     setTheme(el.getAttribute('data-theme')); return;
                case 'switch-view':   switchView(el.getAttribute('data-view')); return;
                case 'quick-type':    quickFilterType(el.getAttribute('data-type')); return;
                case 'remove-filter': removeSingleFilter(el.getAttribute('data-filter-key')); return;
                case 'search-actor':  searchByActor(el.getAttribute('data-actor')); return;
                case 'apply-sort':
                    applySortFromMenu(el.getAttribute('data-sort-col'), el.getAttribute('data-sort-dir'));
                    return;
            }
        }
        ACTION_MAPS[type][action]?.(el, e);
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.addEventListener('click', e => dispatchAction('click', e));
        document.addEventListener('change', e => dispatchAction('change', e));
        document.addEventListener('input', e => dispatchAction('input', e));
        document.getElementById('accountForm')?.addEventListener('submit', e => {
            if (!validateAccountForm()) e.preventDefault();
        });

        ['gridView', 'listView'].forEach(id => {
            const root = document.getElementById(id);
            if (!root) return;
            root.addEventListener('click', onLibraryClick);
            root.addEventListener('change', onLibraryChange);
        });

        document.getElementById('selectAllCheckbox')?.addEventListener('change', onLibraryChange);

        const pagination = document.getElementById('paginationControls');
        pagination?.addEventListener('click', e => {
            const link = e.target.closest('[data-page]');
            if (!link) return;
            e.preventDefault();
            fetchAndRenderMedia(parseInt(link.getAttribute('data-page')) || 1);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        pagination?.addEventListener('change', e => {
            const select = e.target.closest('[data-role]');
            if (!select) return;
            if (select.getAttribute('data-role') === 'per-page') {
                currentPerPage = parseInt(select.value);
                fetchAndRenderMedia(1);
            } else if (select.getAttribute('data-role') === 'page-jump') {
                fetchAndRenderMedia(parseInt(select.value) || 1);
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        });

        document.querySelectorAll('.sortable-header[data-sort]').forEach(header => {
            header.addEventListener('click', e => sortTable(e.currentTarget.getAttribute('data-sort')));
            header.addEventListener('keydown', e => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                sortTable(e.currentTarget.getAttribute('data-sort'));
            });
        });

        // Capture phase because image error events do not bubble.
        document.addEventListener('error', e => {
            const img = e.target;
            if (!img || img.tagName !== 'IMG') return;
            if ((img.classList.contains('cover-img') || img.classList.contains('cover-thumb')) && img.src !== PLACEHOLDER_COVER) {
                img.src = PLACEHOLDER_COVER;
            }
        }, true);

        fetchAndRenderMedia(restoreFilterState());
    });
})();
