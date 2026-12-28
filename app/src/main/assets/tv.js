/* ==========================================================================
   GOOGLE TV D-PAD SPATIAL NAVIGATION ENGINE (Low-Latency O(1) Fast Paths)
   Runs only when body.is-tv is active.
   ========================================================================== */
(function () {
  const FOCUS_SELECTOR = [
    'button:not([disabled]):not([hidden])',
    'a[href]:not([hidden])',
    'input:not([disabled]):not([type="hidden"]):not([hidden])',
    'select:not([disabled]):not([hidden])',
    '.nf-poster:not([hidden])',
    '.cw-card:not([hidden])',
    '.radar-card:not([hidden])',
    '.hist-card:not([hidden])',
    '.ep-card:not([hidden])',
    '.person-chip:not([hidden])',
    '.nf-rate-cell:not([hidden])',
    '.nf-sheet-option:not([hidden])',
    '.live-card:not([hidden])'
  ].join(',');

  const SKIP_NESTED_CLASSES = ['cw-more-btn', 'cw-play-badge', 'hist-play-badge', 'live-fav-btn'];
  const HORIZONTAL_STRIP_SELECTOR = '.nf-rail, .home-refine-bar, #myListFiltersRow, .live-cats-row, .detail-stream-bar, .detail-cta-stack, .nf-hero-actions, .nf-tabs, .nf-action-bar, .hist-controls';
  const VERTICAL_LIST_SELECTOR = '.nf-sheet-list, #tvSelectList, #episodesList, #watchHistoryList';

  let currentEl = null;
  let lastContentEl = null;
  let lastFocusParents = [];
  let lastKeyTs = 0;
  const focusStack = [];

  function isTvActive() {
    return document.body && document.body.classList.contains('is-tv');
  }

  function isSkippedNested(el) {
    if (!el || !el.classList) return false;
    for (let i = 0; i < SKIP_NESTED_CLASSES.length; i++) {
      if (el.classList.contains(SKIP_NESTED_CLASSES[i])) return true;
    }
    return false;
  }

  function isFastVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    // Fast path: offsetParent is null for display:none or hidden ancestors (except fixed elements like sidebar).
    if (el.offsetParent === null) {
      if (!el.closest('.tv-sidebar') && el.tagName !== 'DIALOG') {
        const style = window.getComputedStyle(el);
        if (style.position !== 'fixed' || style.display === 'none' || style.visibility === 'hidden') return false;
      } else {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
      }
    }
    return el.offsetWidth > 4 && el.offsetHeight > 4;
  }

  function getActiveContainer() {
    const liveLoader = document.getElementById('liveLoadingOverlay');
    if (liveLoader && !liveLoader.hidden && isFastVisible(liveLoader)) return liveLoader;
    const dlgs = document.querySelectorAll('dialog[open]');
    for (let i = dlgs.length - 1; i >= 0; i--) {
      if (isFastVisible(dlgs[i])) return dlgs[i];
    }
    const sheet = document.getElementById('sheetBackdrop');
    if (sheet && !sheet.hidden && isFastVisible(sheet)) return sheet;
    return document.body;
  }

  function getActiveContentScope(container) {
    if (container !== document.body) return container;
    const views = document.querySelectorAll('main .view:not([hidden])');
    if (views.length === 1) return views[0];
    return document.body;
  }

  function getRailHeadingText(rail) {
    if (!rail) return '';
    const sec = rail.closest ? rail.closest('.nf-section') : null;
    const h = sec ? sec.querySelector('.nf-section-head h2, h2') : null;
    if (h && h.textContent) return String(h.textContent).trim();
    return rail.previousElementSibling ? String(rail.previousElementSibling.textContent || '').trim() : '';
  }

  function isDeprioritizedControl(el) {
    if (!el) return false;
    const id = el.id || '';
    if (id === 'sheetCloseBtn' || id === 'inputDialogCloseBtn' || id === 'clearWatchHistoryBtn') return true;
    if (el.tagName === 'BUTTON' && el.getAttribute('value') === 'cancel') return true;
    return false;
  }

  function getCandidates(scopeOverride) {
    const container = scopeOverride || getActiveContainer();
    const queryRoot = getActiveContentScope(container);
    const raw = queryRoot.querySelectorAll(FOCUS_SELECTOR);
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const el = raw[i];
      if (isSkippedNested(el)) continue;
      if (!isFastVisible(el)) continue;
      out.push(el);
    }
    if (container === document.body && queryRoot !== document.body) {
      const sb = document.getElementById('tvSidebar');
      if (sb) {
        const navs = sb.querySelectorAll('.tv-nav-btn');
        for (let i = 0; i < navs.length; i++) {
          if (isFastVisible(navs[i])) out.push(navs[i]);
        }
      }
    }
    return out;
  }

  function updateFocusParentClasses(el) {
    for (let i = 0; i < lastFocusParents.length; i++) {
      lastFocusParents[i].classList.remove('tv-has-focus');
    }
    lastFocusParents = [];
    if (!el || !el.closest) return;
    const p1 = el.closest('.tv-sidebar');
    if (p1) { p1.classList.add('tv-has-focus'); lastFocusParents.push(p1); }
    const p2 = el.closest('.search-box');
    if (p2) { p2.classList.add('tv-has-focus'); lastFocusParents.push(p2); }
    const p3 = el.closest('.nf-switch-row');
    if (p3) { p3.classList.add('tv-has-focus'); lastFocusParents.push(p3); }
    const p4 = el.closest('.nf-hero');
    if (p4) { p4.classList.add('tv-has-focus'); lastFocusParents.push(p4); }
  }

  function scrollFocusedIntoView(el, rapid) {
    try {
      const rail = el.closest ? el.closest('.nf-rail, .home-refine-bar, #myListFiltersRow, .live-cats-row') : null;
      if (rail && rail.scrollWidth > rail.clientWidth) {
        const railRect = rail.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const elLeft = (elRect.left - railRect.left) + rail.scrollLeft;
        const elRight = elLeft + elRect.width;
        const pad = 28;
        const curLeft = rail.scrollLeft;
        const viewW = rail.clientWidth;
        if (elLeft - pad < curLeft) {
          rail.scrollLeft = Math.max(0, elLeft - pad);
        } else if (elRight + pad > curLeft + viewW) {
          rail.scrollLeft = Math.max(0, elRight + pad - viewW);
        }
        // Only scroll page vertically if the focused card is near/outside the top or bottom edge
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight || 540;
        if (r.top < 84 || r.bottom > vh - 56) {
          const targetY = Math.max(0, window.scrollY + r.top - (vh - r.height) * 0.44);
          window.scrollTo({ top: targetY, behavior: rapid ? 'auto' : 'smooth' });
        }
        return;
      }
      el.scrollIntoView({
        behavior: rapid ? 'auto' : 'smooth',
        block: 'center',
        inline: 'nearest'
      });
    } catch (_) {
      try { el.scrollIntoView(false); } catch (__) {}
    }
  }

  function setFocus(el, shouldScroll) {
    if (!el || !isFastVisible(el)) return false;
    const now = performance.now();
    const rapid = (now - lastKeyTs) < 230;
    lastKeyTs = now;

    if (currentEl && currentEl !== el) {
      currentEl.classList.remove('tv-focus');
    }
    currentEl = el;
    currentEl.classList.add('tv-focus');
    updateFocusParentClasses(el);

    const inSidebar = Boolean(el.closest && el.closest('.tv-sidebar'));
    if (!inSidebar) {
      lastContentEl = el;
    }
    try {
      if (el.tagName !== 'INPUT' && el.tagName !== 'SELECT') {
        if (!el.hasAttribute('tabindex') && el.tagName !== 'BUTTON' && el.tagName !== 'A') {
          el.setAttribute('tabindex', '-1');
        }
        el.focus({ preventScroll: true });
      }
    } catch (_) {}
    if (shouldScroll !== false) {
      scrollFocusedIntoView(el, rapid);
    }
    if (el.__tvItem && window.__onTvFocusItem) {
      try { window.__onTvFocusItem(el.__tvItem); } catch (_) {}
    }
    if (inSidebar && window.__onTvSidebarFocus) {
      try { window.__onTvSidebarFocus(el.id); } catch (_) {}
    }
    return true;
  }

  function focusActiveSidebarBtn() {
    const activeNav = document.querySelector('.tv-sidebar .tv-nav-btn[aria-selected="true"]')
      || document.querySelector('.tv-sidebar .tv-nav-btn');
    if (activeNav && isFastVisible(activeNav)) {
      return setFocus(activeNav, false);
    }
    return false;
  }

  function findVisibleSibling(el, step) {
    let cur = step > 0 ? el.nextElementSibling : el.previousElementSibling;
    while (cur) {
      if (!isSkippedNested(cur) && cur.matches && cur.matches(FOCUS_SELECTOR) && isFastVisible(cur)) {
        return cur;
      }
      cur = step > 0 ? cur.nextElementSibling : cur.previousElementSibling;
    }
    return null;
  }

  function tryFastLinearMove(dir) {
    if (!currentEl) return false;

    // 1. Sidebar Up/Down (O(1) sibling walk)
    const sb = currentEl.closest && currentEl.closest('.tv-sidebar');
    if (sb) {
      if (dir === 'up' || dir === 'down') {
        const next = findVisibleSibling(currentEl, dir === 'down' ? 1 : -1);
        if (next) setFocus(next, false);
        return true;
      }
      if (dir === 'left') return true;
      return false;
    }

    // 2. Horizontal strips / rails Left/Right (O(1) sibling walk)
    const strip = currentEl.closest && currentEl.closest(HORIZONTAL_STRIP_SELECTOR);
    if (strip && currentEl.parentElement === strip && (dir === 'left' || dir === 'right')) {
      const next = findVisibleSibling(currentEl, dir === 'right' ? 1 : -1);
      if (next) {
        setFocus(next, true);
        return true;
      }
      if (dir === 'left' && getActiveContainer() === document.body) {
        return focusActiveSidebarBtn();
      }
      return true;
    }

    // 3. Vertical modal / episode / history lists Up/Down (O(1) sibling walk)
    const vList = currentEl.closest && currentEl.closest(VERTICAL_LIST_SELECTOR);
    if (vList && (dir === 'up' || dir === 'down')) {
      if (currentEl.parentElement === vList) {
        const next = findVisibleSibling(currentEl, dir === 'down' ? 1 : -1);
        if (next) {
          setFocus(next, true);
          return true;
        }
        return false;
      }
      const histWrap = vList.id === 'watchHistoryList' && currentEl.closest && currentEl.closest('.hist-swipe-wrap');
      if (histWrap && histWrap.parentElement === vList) {
        let sib = dir === 'down' ? histWrap.nextElementSibling : histWrap.previousElementSibling;
        while (sib) {
          const target = sib.matches && sib.matches(FOCUS_SELECTOR)
            ? sib
            : (sib.querySelector ? sib.querySelector('.hist-card') : null);
          if (target && isFastVisible(target)) {
            setFocus(target, true);
            return true;
          }
          sib = dir === 'down' ? sib.nextElementSibling : sib.previousElementSibling;
        }
        return false;
      }
    }

    // 4. TV Grids (6-col poster grid / 3-col Live TV grid) — O(1) index arithmetic
    const grid = currentEl.closest && currentEl.closest('.nf-grid-3, .live-channel-grid');
    if (grid && currentEl.parentElement === grid) {
      const children = grid.children;
      const idx = Array.prototype.indexOf.call(children, currentEl);
      if (idx >= 0) {
        const cols = grid.classList.contains('live-channel-grid') ? 3 : 6;
        if (dir === 'right') {
          const next = findVisibleSibling(currentEl, 1);
          if (next) setFocus(next, true);
          return true;
        }
        if (dir === 'left') {
          if (idx % cols === 0 && getActiveContainer() === document.body) {
            return focusActiveSidebarBtn();
          }
          const prev = findVisibleSibling(currentEl, -1);
          if (prev) setFocus(prev, true);
          return true;
        }
        if (dir === 'down') {
          const targetIdx = idx + cols;
          if (targetIdx < children.length && isFastVisible(children[targetIdx])) {
            setFocus(children[targetIdx], true);
            return true;
          }
          return false;
        }
        if (dir === 'up') {
          const targetIdx = idx - cols;
          if (targetIdx >= 0 && isFastVisible(children[targetIdx])) {
            setFocus(children[targetIdx], true);
            return true;
          }
          return false;
        }
      }
    }

    return false;
  }

  function focusFirstIn(containerEl) {
    if (!isTvActive()) return;
    const root = containerEl || getActiveContainer();
    if (root && root.id === 'liveLoadingOverlay') return;
    const queryRoot = getActiveContentScope(root);
    const scopeId = queryRoot && queryRoot.id ? queryRoot.id : (root && root.id ? root.id : '');
    const preferredSelectors = scopeId === 'viewLive'
      ? ['.live-card', '.live-cats-row .nf-pill.is-active', '#liveSearchInput']
      : scopeId === 'viewHistory'
        ? ['.hist-card', '#historyFilterInput']
        : (scopeId === 'sheetBackdrop' || (root && root.tagName === 'DIALOG'))
          ? ['.nf-sheet-option.active', '.nf-rate-cell.active', '.nf-sheet-option', '.nf-rate-cell', '#inputDialogField', '.settings-select']
          : ['#featuredPlayBtn', '#detailPlayBtn', '#searchInput'];
    for (let i = 0; i < preferredSelectors.length; i++) {
      const p = queryRoot.querySelector(preferredSelectors[i]);
      if (p && isFastVisible(p)) {
        setFocus(p, true);
        return;
      }
    }
    const raw = queryRoot.querySelectorAll(FOCUS_SELECTOR);
    let fallback = null;
    for (let i = 0; i < raw.length; i++) {
      const el = raw[i];
      if (isSkippedNested(el)) continue;
      if (root === document.body && el.closest && el.closest('.tv-sidebar')) continue;
      if (!isFastVisible(el)) continue;
      if (!isDeprioritizedControl(el)) {
        setFocus(el, true);
        return;
      }
      if (!fallback) fallback = el;
    }
    if (fallback) setFocus(fallback, true);
  }

  function moveDirection(dir) {
    if (!isTvActive()) return;

    if (!currentEl || !isFastVisible(currentEl)) {
      focusFirstIn(null);
      return;
    }

    // Right from sidebar switches into the highlighted section or returns to last content element
    if (dir === 'right' && currentEl.closest && currentEl.closest('.tv-sidebar')) {
      if (window.__onTvSidebarRight) {
        try {
          if (window.__onTvSidebarRight(currentEl.id)) return;
        } catch (_) {}
      }
      if (lastContentEl && isFastVisible(lastContentEl)) {
        setFocus(lastContentEl, true);
        return;
      }
      focusFirstIn(null);
      return;
    }

    // O(1) fast paths cover ~95% of TV navigation without touching spatial geometry
    if (tryFastLinearMove(dir)) return;

    const container = getActiveContainer();
    const candidates = getCandidates(container);
    if (!candidates.length) return;

    const r0 = currentEl.getBoundingClientRect();
    const cx0 = r0.left + r0.width * 0.5;
    const cy0 = r0.top + r0.height * 0.5;
    const inSidebar = Boolean(currentEl.closest && currentEl.closest('.tv-sidebar'));
    const vw = window.innerWidth || 960;
    const isVert = dir === 'up' || dir === 'down';

    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (el === currentEl) continue;
      const elInSidebar = Boolean(el.closest && el.closest('.tv-sidebar'));
      if (inSidebar && isVert && !elInSidebar) continue;
      if (!inSidebar && elInSidebar) continue;

      const r = el.getBoundingClientRect();
      if (r.width <= 4 || r.height <= 4) continue;
      // Skip horizontally offscreen items in horizontal rails when jumping vertically
      if (isVert && (r.right < -80 || r.left > vw + 80)) continue;

      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const dx = cx - cx0;
      const dy = cy - cy0;

      let primary = 0;
      let cross = 0;
      if (dir === 'right') {
        if (dx <= 6) continue;
        if (Math.abs(dy) > Math.max(r0.height, r.height) * 0.9) continue;
        primary = dx;
        cross = Math.abs(dy);
      } else if (dir === 'left') {
        if (dx >= -6) continue;
        if (Math.abs(dy) > Math.max(r0.height, r.height) * 0.9) continue;
        primary = -dx;
        cross = Math.abs(dy);
      } else if (dir === 'down') {
        if (dy <= 6) continue;
        primary = dy;
        cross = Math.abs(dx);
      } else if (dir === 'up') {
        if (dy >= -6) continue;
        primary = -dy;
        cross = Math.abs(dx);
      }

      const score = primary + cross * 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (best) {
      setFocus(best, true);
    } else if (dir === 'left' && !inSidebar && container === document.body) {
      focusActiveSidebarBtn();
    }
  }

  function activateFocused() {
    if (!isTvActive()) return;
    if (!currentEl || !isFastVisible(currentEl)) {
      focusFirstIn(null);
      return;
    }
    if (currentEl.tagName === 'SELECT') {
      if (window.__openTvSelectPicker) {
        window.__openTvSelectPicker(currentEl);
        return;
      }
      currentEl.focus();
      currentEl.click();
      return;
    }
    if (currentEl.tagName === 'INPUT') {
      currentEl.focus();
      currentEl.click();
      if (isTextInputEl(currentEl) && window.AndroidBridge && window.AndroidBridge.showSoftKeyboard) {
        try { window.AndroidBridge.showSoftKeyboard(); } catch (_) {}
      }
      return;
    }
    currentEl.click();
  }

  function longPressFocused() {
    if (!isTvActive()) return;
    if (!currentEl || !isFastVisible(currentEl)) return;
    if (typeof currentEl.__tvLongPressFn === 'function') {
      try {
        currentEl.__tvLongPressFn();
        return;
      } catch (_) {}
    }
    if (currentEl.__tvItem && window.__onTvLongPressItem) {
      try {
        window.__onTvLongPressItem(currentEl.__tvItem);
        return;
      } catch (_) {}
    }
    activateFocused();
  }

  function isTextInputEl(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    return !/^(checkbox|radio|button|submit|reset|range)$/i.test(String(el.type || 'text'));
  }

  window.__tvKey = function (dir) {
    if (!isTvActive()) return;
    const ae = document.activeElement;
    if (isTextInputEl(ae)) {
      if (dir === 'down' || dir === 'up' || dir === 'left' || dir === 'right') {
        ae.blur();
      } else if (dir === 'enter') {
        if (ae.form && ae.form.dispatchEvent) {
          ae.form.dispatchEvent(new Event('submit', { cancelable: true }));
        }
        ae.blur();
        return;
      } else {
        return;
      }
    }
    if (dir === 'longpress') longPressFocused();
    else if (dir === 'enter') activateFocused();
    else moveDirection(dir);
  };

  window.TvNav = {
    focusElement: (el, shouldScroll) => isTvActive() && setFocus(el, shouldScroll !== false),
    clearLastContent: () => { lastContentEl = null; },
    focusFirst: (container) => {
      if (!isTvActive()) return;
      requestAnimationFrame(() => focusFirstIn(container));
    },
    rememberFocus: () => {
      if (!isTvActive() || !currentEl) return;
      const tvKey = (currentEl.dataset && currentEl.dataset.tvKey) || '';
      const rail = currentEl.closest ? currentEl.closest('.nf-rail') : null;
      const railHeading = getRailHeadingText(rail);
      focusStack.push({ el: currentEl, tvKey, railHeading });
      if (focusStack.length > 8) focusStack.shift();
    },
    restoreFocus: (fallbackContainer) => {
      if (!isTvActive()) return;
      requestAnimationFrame(() => {
        while (focusStack.length > 0) {
          const entry = focusStack.pop();
          const prev = entry && entry.el ? entry.el : entry;
          if (prev && isFastVisible(prev)) {
            setFocus(prev, true);
            return;
          }
          const key = entry && entry.tvKey;
          if (key) {
            const cands = getCandidates();
            const exact = cands.find(c => c.dataset && c.dataset.tvKey === key);
            if (exact) {
              setFocus(exact, true);
              return;
            }
          }
          const railHeading = entry && entry.railHeading;
          if (railHeading) {
            const cands = getCandidates();
            const inSameRail = cands.find(c => {
              const r = c.closest && c.closest('.nf-rail');
              return r && getRailHeadingText(r) === railHeading;
            });
            if (inSameRail) {
              setFocus(inSameRail, true);
              return;
            }
          }
        }
        focusFirstIn(fallbackContainer || null);
      });
    },
    isInSidebar: () => Boolean(currentEl && currentEl.closest && currentEl.closest('.tv-sidebar')),
    focusSidebar: () => isTvActive() && focusActiveSidebarBtn(),
    refresh: () => {
      if (!isTvActive()) return;
      if (!currentEl || !isFastVisible(currentEl)) {
        focusFirstIn(null);
      }
    }
  };

  document.addEventListener('keydown', (e) => {
    if (!isTvActive()) return;
    if (isTextInputEl(document.activeElement)) {
      if (e.key === 'Escape') {
        document.activeElement.blur();
        e.preventDefault();
      }
      return;
    }
    const map = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      Enter: 'enter'
    };
    if (map[e.key]) {
      e.preventDefault();
      window.__tvKey(map[e.key]);
    }
  });
})();
