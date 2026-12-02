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
    '.poster-card:not([hidden])',
    '.rail-card:not([hidden])',
    '.continue-card:not([hidden])',
    '.ep-card:not([hidden])',
    '.history-card:not([hidden])',
    '.nf-sheet-option:not([hidden])'
  ].join(',');

  let currentEl = null;
  let lastContentEl = null;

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
    const dlg = document.querySelector('dialog[open]');
    if (dlg && isVisible(dlg)) return dlg;
    const sheet = document.getElementById('sheetBackdrop');
    if (sheet && !sheet.hidden && isVisible(sheet)) return sheet;
    return document.body;
  }

  function getCandidates() {
    const container = getActiveContainer();
    const raw = Array.from(container.querySelectorAll(FOCUS_SELECTOR));
    return raw.filter(el => {
      if (!isVisible(el)) return false;
      // Skip elements inside hidden views or hidden parents
      const hiddenParent = el.closest('[hidden], .view[hidden]');
      if (hiddenParent && container.contains(hiddenParent)) return false;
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
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      } catch (_) {
        el.scrollIntoView(false);
      }
    }
    return true;
  }

  function focusFirstIn(containerEl) {
    if (!isTvActive()) return;
    const root = containerEl || getActiveContainer();
    const list = Array.from(root.querySelectorAll(FOCUS_SELECTOR)).filter(el => {
      if (!isVisible(el)) return false;
      if (root === document.body && el.closest('.tv-sidebar')) return false;
      const hiddenParent = el.closest('[hidden]');
      return !(hiddenParent && root.contains(hiddenParent));
    });
    if (list.length > 0) {
      setFocus(list[0], true);
    }
  }

  function moveDirection(dir) {
    if (!isTvActive()) return;
    const candidates = getCandidates();
    if (!candidates.length) return;

    if (!currentEl || !isVisible(currentEl) || !candidates.includes(currentEl)) {
      const nonSidebar = candidates.find(c => !c.closest('.tv-sidebar'));
      setFocus(nonSidebar || candidates[0], true);
      return;
    }

    // Special convenience: Right from sidebar jumps back to last content element
    if (dir === 'right' && currentEl.closest('.tv-sidebar')) {
      if (lastContentEl && isVisible(lastContentEl) && candidates.includes(lastContentEl)) {
        setFocus(lastContentEl, true);
        return;
      }
    }

    const r0 = currentEl.getBoundingClientRect();
    const cx0 = r0.left + r0.width / 2;
    const cy0 = r0.top + r0.height / 2;

    let best = null;
    let bestScore = Infinity;

    for (const el of candidates) {
      if (el === currentEl) continue;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = cx - cx0;
      const dy = cy - cy0;

      let primary = 0;
      let cross = 0;
      if (dir === 'right') {
        if (dx <= 6) continue;
        primary = dx;
        cross = Math.abs(dy);
      } else if (dir === 'left') {
        if (dx >= -6) continue;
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

      // Strongly prefer aligned elements in the direction of travel
      const score = primary + cross * 2.6;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (best) {
      setFocus(best, true);
    } else if (dir === 'left' && !currentEl.closest('.tv-sidebar')) {
      // Nothing left in content -> move focus into the TV sidebar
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
    if (currentEl.tagName === 'INPUT' || currentEl.tagName === 'SELECT') {
      currentEl.focus();
      currentEl.click();
      return;
    }
    currentEl.click();
  }

  window.__tvKey = function (dir) {
    if (!isTvActive()) return;
    if (dir === 'enter') activateFocused();
    else moveDirection(dir);
  };

  window.TvNav = {
    focusElement: (el) => isTvActive() && setFocus(el, true),
    focusFirst: (container) => {
      if (!isTvActive()) return;
      setTimeout(() => focusFirstIn(container), 60);
    },
    refresh: () => {
      if (!isTvActive()) return;
      if (!currentEl || !isVisible(currentEl)) {
        focusFirstIn(null);
      }
    }
  };

  // Also support browser keyboard arrow testing when ?tv=1 is used
  document.addEventListener('keydown', (e) => {
    if (!isTvActive()) return;
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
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
