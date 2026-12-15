/* ==========================================================================
   GOOGLE TV D-PAD SPATIAL NAVIGATION ENGINE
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

  let currentEl = null;
  let lastContentEl = null;
  const focusStack = [];

  function isTvActive() {
    return document.body && document.body.classList.contains('is-tv');
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 4 && rect.height > 4;
  }

  function getActiveContainer() {
    const liveLoader = document.getElementById('liveLoadingOverlay');
    if (liveLoader && !liveLoader.hidden && isVisible(liveLoader)) return liveLoader;
    const dlgs = Array.from(document.querySelectorAll('dialog[open]')).filter(isVisible);
    if (dlgs.length > 0) return dlgs[dlgs.length - 1];
    const sheet = document.getElementById('sheetBackdrop');
    if (sheet && !sheet.hidden && isVisible(sheet)) return sheet;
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

  function getCandidates() {
    const container = getActiveContainer();
    const raw = Array.from(container.querySelectorAll(FOCUS_SELECTOR));
    return raw.filter(el => {
      if (!isVisible(el)) return false;
      const hiddenParent = el.closest('[hidden], .view[hidden]');
      if (hiddenParent && container.contains(hiddenParent)) return false;
      // Avoid focusing nested buttons inside a card if the card itself is the focus target
      if (el.classList.contains('cw-more-btn') || el.classList.contains('cw-play-badge') || el.classList.contains('hist-play-badge') || el.classList.contains('live-fav-btn')) return false;
      return true;
    });
  }

  function setFocus(el, shouldScroll) {
    if (!el || !isVisible(el)) return false;
    if (currentEl && currentEl !== el) {
      currentEl.classList.remove('tv-focus');
    }
    currentEl = el;
    currentEl.classList.add('tv-focus');
    if (!el.closest('.tv-sidebar')) {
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
      try {
        const inRail = Boolean(el.closest('.nf-rail'));
        el.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: inRail ? 'start' : 'center'
        });
      } catch (_) {
        el.scrollIntoView(false);
      }
    }
    if (el.__tvItem && window.__onTvFocusItem) {
      try { window.__onTvFocusItem(el.__tvItem); } catch (_) {}
    }
    if (el.closest('.tv-sidebar') && window.__onTvSidebarFocus) {
      try { window.__onTvSidebarFocus(el.id); } catch (_) {}
    }
    return true;
  }

  function focusFirstIn(containerEl) {
    if (!isTvActive()) return;
    const root = containerEl || getActiveContainer();
    if (root && root.id === 'liveLoadingOverlay') return;
    // Context-aware priority targets so modals never focus X Close and History never focuses Clear All
    const preferredSelectors = root.id === 'viewLive'
      ? ['.live-card', '.live-cats-row .nf-pill.is-active', '#liveSearchInput']
      : root.id === 'viewHistory'
        ? ['.hist-card', '#historyFilterInput']
        : (root.id === 'sheetBackdrop' || root.tagName === 'DIALOG')
          ? ['.nf-sheet-option.active', '.nf-rate-cell.active', '.nf-sheet-option', '.nf-rate-cell', '#inputDialogField', '.settings-select']
          : ['#featuredPlayBtn', '#detailPlayBtn', '#searchInput'];
    for (const sel of preferredSelectors) {
      const p = root.querySelector(sel);
      if (p && isVisible(p)) {
        const hiddenParent = p.closest('[hidden], .view[hidden]');
        if (!(hiddenParent && root.contains(hiddenParent))) {
          setFocus(p, true);
          return;
        }
      }
    }
    const list = Array.from(root.querySelectorAll(FOCUS_SELECTOR)).filter(el => {
      if (!isVisible(el)) return false;
      if (root === document.body && el.closest('.tv-sidebar')) return false;
      if (el.classList.contains('cw-more-btn') || el.classList.contains('cw-play-badge') || el.classList.contains('hist-play-badge') || el.classList.contains('live-fav-btn')) return false;
      const hiddenParent = el.closest('[hidden], .view[hidden]');
      return !(hiddenParent && root.contains(hiddenParent));
    });
    const primary = list.find(el => !isDeprioritizedControl(el)) || list[0];
    if (primary) {
      setFocus(primary, true);
    }
  }

  function moveDirection(dir) {
    if (!isTvActive()) return;
    const candidates = getCandidates();
    if (!candidates.length) return;

    if (!currentEl || !isVisible(currentEl) || !candidates.includes(currentEl)) {
      focusFirstIn(null);
      return;
    }

    // Right from sidebar switches into the highlighted section (if changed) or returns to last content element
    if (dir === 'right' && currentEl.closest('.tv-sidebar')) {
      if (window.__onTvSidebarRight) {
        try {
          if (window.__onTvSidebarRight(currentEl.id)) return;
        } catch (_) {}
      }
      if (lastContentEl && isVisible(lastContentEl) && candidates.includes(lastContentEl)) {
        setFocus(lastContentEl, true);
        return;
      }
      const nonSidebar = candidates.find(c => !c.closest('.tv-sidebar'));
      if (nonSidebar) {
        setFocus(nonSidebar, true);
        return;
      }
    }

    const r0 = currentEl.getBoundingClientRect();
    const cx0 = r0.left + r0.width / 2;
    const cy0 = r0.top + r0.height / 2;
    const inSidebar = Boolean(currentEl.closest('.tv-sidebar'));

    let best = null;
    let bestScore = Infinity;

    for (const el of candidates) {
      if (el === currentEl) continue;
      // Stay inside sidebar when moving Up/Down in sidebar; never jump into sidebar via generic spatial scoring
      // (pressing Left at the left edge of content uses the active-section fallback below).
      const elInSidebar = Boolean(el.closest('.tv-sidebar'));
      if (inSidebar && (dir === 'up' || dir === 'down') && !elInSidebar) continue;
      if (!inSidebar && elInSidebar) continue;

      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = cx - cx0;
      const dy = cy - cy0;

      let primary = 0;
      let cross = 0;
      if (dir === 'right') {
        if (dx <= 6) continue;
        // Prefer same row when moving horizontally
        if (Math.abs(dy) > Math.max(r0.height, r.height) * 0.9) continue;
        primary = dx;
        cross = Math.abs(dy);
      } else if (dir === 'left') {
        if (dx >= -6) continue;
        if (!elInSidebar && Math.abs(dy) > Math.max(r0.height, r.height) * 0.9) continue;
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
    } else if (dir === 'left' && !inSidebar && getActiveContainer() === document.body) {
      const activeNav = document.querySelector('.tv-sidebar .tv-nav-btn[aria-selected="true"]')
        || document.querySelector('.tv-sidebar .tv-nav-btn');
      if (activeNav && isVisible(activeNav)) setFocus(activeNav, false);
    }
  }

  function activateFocused() {
    if (!isTvActive()) return;
    if (!currentEl || !isVisible(currentEl)) {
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
    if (!currentEl || !isVisible(currentEl)) return;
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
      setTimeout(() => focusFirstIn(container), 80);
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
      setTimeout(() => {
        while (focusStack.length > 0) {
          const entry = focusStack.pop();
          const prev = entry && entry.el ? entry.el : entry;
          if (prev && isVisible(prev)) {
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
      }, 60);
    },
    isInSidebar: () => Boolean(currentEl && currentEl.closest('.tv-sidebar')),
    focusSidebar: () => {
      if (!isTvActive()) return false;
      const activeNav = document.querySelector('.tv-sidebar .tv-nav-btn[aria-selected="true"]')
        || document.querySelector('.tv-sidebar .tv-nav-btn');
      if (activeNav && isVisible(activeNav)) {
        setFocus(activeNav, false);
        return true;
      }
      return false;
    },
    refresh: () => {
      if (!isTvActive()) return;
      if (!currentEl || !isVisible(currentEl)) {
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
