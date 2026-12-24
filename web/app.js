/* jeżyk — logika pracowni 3-panelowej, podgląd profili stylu na żywo, histogram RGB i jeżyk Galeria */

const state = {
  profiles: [],
  selectedProfileId: 'jezyk_clean_bright_natural',
  presetCategory: 'Wszystkie',
  compareCategory: 'Wszystkie',
  compareCols: 2,
  profilesPageCategory: 'Wszystkie',
  cropMode: 'straighten_only',
  aspectRatio: '3:2',
  workMode: 'quick_review',
  stageMode: 'loupe', // loupe | grid | compare5 | burst
  splitEnabled: true,
  splitPct: 50,
  zoom100: false,
  zoomScale: 0, // 0 = Fit, 1.0 = 100%, 1.5 = 150%, 2.0 = 200%, 3.0 = 300%
  pendingZoomAnchor: null,
  eyeFocusIndex: 0,
  pendingEyeFocus: false,

  demoSamplePath: null,
  inputFolders: [],
  folderTimeOffsets: {},
  linkedSessionId: null,
  folderItems: [],    // szybki podgląd plików po skanowaniu folderu
  jobItems: [],       // pełne wyniki po AI Culling
  cameraModels: [],
  cameraTimeOffsets: {},
  scenesMeta: [],
  sceneNames: {},
  activeJobId: null,
  activeJobStatus: null,
  activeFilter: 'all',
  activeIndex: 0,
  multiSelectedIds: new Set(),
  undoStack: [],
  clipboardAdjustments: null,

  outputFolder: null,
  lastAutoOutputFolder: null,
  gdriveUrl: null,
  jezykGaleriaUrl: null,
  gdriveConnected: false,
  jezykGaleriaStatus: {},
  jgGalleries: [],
  jgTab: 'galleries',
  jgFilter: 'all',
  jgSearch: '',
  jgSort: 'newest',
  jgEditingExpirySlug: null,

  ws: null,
  wsPollTimer: null,
  loupeAbort: null,
  loupeReqSeq: 0,
  compareAbort: null,
  previewBlobUrl: null,
  compareBlobUrls: [],
  pendingZoomCenter: false,
  pendingUpdate: null,
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 3600);
}
window.showToast = showToast;

function playCompletionChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.0001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + i * 0.11 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.45);
    });
  } catch (_) {}
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Błąd serwera (${res.status})`);
  return data;
}

function abortComparePreviews() {
  if (state.compareAbort) {
    try { state.compareAbort.abort(); } catch (_) {}
    state.compareAbort = null;
  }
}

function showStageHud(text, variant = 'neutral') {
  const el = $('stage-hud');
  if (!el) return;
  el.textContent = text;
  el.className = `stage-hud hud-${variant} show`;
  clearTimeout(showStageHud._t);
  showStageHud._t = setTimeout(() => el.classList.remove('show'), 420);
}

function updateNavIndicator() {
  const ind = $('nav-indicator');
  const activeBtn = document.querySelector('.module-btn.active');
  if (!ind || !activeBtn) return;
  ind.style.width = `${activeBtn.offsetWidth}px`;
  ind.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
}

window.addEventListener('resize', updateNavIndicator);

/* --- Nawigacja modułów i akordeony --- */

function switchModule(mod) {
  if (mod !== 'studio') abortComparePreviews();
  document.querySelectorAll('.module-btn').forEach((b) => b.classList.toggle('active', b.dataset.module === mod));
  updateNavIndicator();
  $('view-studio').classList.remove('active');
  if ($('view-crm')) $('view-crm').classList.remove('active');
  $('view-profiles').classList.remove('active');
  $('view-integrations').classList.remove('active');
  if ($('view-guide')) $('view-guide').classList.remove('active');

  if (mod === 'studio' || mod === 'grid') {
    $('view-studio').classList.add('active');
    setStageMode(mod === 'grid' ? 'grid' : (state.stageMode === 'grid' ? 'loupe' : state.stageMode));
  } else if (mod === 'crm' && $('view-crm')) {
    $('view-crm').classList.add('active');
    if (window.StudioCRM && typeof window.StudioCRM.refresh === 'function') {
      window.StudioCRM.refresh();
    }
  } else if (mod === 'profiles') {
    $('view-profiles').classList.add('active');
  } else if (mod === 'integrations') {
    $('view-integrations').classList.add('active');
    if (state.jezykGaleriaStatus?.configured) loadJezykGaleriaList();
    populateGaleriaSessionDropdown();
  } else if (mod === 'guide' && $('view-guide')) {
    $('view-guide').classList.add('active');
  }
}

document.querySelectorAll('.module-btn').forEach((b) => {
  b.addEventListener('click', () => switchModule(b.dataset.module));
});

document.querySelectorAll('[data-accordion]').forEach((head) => {
  head.addEventListener('click', () => {
    head.closest('.insp-section').classList.toggle('collapsed');
  });
});

function bindSeg(id, onChange) {
  const wrap = $(id);
  wrap.querySelectorAll('.seg-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      wrap.querySelectorAll('.seg-item').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onChange(btn.dataset.val);
    });
  });
}

bindSeg('crop-mode-seg', (v) => {
  state.cropMode = v;
  syncJobConfigIfReview();
  if (state.stageMode === 'compare5') renderCompare5Styles();
  else renderCurrentLoupe();
});

if ($('aspect-ratio-seg')) {
  bindSeg('aspect-ratio-seg', (v) => {
    state.aspectRatio = v;
    saveSettings();
    syncJobConfigIfReview();
    const cur = getCurrentPhoto();
    if (cur && state.activeJobId && state.jobItems.length > 0 && cur.aspect_ratio_override) {
      mutateCurrentPhoto({ aspect_ratio_override: v });
      return;
    }
    if (state.stageMode === 'compare5') renderCompare5Styles();
    else renderCurrentLoupe();
  });
}

bindSeg('work-mode-seg', (v) => {
  state.workMode = v;
  updatePrimaryActionLabel();
});

/* --- Lista aktywnych zdjęć (jobItems po selekcji LUB folderItems przed selekcją LUB demo) --- */

function getVisibleList() {
  if (state.jobItems.length > 0) {
    if (state.activeFilter === 'selected') return state.jobItems.filter((x) => x.selected);
    if (state.activeFilter === 'rejected') return state.jobItems.filter((x) => !x.selected);
    if (state.activeFilter === 'bw') return state.jobItems.filter((x) => x.selected && (x.is_bw || x.bw_pair));
    if (state.activeFilter === 'favorites') return state.jobItems.filter((x) => x.is_favorite);
    if (state.activeFilter.startsWith('scene:')) {
      const sid = Number(state.activeFilter.split(':')[1]);
      return state.jobItems.filter((x) => x.scene_id === sid);
    }
    return state.jobItems;
  }
  if (state.folderItems.length > 0) return state.folderItems;
  if (state.demoSamplePath) {
    return [{
      photo_id: 'demo',
      filename: 'Przykładowy_Plener_Slubny.jpg',
      filepath: state.demoSamplePath,
      is_demo: true,
      selected: true,
      is_favorite: false,
      is_bw: false,
      user_exposure_override: 0,
      user_temp_override: 0,
      user_tint_override: 0,
      user_highlights_override: 0,
      user_shadows_override: 0,
      user_contrast_override: 0,
    }];
  }
  return [];
}

function getCurrentPhoto() {
  const list = getVisibleList();
  if (!list.length) return null;
  state.activeIndex = Math.max(0, Math.min(state.activeIndex, list.length - 1));
  return list[state.activeIndex];
}

/* --- Histogram RGB (płynnie animowany jak w DaVinci Resolve) --- */

function _renderHistogramFrame(ctx, w, h, rNorm, gNorm, bNorm, lNorm) {
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  for (let q = 1; q <= 3; q++) {
    const gx = Math.round((w * q) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }

  const drawChannel = (bins, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < 64; i++) {
      const x = (i / 63) * w;
      const y = h - Math.min(1, bins[i]) * (h - 6);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  };

  ctx.globalCompositeOperation = 'screen';
  drawChannel(rNorm, 'rgba(215, 82, 74, 0.52)');
  drawChannel(gNorm, 'rgba(95, 185, 112, 0.52)');
  drawChannel(bNorm, 'rgba(84, 138, 224, 0.52)');
  ctx.globalCompositeOperation = 'source-over';
  drawChannel(lNorm, 'rgba(235, 232, 224, 0.22)');
}

function drawHistogramFromImage(imgEl) {
  const canvas = $('histogram-canvas');
  if (!canvas || !imgEl || !imgEl.naturalWidth) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  const off = document.createElement('canvas');
  off.width = 160;
  off.height = 106;
  const octx = off.getContext('2d', { willReadFrequently: true });
  try {
    octx.drawImage(imgEl, 0, 0, off.width, off.height);
    const data = octx.getImageData(0, 0, off.width, off.height).data;

    const rBins = new Uint32Array(64);
    const gBins = new Uint32Array(64);
    const bBins = new Uint32Array(64);
    const lBins = new Uint32Array(64);

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) | 0;
      rBins[r >> 2]++;
      gBins[g >> 2]++;
      bBins[b >> 2]++;
      lBins[l >> 2]++;
    }

    let maxVal = 1;
    for (let i = 1; i < 63; i++) {
      if (rBins[i] > maxVal) maxVal = rBins[i];
      if (gBins[i] > maxVal) maxVal = gBins[i];
      if (bBins[i] > maxVal) maxVal = bBins[i];
    }

    const rT = new Float32Array(64);
    const gT = new Float32Array(64);
    const bT = new Float32Array(64);
    const lT = new Float32Array(64);
    for (let i = 0; i < 64; i++) {
      rT[i] = rBins[i] / maxVal;
      gT[i] = gBins[i] / maxVal;
      bT[i] = bBins[i] / maxVal;
      lT[i] = lBins[i] / maxVal;
    }

    if (drawHistogramFromImage._raf) {
      cancelAnimationFrame(drawHistogramFromImage._raf);
      drawHistogramFromImage._raf = null;
    }

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const prev = drawHistogramFromImage._prev;
    if (!prev || reduceMotion) {
      drawHistogramFromImage._prev = { r: rT, g: gT, b: bT, l: lT };
      _renderHistogramFrame(ctx, w, h, rT, gT, bT, lT);
      return;
    }

    const rS = prev.r, gS = prev.g, bS = prev.b, lS = prev.l;
    const rC = new Float32Array(64);
    const gC = new Float32Array(64);
    const bC = new Float32Array(64);
    const lC = new Float32Array(64);
    const t0 = performance.now();
    const dur = 210;

    const step = (now) => {
      const raw = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - raw, 3);
      for (let i = 0; i < 64; i++) {
        rC[i] = rS[i] + (rT[i] - rS[i]) * e;
        gC[i] = gS[i] + (gT[i] - gS[i]) * e;
        bC[i] = bS[i] + (bT[i] - bS[i]) * e;
        lC[i] = lS[i] + (lT[i] - lS[i]) * e;
      }
      _renderHistogramFrame(ctx, w, h, rC, gC, bC, lC);
      if (raw < 1) {
        drawHistogramFromImage._raf = requestAnimationFrame(step);
      } else {
        drawHistogramFromImage._prev = { r: rT, g: gT, b: bT, l: lT };
        drawHistogramFromImage._raf = null;
      }
    };
    drawHistogramFromImage._raf = requestAnimationFrame(step);
  } catch (_) {
    // Bezpieczny fallback
  }
}

/* --- Split Przed / Po + Płynny Zoom pod kursorem (Fit → 100% → 150% → 200% → 300%) --- */

const LOUPE_ZOOM_LEVELS = [0, 1.0, 1.5, 2.0, 3.0];

function getLoupeZoom100BaseLongest(ar) {
  const wrap = $('stage-canvas-wrap');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const availW = Math.max(320, (wrap ? wrap.clientWidth : 1200) - 36);
  const availH = Math.max(240, (wrap ? wrap.clientHeight : 800) - 36);
  const safeAr = ar && Number.isFinite(ar) && ar > 0.1 ? ar : 1.5;
  const fitW = Math.min(availW, availH * safeAr);
  const fitH = fitW / safeAr;
  const fitLongest = Math.max(fitW, fitH);
  // Stabilna baza CSS niezależna od chwilowego naturalWidth (eliminuje skok rozmiaru po doładowaniu HiDPI)
  return Math.max(Math.round(fitLongest * 1.45), Math.round(2200 / Math.min(dpr, 1.5)));
}

function getLoupeTargetMaxDim() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (state.zoomScale > 0) {
    const img = $('loupe-after');
    const ar = (img && img.naturalWidth && img.naturalHeight) ? (img.naturalWidth / img.naturalHeight) : 1.5;
    const baseLong = getLoupeZoom100BaseLongest(ar);
    const zoomFactor = Math.min(state.zoomScale, 1.5);
    return Math.min(4096, Math.max(2400, Math.round(baseLong * dpr * zoomFactor)));
  }
  const wrap = $('stage-canvas-wrap');
  const w = wrap ? wrap.clientWidth : 1200;
  const h = wrap ? wrap.clientHeight : 800;
  const target = Math.round(Math.max(w, h) * dpr * 1.15);
  return Math.max(1600, Math.min(2400, target));
}

function applyZoom100Dimensions(imgEl) {
  if (!imgEl) return;
  if (state.zoomScale <= 0) {
    imgEl.style.width = '';
    imgEl.style.height = '';
    return;
  }
  const natW = imgEl.naturalWidth || 0;
  const natH = imgEl.naturalHeight || 0;
  if (!natW || !natH) return;
  const ar = natW / natH;
  const baseLong = getLoupeZoom100BaseLongest(ar);
  const baseW = ar >= 1 ? baseLong : baseLong * ar;
  const baseH = ar >= 1 ? baseLong / ar : baseLong;
  imgEl.style.width = `${Math.round(baseW * state.zoomScale)}px`;
  imgEl.style.height = `${Math.round(baseH * state.zoomScale)}px`;
}

function captureZoomAnchor(clientX, clientY) {
  const wrap = $('stage-canvas-wrap');
  const img = $('loupe-after');
  if (!wrap || !img) return null;
  const wrapRect = wrap.getBoundingClientRect();
  const imgRect = img.getBoundingClientRect();
  if (!imgRect.width || !imgRect.height || !wrapRect.width || !wrapRect.height) return null;
  const normX = Math.max(0, Math.min(1, (clientX - imgRect.left) / imgRect.width));
  const normY = Math.max(0, Math.min(1, (clientY - imgRect.top) / imgRect.height));
  const viewX = Math.max(0, Math.min(wrapRect.width, clientX - wrapRect.left));
  const viewY = Math.max(0, Math.min(wrapRect.height, clientY - wrapRect.top));
  return { normX, normY, viewX, viewY };
}

function applyAnchorZoomScroll(anchor, immediate = false) {
  const doScroll = () => {
    const wrap = $('stage-canvas-wrap');
    const img = $('loupe-after');
    if (!wrap || !img || !anchor) return;
    const wrapRect = wrap.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    if (!imgRect.width || !imgRect.height) return;
    const imgLeftInScroll = (imgRect.left - wrapRect.left) + wrap.scrollLeft;
    const imgTopInScroll = (imgRect.top - wrapRect.top) + wrap.scrollTop;
    const targetLeft = imgLeftInScroll + imgRect.width * anchor.normX - anchor.viewX;
    const targetTop = imgTopInScroll + imgRect.height * anchor.normY - anchor.viewY;
    wrap.scrollLeft = Math.max(0, targetLeft);
    wrap.scrollTop = Math.max(0, targetTop);
  };
  if (immediate) doScroll();
  else requestAnimationFrame(doScroll);
}

function centerZoomScroll(normX = 0.5, normY = 0.5) {
  requestAnimationFrame(() => {
    const wrap = $('stage-canvas-wrap');
    const img = $('loupe-after');
    if (!wrap) return;
    if (img && img.clientWidth > 0 && img.clientHeight > 0) {
      const wrapRect = wrap.getBoundingClientRect();
      const imgRect = img.getBoundingClientRect();
      const imgLeftInScroll = (imgRect.left - wrapRect.left) + wrap.scrollLeft;
      const imgTopInScroll = (imgRect.top - wrapRect.top) + wrap.scrollTop;
      wrap.scrollLeft = Math.max(0, imgLeftInScroll + imgRect.width * normX - wrap.clientWidth / 2);
      wrap.scrollTop = Math.max(0, imgTopInScroll + imgRect.height * normY - wrap.clientHeight / 2);
    } else {
      wrap.scrollLeft = Math.max(0, (wrap.scrollWidth - wrap.clientWidth) * normX);
      wrap.scrollTop = Math.max(0, (wrap.scrollHeight - wrap.clientHeight) * normY);
    }
  });
}

function getEyeFocusCenter(item) {
  const boxes = item && Array.isArray(item.face_boxes_norm) ? item.face_boxes_norm : [];
  if (!boxes.length) return { x: 0.5, y: 0.36, hasFace: false, count: 0 };
  const idx = state.eyeFocusIndex % boxes.length;
  const b = boxes[idx];
  // Centrum oczu znajduje się mniej więcej w górnych 36% ramki twarzy
  return {
    x: Math.max(0.05, Math.min(0.95, b[0] + b[2] * 0.5)),
    y: Math.max(0.05, Math.min(0.95, b[1] + b[3] * 0.36)),
    hasFace: true,
    count: boxes.length,
    index: idx,
  };
}

function focusOnEyes() {
  if (state.stageMode !== 'loupe') setStageMode('loupe');
  const item = getCurrentPhoto();
  if (!item) return;
  const boxes = Array.isArray(item.face_boxes_norm) ? item.face_boxes_norm : [];
  if (state.zoom100 && boxes.length > 1) {
    state.eyeFocusIndex = (state.eyeFocusIndex + 1) % boxes.length;
  }
  const fc = getEyeFocusCenter(item);
  state.pendingEyeFocus = true;
  if (!state.zoom100) {
    setZoom100(true);
  } else {
    centerZoomScroll(fc.x, fc.y);
    state.pendingEyeFocus = false;
  }
  if (fc.hasFace) {
    showToast(`Oczy 1:1 — twarz ${(fc.index || 0) + 1}/${fc.count}`);
  } else {
    showToast('Brak wykrytej twarzy — wycentrowano górną część kadru (1:1).');
  }
}

function applySplitUI() {
  const beforeClip = $('loupe-before-clip');
  const handle = $('split-handle');
  const pillBefore = $('pill-before');
  const pillAfter = $('pill-after');
  $('btn-toggle-split').classList.toggle('active', state.splitEnabled);

  if (state.splitEnabled) {
    beforeClip.style.display = 'block';
    beforeClip.style.clipPath = `inset(0 ${100 - state.splitPct}% 0 0)`;
    handle.style.display = 'flex';
    handle.style.left = `${state.splitPct}%`;
    pillBefore.style.display = 'block';
    pillAfter.style.display = 'block';
  } else {
    beforeClip.style.display = 'none';
    handle.style.display = 'none';
    pillBefore.style.display = 'none';
    pillAfter.style.display = 'block';
  }
}

function setZoomLevel(nextScale, opts = {}) {
  const { anchorClient = null, showHud = true } = opts;
  const scale = Number(nextScale) > 0 ? Number(nextScale) : 0;
  const prevScale = state.zoomScale;
  const afterImg = $('loupe-after');
  const capturedAnchor = anchorClient && scale > 0
    ? captureZoomAnchor(anchorClient.clientX, anchorClient.clientY)
    : null;

  state.zoomScale = scale;
  state.zoom100 = scale > 0;

  const btn = $('btn-toggle-zoom');
  if (btn) {
    btn.classList.toggle('active', state.zoom100);
    btn.textContent = scale > 0 ? `${Math.round(scale * 100)}% (Z)` : '100% (Z)';
  }
  $('stage-canvas-wrap').classList.toggle('zoom-100', state.zoom100);
  $('loupe-container').classList.toggle('zoom-100', state.zoom100);

  applyZoom100Dimensions(afterImg);

  if (state.zoom100 && state.stageMode === 'loupe') {
    // Natychmiastowe kotwiczenie scrolla pod kursorem przed ewentualnym doładowaniem HiDPI
    if (afterImg) void afterImg.offsetWidth;
    if (capturedAnchor) {
      applyAnchorZoomScroll(capturedAnchor, true);
    }

    const item = getCurrentPhoto();
    const targetDim = getLoupeTargetMaxDim();
    const curLongest = Math.max(afterImg?.naturalWidth || 0, afterImg?.naturalHeight || 0);
    const fc = state.pendingEyeFocus ? getEyeFocusCenter(item) : { x: 0.5, y: 0.5 };
    if (item && !item.is_demo && curLongest < targetDim - 200) {
      state.pendingZoomCenter = !capturedAnchor;
      state.pendingZoomAnchor = capturedAnchor;
      renderCurrentLoupe();
    } else if (!capturedAnchor) {
      centerZoomScroll(fc.x, fc.y);
      state.pendingEyeFocus = false;
      state.pendingZoomAnchor = null;
    } else {
      state.pendingZoomAnchor = null;
      state.pendingZoomCenter = false;
      state.pendingEyeFocus = false;
    }
  } else {
    state.pendingZoomCenter = false;
    state.pendingEyeFocus = false;
    state.pendingZoomAnchor = null;
    const wrap = $('stage-canvas-wrap');
    if (wrap) {
      wrap.scrollLeft = 0;
      wrap.scrollTop = 0;
    }
  }

  if (showHud && scale !== prevScale) {
    showStageHud(scale > 0 ? `ZOOM ${Math.round(scale * 100)}%` : 'DOPASUJ (FIT)', 'neutral');
  }
}

function stepLoupeZoom(direction, clientX, clientY) {
  if (state.stageMode !== 'loupe') return;
  if (!getCurrentPhoto()) return;
  let curIdx = LOUPE_ZOOM_LEVELS.findIndex((lv) => Math.abs(lv - state.zoomScale) < 0.05);
  if (curIdx < 0) curIdx = 0;
  const nextIdx = Math.max(0, Math.min(LOUPE_ZOOM_LEVELS.length - 1, curIdx + direction));
  if (nextIdx === curIdx) {
    showStageHud(
      state.zoomScale > 0 ? `ZOOM ${Math.round(state.zoomScale * 100)}%` : 'DOPASUJ (FIT)',
      'neutral'
    );
    return;
  }
  setZoomLevel(LOUPE_ZOOM_LEVELS[nextIdx], {
    anchorClient: { clientX, clientY },
    showHud: true,
  });
}

function setZoom100(enabled) {
  setZoomLevel(enabled ? 1.0 : 0, { showHud: true });
}

(function initDragSplitAndPan() {
  const container = $('loupe-container');
  const handle = $('split-handle');
  const wrap = $('stage-canvas-wrap');
  let draggingSplit = false;
  let panning = false;
  let panStartX = 0;
  let panStartY = 0;
  let scrollStartX = 0;
  let scrollStartY = 0;

  const updateFromClientX = (clientX) => {
    const rect = container.getBoundingClientRect();
    if (!rect.width) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    state.splitPct = Math.max(0, Math.min(100, pct));
    applySplitUI();
  };

  handle.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    draggingSplit = true;
    handle.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  });
  handle.addEventListener('pointermove', (e) => {
    if (draggingSplit) updateFromClientX(e.clientX);
  });
  handle.addEventListener('pointerup', () => { draggingSplit = false; });
  handle.addEventListener('pointercancel', () => { draggingSplit = false; });

  wrap.addEventListener('pointerdown', (e) => {
    if (!state.zoom100 || state.stageMode !== 'loupe') return;
    if (e.target.closest('#split-handle')) return;
    panning = true;
    wrap.classList.add('panning');
    wrap.setPointerCapture(e.pointerId);
    panStartX = e.clientX;
    panStartY = e.clientY;
    scrollStartX = wrap.scrollLeft;
    scrollStartY = wrap.scrollTop;
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!panning) return;
    wrap.scrollLeft = scrollStartX - (e.clientX - panStartX);
    wrap.scrollTop = scrollStartY - (e.clientY - panStartY);
  });
  const stopPan = () => {
    panning = false;
    wrap.classList.remove('panning');
  };
  wrap.addEventListener('pointerup', stopPan);
  wrap.addEventListener('pointercancel', stopPan);
})();

$('btn-toggle-split').addEventListener('click', () => {
  state.splitEnabled = !state.splitEnabled;
  applySplitUI();
});

$('btn-toggle-zoom').addEventListener('click', () => {
  if (state.stageMode !== 'loupe') setStageMode('loupe');
  setZoom100(!state.zoom100);
});

if ($('btn-zoom-eyes')) {
  $('btn-zoom-eyes').addEventListener('click', focusOnEyes);
}

/* --- Przewijanie zdjęć (Scroll) + Zoom pod kursorem (Ctrl/Cmd+Scroll i pinch na touchpadzie) --- */

(function initWheelNavigation() {
  const wrap = $('stage-canvas-wrap');
  let lastWheelStep = 0;
  let pinchAccum = 0;
  let pinchResetTimer = null;
  let lastZoomStepTime = 0;

  wrap.addEventListener('wheel', (e) => {
    if (state.stageMode !== 'loupe') return;

    // 1. Ctrl+Scroll / Cmd+Scroll / Mac trackpad pinch-to-zoom (Chromium/Firefox wysyła wheel + ctrlKey)
    if (e.ctrlKey || e.metaKey) {
      if (!getCurrentPhoto()) return;
      e.preventDefault();
      e.stopPropagation();

      const dy = e.deltaY;
      if (Math.abs(dy) < 0.5) return;

      const now = performance.now();
      clearTimeout(pinchResetTimer);
      pinchResetTimer = setTimeout(() => { pinchAccum = 0; }, 220);

      // Klasyczne kółko myszy (duży skok >= 40) reaguje natychmiast; płynny pinch z touchpada akumuluje deltę
      if (Math.abs(dy) >= 40) {
        if (now - lastZoomStepTime < 85) return;
        lastZoomStepTime = now;
        pinchAccum = 0;
        stepLoupeZoom(dy < 0 ? 1 : -1, e.clientX, e.clientY);
      } else {
        if (pinchAccum !== 0 && Math.sign(pinchAccum) !== Math.sign(dy)) {
          pinchAccum = 0;
        }
        pinchAccum += dy;
        if (Math.abs(pinchAccum) >= 24 && now - lastZoomStepTime >= 110) {
          const dir = pinchAccum < 0 ? 1 : -1;
          pinchAccum = 0;
          lastZoomStepTime = now;
          stepLoupeZoom(dir, e.clientX, e.clientY);
        }
      }
      return;
    }

    // 2. Zwykły Scroll bez modyfikatorów: przy dopasowaniu (Fit) zmienia zdjęcie; w powiększeniu przewija kadr
    if (state.zoom100) return;
    const list = getVisibleList();
    if (!list.length) return;
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 6) return;
    e.preventDefault();
    const now = performance.now();
    if (now - lastWheelStep < 75) return;
    lastWheelStep = now;
    const step = delta > 0 ? 1 : -1;
    const next = Math.max(0, Math.min(list.length - 1, state.activeIndex + step));
    if (next !== state.activeIndex) {
      state.activeIndex = next;
      state.eyeFocusIndex = 0;
      updateFilmstripActiveOnly();
      renderCurrentLoupe();
    }
  }, { passive: false });

  // Obsługa natywnego gestu szczypania w macOS Safari (gesturestart / gesturechange)
  let safariGestureScale = 1;
  wrap.addEventListener('gesturestart', (e) => {
    if (state.stageMode !== 'loupe' || !getCurrentPhoto()) return;
    e.preventDefault();
    safariGestureScale = e.scale || 1;
  }, { passive: false });
  wrap.addEventListener('gesturechange', (e) => {
    if (state.stageMode !== 'loupe' || !getCurrentPhoto()) return;
    e.preventDefault();
    const ratio = (e.scale || 1) / (safariGestureScale || 1);
    if (ratio >= 1.18) {
      safariGestureScale = e.scale || 1;
      stepLoupeZoom(1, e.clientX || wrap.clientWidth / 2, e.clientY || wrap.clientHeight / 2);
    } else if (ratio <= 0.84) {
      safariGestureScale = e.scale || 1;
      stepLoupeZoom(-1, e.clientX || wrap.clientWidth / 2, e.clientY || wrap.clientHeight / 2);
    }
  }, { passive: false });

  const strip = $('filmstrip');
  strip.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey) {
      e.preventDefault();
      strip.scrollLeft += e.deltaY * 1.1;
    }
  }, { passive: false });
})();

/* --- Tryby sceny (Lupa / Siatka / Seria / Porównanie 5 stylów) --- */

function setStageMode(mode) {
  state.stageMode = mode;
  if (mode !== 'compare5') abortComparePreviews();
  if (mode !== 'loupe' && state.zoom100) setZoom100(false);
  $('mode-loupe').classList.toggle('active', mode === 'loupe');
  $('mode-grid').classList.toggle('active', mode === 'grid');
  if ($('mode-burst')) $('mode-burst').classList.toggle('active', mode === 'burst');
  $('mode-compare5').classList.toggle('active', mode === 'compare5');

  $('loupe-container').style.display = mode === 'loupe' ? 'flex' : 'none';
  $('contact-grid').style.display = mode === 'grid' ? 'grid' : 'none';
  if ($('burst-compare-grid')) $('burst-compare-grid').style.display = mode === 'burst' ? 'grid' : 'none';
  if ($('compare5-wrap')) $('compare5-wrap').style.display = mode === 'compare5' ? 'flex' : 'none';
  else $('compare5-grid').style.display = mode === 'compare5' ? 'grid' : 'none';

  if (mode === 'grid') renderContactGrid();
  else if (mode === 'burst') renderBurstCompare();
  else if (mode === 'compare5') renderCompare5Styles();
  else renderCurrentLoupe();
}

$('mode-loupe').addEventListener('click', () => setStageMode('loupe'));
$('mode-grid').addEventListener('click', () => setStageMode('grid'));
if ($('mode-burst')) $('mode-burst').addEventListener('click', () => setStageMode('burst'));
$('mode-compare5').addEventListener('click', () => setStageMode('compare5'));
$('btn-compare-5').addEventListener('click', () => setStageMode('compare5'));

/* --- Renderowanie Lupy na żywo (16-bit RAW, pełna ostrość Retina, zero race condition) --- */

function updateStageEmptyState(hasItems) {
  const emptyEl = $('stage-empty');
  if (!emptyEl) return;
  if (hasItems) {
    emptyEl.style.display = 'none';
    return;
  }
  emptyEl.style.display = 'flex';
  const titleEl = $('stage-empty-title');
  const subEl = $('stage-empty-sub');
  const openBtn = $('btn-empty-open');
  if (state.jobItems.length > 0) {
    if (titleEl) titleEl.textContent = 'Brak zdjęć w bieżącym filtrze';
    if (subEl) subEl.textContent = 'Wybierz inny filtr po lewej stronie (np. Wszystkie w sesji lub Wybrane).';
    if (openBtn) openBtn.style.display = 'none';
  } else {
    if (titleEl) titleEl.textContent = 'Wybierz folder ze zdjęciami RAW';
    if (subEl) subEl.textContent = 'Obsługuje Sony .ARW, Canon .CR3/.CR2, Nikon .NEF, Fuji .RAF oraz JPG — 100% lokalnie (0 zł).';
    if (openBtn) openBtn.style.display = 'inline-flex';
  }
}

async function renderCurrentLoupe() {
  if (state.loupeAbort) {
    try { state.loupeAbort.abort(); } catch (_) {}
  }
  const reqSeq = ++state.loupeReqSeq;
  const item = getCurrentPhoto();
  if (!item) {
    updateStageEmptyState(false);
    $('loupe-loading').classList.remove('visible');
    $('loupe-container').style.display = 'none';
    $('btn-flag-pick').classList.remove('active');
    $('btn-flag-reject').classList.remove('active');
    $('btn-flag-bw').classList.remove('active');
    if ($('btn-flag-fav')) $('btn-flag-fav').classList.remove('active');
    $('stage-readout').textContent = state.jobItems.length > 0
      ? 'Brak zdjęć w bieżącym filtrze — wybierz inny filtr po lewej stronie.'
      : 'Wybierz folder ze zdjęciami RAW po lewej stronie, aby rozpocząć';
    return;
  }
  updateStageEmptyState(true);
  if (state.stageMode === 'loupe') {
    $('loupe-container').style.display = 'flex';
  }

  const controller = new AbortController();
  state.loupeAbort = controller;

  const prof = state.profiles.find((p) => p.id === state.selectedProfileId);
  const profName = prof ? prof.name : 'Kryształ Poranka';
  const showBwTag = Boolean(item.is_bw) && !(prof && prof.force_bw);
  const maxDim = getLoupeTargetMaxDim();

  // Zaktualizuj etykiety i przyciski flag
  $('pill-after').textContent = `Po · ${profName}${showBwTag ? ' (B&W)' : ''}${item.bw_pair ? ' (K+B&W)' : ''}${item.is_favorite ? ' ★' : ''}`;
  $('btn-flag-pick').classList.toggle('active', Boolean(item.selected));
  $('btn-flag-reject').classList.toggle('active', !item.selected);
  $('btn-flag-bw').classList.toggle('active', Boolean(item.is_bw || item.bw_pair || (prof && prof.force_bw)));
  if ($('btn-flag-fav')) $('btn-flag-fav').classList.toggle('active', Boolean(item.is_favorite));
  syncFineSlidersUI(item);

  // Preloaduj oryginał (Przed) równolegle w tle, by zsynchronizować podmianę z Po (zero deformacji pion/poziom!)
  const origSrc = item.is_demo
    ? '/static/demo_sample.jpg'
    : `/api/quick-thumb?filepath=${encodeURIComponent(item.filepath)}&max_dim=${maxDim}&hq=1`;
  const preloadOrig = new Image();
  preloadOrig.src = origSrc;

  // Renderuj wersję 'Po obróbce' na żywo przez 16-bitowy silnik Pythona (JPEG 4:4:4 sRGB + ramki twarzy z sesji)
  $('loupe-loading').classList.add('visible');
  $('loupe-container').classList.add('is-rendering');
  try {
    const res = await fetch('/api/live-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        filepath: item.filepath,
        profile_id: state.selectedProfileId,
        edit_intensity: Number($('edit-intensity').value) / 100.0,
        denoise_strength: $('denoise-strength') ? Number($('denoise-strength').value) / 100.0 : 0.5,
        crop_mode: state.cropMode,
        aspect_ratio_override: item.aspect_ratio_override || state.aspectRatio || '3:2',
        rotation_90: Number(item.rotation_90 || 0),
        user_straighten_override: Number(item.user_straighten_override || 0),
        watermark_text: $('watermark-text')?.value.trim() || null,
        is_bw: Boolean(item.is_bw),
        user_exposure_override: Number(item.user_exposure_override || 0),
        user_temp_override: Number(item.user_temp_override || 0),
        user_tint_override: Number(item.user_tint_override || 0),
        user_highlights_override: Number(item.user_highlights_override || 0),
        user_shadows_override: Number(item.user_shadows_override || 0),
        user_contrast_override: Number(item.user_contrast_override || 0),
        max_dim: maxDim,
        job_id: state.activeJobId && !item.is_demo ? state.activeJobId : null,
        photo_id: state.activeJobId && !item.is_demo ? item.photo_id : null,
      }),
    });
    if (!res.ok) throw new Error('Błąd renderowania podglądu');
    const ev = res.headers.get('X-Auto-EV') || '+0.00';
    const angle = res.headers.get('X-Angle') || '0.00';
    const wb = res.headers.get('X-WB-Temp') || '+0.0';
    const outW = res.headers.get('X-Out-W') || '';
    const outH = res.headers.get('X-Out-H') || '';
    const isoHdr = res.headers.get('X-Denoise-ISO') || '';
    const lensHdr = res.headers.get('X-Lens-Info') || '';

    const blob = await res.blob();
    if (reqSeq !== state.loupeReqSeq) return;

    if (state.previewBlobUrl) URL.revokeObjectURL(state.previewBlobUrl);
    state.previewBlobUrl = URL.createObjectURL(blob);

    const afterImg = $('loupe-after');
    afterImg.onload = () => {
      if (reqSeq !== state.loupeReqSeq) return;
      $('loupe-before').src = origSrc;
      applyZoom100Dimensions(afterImg);
      if (state.pendingZoomAnchor && state.zoom100) {
        const anc = state.pendingZoomAnchor;
        state.pendingZoomAnchor = null;
        state.pendingZoomCenter = false;
        state.pendingEyeFocus = false;
        applyAnchorZoomScroll(anc, false);
      } else if (state.pendingZoomCenter && state.zoom100) {
        const fc = state.pendingEyeFocus ? getEyeFocusCenter(item) : { x: 0.5, y: 0.5 };
        state.pendingZoomCenter = false;
        state.pendingEyeFocus = false;
        centerZoomScroll(fc.x, fc.y);
      }
      drawHistogramFromImage(afterImg);
    };
    afterImg.src = state.previewBlobUrl;

    $('hist-ev').textContent = `Auto EV: ${ev}`;
    $('hist-wb').textContent = `WB: ${wb}`;
    $('hist-angle').textContent = `Kąt: ${angle}°`;

    const resTxt = outW && outH ? ` · ${outW}×${outH}px` : '';
    const lensTxt = lensHdr ? ` · ${lensHdr}` : '';
    const isoTxt = isoHdr ? ` · ISO ${isoHdr}` : '';
    const scoreTxt = typeof item.overall_score === 'number' && item.overall_score > 0
      ? ` · AI ${item.overall_score}/100 · Ostrość ${item.sharpness_score}`
      : '';
    $('stage-readout').textContent = `${item.filename}${resTxt}${lensTxt}${isoTxt}${scoreTxt} · ${profName}`;
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    console.warn(err);
    showToast('Nie udało się wyrenderować podglądu zdjęcia.');
  } finally {
    if (reqSeq === state.loupeReqSeq) {
      $('loupe-loading').classList.remove('visible');
      $('loupe-container').classList.remove('is-rendering');
    }
  }
}

/* --- Pomocnik kategorii profili stylu --- */

const PROFILE_CATEGORY_ORDER = ['Klasyka', 'Ślub', 'Film', 'Plener', 'Impreza', 'Monochrom', 'Własny'];

function getProfileCategory(p) {
  return (p && p.category) ? p.category : (p && p.is_builtin ? 'Klasyka' : 'Własny');
}

function getAvailableProfileCategories() {
  const present = new Set(state.profiles.map(getProfileCategory));
  const ordered = PROFILE_CATEGORY_ORDER.filter((c) => present.has(c));
  present.forEach((c) => {
    if (!ordered.includes(c)) ordered.push(c);
  });
  return ['Wszystkie', ...ordered];
}

function filterProfilesByCategory(cat) {
  if (!cat || cat === 'Wszystkie') return state.profiles;
  return state.profiles.filter((p) => getProfileCategory(p) === cat);
}

/* --- Porównanie wszystkich profili stylu obok siebie na bieżącym zdjęciu --- */

async function renderCompare5Styles() {
  const item = getCurrentPhoto();
  const wrap = $('compare5-wrap');
  const grid = $('compare5-grid');
  const bar = $('compare5-bar');
  if (!item) {
    updateStageEmptyState(false);
    if (wrap) wrap.style.display = 'none';
    else grid.style.display = 'none';
    return;
  }
  updateStageEmptyState(true);
  if (wrap) wrap.style.display = 'flex';
  else grid.style.display = 'grid';

  abortComparePreviews();
  const controller = new AbortController();
  state.compareAbort = controller;

  state.compareBlobUrls.forEach((u) => URL.revokeObjectURL(u));
  state.compareBlobUrls = [];

  const cats = getAvailableProfileCategories();
  if (!cats.includes(state.compareCategory)) state.compareCategory = 'Wszystkie';

  if (bar) {
    bar.innerHTML = '';
    cats.forEach((cat) => {
      const count = filterProfilesByCategory(cat).length;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `preset-cat-chip ${state.compareCategory === cat ? 'active' : ''}`;
      chip.textContent = `${cat} (${count})`;
      chip.addEventListener('click', () => {
        state.compareCategory = cat;
        renderCompare5Styles();
      });
      bar.appendChild(chip);
    });
    const sizeGroup = document.createElement('div');
    sizeGroup.className = 'compare5-size-group';
    [2, 3, 1].forEach((cols) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `preset-cat-chip ${state.compareCols === cols ? 'active' : ''}`;
      b.textContent = `${cols} kol.`;
      b.title = cols === 1 ? 'Gigantyczne kafelki (1 w rzędzie)' : `Wyświetl ${cols} kafelki w rzędzie`;
      b.addEventListener('click', () => {
        state.compareCols = cols;
        grid.className = `compare5-grid cols-${cols}`;
        sizeGroup.querySelectorAll('.preset-cat-chip').forEach((btn) => {
          btn.classList.toggle('active', btn === b);
        });
      });
      sizeGroup.appendChild(b);
    });
    bar.appendChild(sizeGroup);
  }

  grid.className = `compare5-grid cols-${state.compareCols}`;
  grid.innerHTML = '';

  const intensity = Number($('edit-intensity').value) / 100.0;
  const targets = filterProfilesByCategory(state.compareCategory);
  const placeholderSrc = thumbUrlFor(item);
  const tasks = [];

  targets.forEach((prof, idx) => {
    const tile = document.createElement('div');
    tile.className = `compare5-tile is-loading ${prof.id === state.selectedProfileId ? 'active' : ''}`;
    tile.style.setProperty('--stagger-i', Math.min(idx, 12));
    tile.title = prof.description || prof.name;
    const swatches = (prof.swatch || ['#f2efe9', '#c9a66b', '#556352', '#20201e'])
      .map((c) => `<span style="background:${c};"></span>`)
      .join('');
    tile.innerHTML = `
      <span class="compare5-loading">Renderuję...</span>
      <img alt="${escapeHtml(prof.name)}" src="${placeholderSrc}" />
      <div class="compare5-cap">
        <div class="compare5-cap-row">
          <strong>${escapeHtml(prof.name)}</strong>
          <span style="color:var(--accent); font-size:10px; text-transform:uppercase;">${escapeHtml(prof.tag || '')}</span>
        </div>
        ${prof.camera_match ? `<div class="compare5-cap-sub">${escapeHtml(prof.camera_match)}</div>` : ''}
        <div class="swatch-bar" style="height:3px;">${swatches}</div>
      </div>
    `;
    tile.addEventListener('click', () => {
      selectProfile(prof.id);
    });
    grid.appendChild(tile);
    tasks.push({ prof, tile });
  });

  // Priorytetyzuj aktualnie wybrany profil, a następnie kolejkuj maks. 3 równoległe żądania (zero przeciążenia serwera)
  tasks.sort((a, b) => (b.prof.id === state.selectedProfileId ? 1 : 0) - (a.prof.id === state.selectedProfileId ? 1 : 0));
  let cursor = 0;
  const maxConc = Math.min(3, tasks.length);

  const worker = async () => {
    while (cursor < tasks.length && !controller.signal.aborted) {
      const { prof, tile } = tasks[cursor++];
      try {
        const res = await fetch('/api/live-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            filepath: item.filepath,
            profile_id: prof.id,
            edit_intensity: intensity,
            denoise_strength: $('denoise-strength') ? Number($('denoise-strength').value) / 100.0 : 0.5,
            crop_mode: state.cropMode,
            aspect_ratio_override: item.aspect_ratio_override || state.aspectRatio || '3:2',
            rotation_90: Number(item.rotation_90 || 0),
            user_straighten_override: Number(item.user_straighten_override || 0),
            watermark_text: $('watermark-text')?.value.trim() || null,
            is_bw: false,
            user_exposure_override: Number(item.user_exposure_override || 0),
            user_temp_override: Number(item.user_temp_override || 0),
            user_tint_override: Number(item.user_tint_override || 0),
            user_highlights_override: Number(item.user_highlights_override || 0),
            user_shadows_override: Number(item.user_shadows_override || 0),
            user_contrast_override: Number(item.user_contrast_override || 0),
            max_dim: 1200,
            job_id: state.activeJobId && !item.is_demo ? state.activeJobId : null,
            photo_id: state.activeJobId && !item.is_demo ? item.photo_id : null,
          }),
        });
        if (!res.ok) continue;
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        const u = URL.createObjectURL(blob);
        state.compareBlobUrls.push(u);
        const imgEl = tile.querySelector('img');
        if (imgEl) imgEl.src = u;
        tile.classList.remove('is-loading');
      } catch (_) {
        if (!controller.signal.aborted) tile.classList.remove('is-loading');
      }
    }
  };

  for (let i = 0; i < maxConc; i++) {
    worker();
  }
}

/* --- Siatka (Contact Sheet) oraz Pasek Miniatur (Filmstrip) --- */

function thumbUrlFor(item) {
  if (item.is_demo) return '/static/demo_sample.jpg';
  if (item.selected && item.thumb_edited_url) return item.thumb_edited_url;
  if (item.thumb_orig_url) return item.thumb_orig_url;
  return `/api/quick-thumb?filepath=${encodeURIComponent(item.filepath)}&max_dim=720`;
}

function updateFilmstripActiveOnly() {
  const strip = $('filmstrip');
  const thumbs = strip.children;
  for (let i = 0; i < thumbs.length; i++) {
    const isAct = i === state.activeIndex;
    thumbs[i].classList.toggle('active', isAct);
    if (isAct) {
      thumbs[i].scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }
}

function updateContactGridActiveOnly() {
  const list = getVisibleList();
  const grid = $('contact-grid');
  const cards = grid.children;
  for (let i = 0; i < cards.length; i++) {
    cards[i].classList.toggle('active', i === state.activeIndex);
    const pid = list[i]?.photo_id;
    cards[i].classList.toggle('is-multi-sel', Boolean(pid && state.multiSelectedIds.has(pid)));
  }
}

function renderBurstCompare() {
  const grid = $('burst-compare-grid');
  if (!grid) return;
  grid.innerHTML = '';
  const cur = getCurrentPhoto();
  if (!cur) {
    updateStageEmptyState(false);
    grid.style.display = 'none';
    return;
  }
  updateStageEmptyState(true);
  grid.style.display = 'grid';

  const source = state.jobItems.length > 0 ? state.jobItems : getVisibleList();
  let group = [];
  if (state.jobItems.length > 0 && typeof cur.burst_group_id === 'number') {
    group = source.filter((it) => it.burst_group_id === cur.burst_group_id);
  }
  if (group.length < 2) {
    const pos = Math.max(0, source.findIndex((it) => it.photo_id === cur.photo_id));
    const s0 = Math.max(0, pos - 1);
    group = source.slice(s0, Math.min(source.length, s0 + 4));
  } else {
    group = group.slice(0, 6);
  }

  group.forEach((it) => {
    const tile = document.createElement('div');
    tile.className = `burst-tile ${it.photo_id === cur.photo_id ? 'active' : ''}`;
    const info = state.jobItems.length > 0
      ? `AI ${it.overall_score} · Ostrość ${it.sharpness_score} · Oczy ${Math.round((it.eyes_open_score || 1) * 100)}%`
      : (it.timestamp_str || '');
    tile.innerHTML = `
      <img src="${thumbUrlFor(it)}" alt="${escapeHtml(it.filename)}" />
      <div class="burst-meta">
        <div style="display:flex; justify-content:space-between; gap:6px;">
          <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(it.filename)}</strong>
          <span>${it.is_favorite ? '★' : ''}</span>
        </div>
        <div style="color:var(--text-dim); font-size:10.5px;">${escapeHtml(info)}</div>
        <div class="burst-actions">
          <button class="btn btn-xs ${it.selected ? 'btn-accent' : ''}" data-b-act="pick" type="button">✓</button>
          <button class="btn btn-xs ${!it.selected ? 'btn-danger' : ''}" data-b-act="rej" type="button">✕</button>
          <button class="btn btn-xs" data-b-act="fav" type="button">${it.is_favorite ? '★' : '☆'}</button>
          <button class="btn btn-xs" data-b-act="open" type="button" style="margin-left:auto;">Lupa</button>
        </div>
      </div>
    `;
    const openInLoupe = () => {
      const vis = getVisibleList();
      const idx = vis.findIndex((v) => v.photo_id === it.photo_id);
      if (idx >= 0) state.activeIndex = idx;
      setStageMode('loupe');
    };
    tile.querySelector('img').addEventListener('click', openInLoupe);
    tile.querySelector('[data-b-act="open"]').addEventListener('click', openInLoupe);
    tile.querySelector('[data-b-act="pick"]').addEventListener('click', () => mutatePhotoItem(it, { selected: true }));
    tile.querySelector('[data-b-act="rej"]').addEventListener('click', () => mutatePhotoItem(it, { selected: false }));
    tile.querySelector('[data-b-act="fav"]').addEventListener('click', () => mutatePhotoItem(it, { is_favorite: !it.is_favorite }));
    grid.appendChild(tile);
  });
}

function renderFilmstrip() {
  const list = getVisibleList();
  const strip = $('filmstrip');
  strip.innerHTML = '';

  list.forEach((item, idx) => {
    const el = document.createElement('div');
    el.className = `film-thumb ${idx === state.activeIndex ? 'active' : ''} ${state.jobItems.length && !item.selected ? 'is-rejected' : ''}`;
    const dot = state.jobItems.length
      ? `<span class="film-dot ${item.selected ? 'pick' : 'rej'}"></span>`
      : '';
    const fav = item.is_favorite ? `<span class="film-fav">★</span>` : '';
    const bw = item.bw_pair
      ? `<span class="film-bw">K+B&amp;W</span>`
      : (item.is_bw ? `<span class="film-bw">B&amp;W</span>` : '');
    el.innerHTML = `<img src="${thumbUrlFor(item)}" loading="lazy" alt="${escapeHtml(item.filename)}" />${fav}${dot}${bw}`;
    el.addEventListener('click', () => {
      state.activeIndex = idx;
      state.eyeFocusIndex = 0;
      updateFilmstripActiveOnly();
      if (state.stageMode === 'compare5') renderCompare5Styles();
      else if (state.stageMode === 'burst') renderBurstCompare();
      else if (state.stageMode === 'loupe') renderCurrentLoupe();
      else updateContactGridActiveOnly();
    });
    strip.appendChild(el);
  });
}

function renderContactGrid() {
  const list = getVisibleList();
  const grid = $('contact-grid');
  grid.innerHTML = '';
  if (!list.length) {
    updateStageEmptyState(false);
    grid.style.display = 'none';
    return;
  }
  updateStageEmptyState(true);
  grid.style.display = 'grid';

  list.forEach((item, idx) => {
    const card = document.createElement('div');
    const isMulti = state.multiSelectedIds.has(item.photo_id);
    card.className = `contact-card ${idx === state.activeIndex ? 'active' : ''} ${isMulti ? 'is-multi-sel' : ''} ${state.jobItems.length && !item.selected ? 'is-rejected' : ''}`;
    const favHtml = item.is_favorite ? `<span class="contact-fav">★</span>` : '';
    const flagHtml = state.jobItems.length
      ? `<span class="contact-flag ${item.selected ? 'pick' : 'rej'}">${item.selected ? `✓ ${item.overall_score}` : '✕ Odrzucone'}</span>`
      : '';
    const bwHtml = item.bw_pair
      ? `<span class="contact-bw">K+B&amp;W</span>`
      : (item.is_bw ? `<span class="contact-bw">B&amp;W</span>` : '');
    card.innerHTML = `
      ${favHtml}${flagHtml}${bwHtml}
      <img src="${thumbUrlFor(item)}" loading="lazy" alt="${escapeHtml(item.filename)}" />
      <div class="contact-footer">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.filename)}</span>
        <span>${item.scene_id !== undefined && state.jobItems.length ? `S${item.scene_id + 1}` : ''}</span>
      </div>
    `;
    card.addEventListener('click', (e) => {
      if (e.shiftKey) {
        const a = Math.min(state.activeIndex, idx);
        const b = Math.max(state.activeIndex, idx);
        for (let k = a; k <= b; k++) {
          if (list[k]?.photo_id) state.multiSelectedIds.add(list[k].photo_id);
        }
        state.activeIndex = idx;
      } else if (e.ctrlKey || e.metaKey) {
        if (state.multiSelectedIds.has(item.photo_id)) state.multiSelectedIds.delete(item.photo_id);
        else state.multiSelectedIds.add(item.photo_id);
        state.activeIndex = idx;
      } else {
        state.multiSelectedIds.clear();
        state.activeIndex = idx;
      }
      updateFilmstripActiveOnly();
      updateContactGridActiveOnly();
    });
    card.addEventListener('dblclick', () => {
      state.multiSelectedIds.clear();
      state.activeIndex = idx;
      setStageMode('loupe');
    });
    grid.appendChild(card);
  });
}

/* --- Profile stylu (lewy panel + zakładka Profile stylu) --- */

function selectProfile(profileId) {
  let resolvedId = profileId;
  let chosen = state.profiles.find((p) => p.id === resolvedId);
  if (!chosen && typeof resolvedId === 'string' && resolvedId.includes('_')) {
    const suffix = resolvedId.slice(resolvedId.indexOf('_') + 1);
    const fallback = state.profiles.find((p) => p.id === `jezyk_${suffix}`);
    if (fallback) {
      resolvedId = fallback.id;
      chosen = fallback;
    }
  }
  state.selectedProfileId = resolvedId;
  saveSettings();
  if (chosen && state.presetCategory !== 'Wszystkie' && getProfileCategory(chosen) !== state.presetCategory) {
    state.presetCategory = 'Wszystkie';
  }
  renderPresetSidebar();
  const activeBtn = $('preset-list')?.querySelector('.preset-item.active');
  if (activeBtn) activeBtn.scrollIntoView({ block: 'nearest' });
  syncJobConfigIfReview();
  if (state.stageMode === 'compare5') {
    setStageMode('loupe');
  } else {
    renderCurrentLoupe();
  }
}

function renderPresetSidebar() {
  const badge = $('profiles-count-badge');
  if (badge) badge.textContent = String(state.profiles.length);

  const catBar = $('preset-cat-bar');
  const cats = getAvailableProfileCategories();
  if (!cats.includes(state.presetCategory)) state.presetCategory = 'Wszystkie';
  if (catBar) {
    catBar.innerHTML = '';
    cats.forEach((cat) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `preset-cat-chip ${state.presetCategory === cat ? 'active' : ''}`;
      chip.textContent = cat;
      chip.addEventListener('click', () => {
        state.presetCategory = cat;
        renderPresetSidebar();
      });
      catBar.appendChild(chip);
    });
  }

  const wrap = $('preset-list');
  wrap.innerHTML = '';
  const visible = filterProfilesByCategory(state.presetCategory);
  visible.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-item ${p.id === state.selectedProfileId ? 'active' : ''}`;
    btn.title = [p.camera_match, p.description].filter(Boolean).join(' — ');
    const swatches = (p.swatch || ['#f2efe9', '#c9a66b', '#556352', '#20201e'])
      .map((c) => `<span style="background:${c};"></span>`)
      .join('');
    btn.innerHTML = `
      <div class="preset-top">
        <span class="preset-name">${escapeHtml(p.name)}</span>
        <span class="preset-tag">${escapeHtml(p.tag || 'Styl')}</span>
      </div>
      <div class="swatch-bar">${swatches}</div>
    `;
    btn.addEventListener('click', () => selectProfile(p.id));
    wrap.appendChild(btn);
  });
}

function renderProfilesPage() {
  const catBar = $('profiles-cat-bar');
  const cats = getAvailableProfileCategories();
  if (!cats.includes(state.profilesPageCategory)) state.profilesPageCategory = 'Wszystkie';
  if (catBar) {
    catBar.innerHTML = '';
    cats.forEach((cat) => {
      const count = filterProfilesByCategory(cat).length;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `preset-cat-chip ${state.profilesPageCategory === cat ? 'active' : ''}`;
      chip.textContent = `${cat} (${count})`;
      chip.addEventListener('click', () => {
        state.profilesPageCategory = cat;
        renderProfilesPage();
      });
      catBar.appendChild(chip);
    });
  }

  const grid = $('profiles-grid');
  grid.innerHTML = '';
  filterProfilesByCategory(state.profilesPageCategory).forEach((p, idx) => {
    const tile = document.createElement('div');
    tile.className = 'prof-tile';
    tile.style.setProperty('--stagger-i', Math.min(idx, 12));
    const swatches = (p.swatch || ['#f2efe9', '#c9a66b', '#556352', '#20201e'])
      .map((c) => `<span style="background:${c};"></span>`)
      .join('');
    const extraChips = [];
    if (p.fade && p.fade > 0.005) extraChips.push(`<span>Mat ${Math.round(p.fade * 100)}%</span>`);
    if (p.grain && p.grain > 0.005) extraChips.push(`<span>Ziarno ${Math.round(p.grain * 100)}%</span>`);
    if (p.vignette && Math.abs(p.vignette) > 0.01) extraChips.push(`<span>Winieta ${Math.round(p.vignette * 100)}%</span>`);
    if (p.clarity && p.clarity > 0.02) extraChips.push(`<span>Pop +${Math.round(p.clarity * 100)}</span>`);
    if (p.clarity && p.clarity < -0.02) extraChips.push(`<span>Glow ${Math.round(Math.abs(p.clarity) * 100)}</span>`);
    tile.innerHTML = `
      <div>
        <div class="swatch-bar" style="height:7px; margin-bottom:10px;">${swatches}</div>
        <div class="prof-head-row">
          <h4>${escapeHtml(p.name)}</h4>
          <span class="preset-tag">${escapeHtml(getProfileCategory(p))} · ${escapeHtml(p.tag || 'Styl')}</span>
        </div>
        ${p.camera_match ? `<div class="prof-cam-badge">${escapeHtml(p.camera_match)}</div>` : ''}
        <p>${escapeHtml(p.description || '')}</p>
      </div>
      <div>
        <div class="prof-meta">
          <span>Jasność ${p.target_luma.toFixed(2)}</span>
          <span>Kontrast ${p.contrast.toFixed(2)}</span>
          <span>Ciepło ${p.warmth >= 0 ? '+' : ''}${p.warmth.toFixed(2)}</span>
          <span>Biele ${Math.round(p.highlight_recovery * 100)}%</span>
          ${extraChips.join('')}
        </div>
        <div style="display:flex; gap:6px; margin-top:10px;">
          <button class="btn btn-xs btn-accent" data-use-prof="${p.id}" type="button">Użyj w Pracowni</button>
          ${p.is_builtin ? '' : `<button class="btn btn-xs btn-danger" data-del-prof="${p.id}" type="button">Usuń</button>`}
        </div>
      </div>
    `;
    grid.appendChild(tile);
  });

  grid.querySelectorAll('[data-use-prof]').forEach((b) => {
    b.addEventListener('click', () => {
      selectProfile(b.dataset.useProf);
      switchModule('studio');
    });
  });
  grid.querySelectorAll('[data-del-prof]').forEach((b) => {
    b.addEventListener('click', async () => {
      try {
        await api(`/api/profiles/${b.dataset.delProf}`, { method: 'DELETE' });
        showToast('Usunięto profil stylu.');
        await loadProfiles();
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

/* --- Flagi zdjęcia (Wybrane P / Odrzuć X / B&W B / Zajawka ★ F / Korekty fine) --- */

function syncFineSlidersUI(item) {
  const ev = Number(item?.user_exposure_override || 0);
  $('photo-ev-slider').value = ev;
  $('photo-ev-val').textContent = `${ev >= 0 ? '+' : ''}${ev.toFixed(2)} EV`;
  if ($('photo-angle-slider')) {
    const ang = Number(item?.user_straighten_override || 0);
    $('photo-angle-slider').value = ang;
    $('photo-angle-val').textContent = `${ang >= 0 ? '+' : ''}${ang.toFixed(1)}°`;
  }
  if ($('aspect-ratio-seg')) {
    const ar = item?.aspect_ratio_override || state.aspectRatio || '3:2';
    $('aspect-ratio-seg').querySelectorAll('.seg-item').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === ar);
    });
  }
  if ($('photo-temp-slider')) {
    const t = Number(item?.user_temp_override || 0);
    $('photo-temp-slider').value = t;
    $('photo-temp-val').textContent = `${t > 0 ? '+' : ''}${Math.round(t)}`;
  }
  if ($('photo-tint-slider')) {
    const ti = Number(item?.user_tint_override || 0);
    $('photo-tint-slider').value = ti;
    $('photo-tint-val').textContent = `${ti > 0 ? '+' : ''}${Math.round(ti)}`;
  }
  if ($('photo-hi-slider')) {
    const hi = Math.round(Number(item?.user_highlights_override || 0) * 100);
    $('photo-hi-slider').value = hi;
    $('photo-hi-val').textContent = `${hi > 0 ? '+' : ''}${hi}`;
  }
  if ($('photo-sh-slider')) {
    const sh = Math.round(Number(item?.user_shadows_override || 0) * 100);
    $('photo-sh-slider').value = sh;
    $('photo-sh-val').textContent = `${sh > 0 ? '+' : ''}${sh}`;
  }
  if ($('photo-con-slider')) {
    const con = Math.round(Number(item?.user_contrast_override || 0) * 100);
    $('photo-con-slider').value = con;
    $('photo-con-val').textContent = `${con > 0 ? '+' : ''}${con}`;
  }
}

async function mutatePhotoItem(item, patch, opts = {}) {
  if (!item) return;

  if (!opts.skipUndo) {
    const prev = {};
    Object.keys(patch).forEach((k) => {
      prev[k] = item[k] !== undefined ? item[k] : null;
    });
    state.undoStack.push({ photo_id: item.photo_id, prev });
    if (state.undoStack.length > 50) state.undoStack.shift();
  }

  if (state.activeJobId && !item.is_demo && state.jobItems.length > 0) {
    try {
      const res = await api(`/api/jobs/${state.activeJobId}/items`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photo_id: item.photo_id, ...patch }),
      });
      Object.assign(item, res.item);
      if (res.stats) updateFilterCounts(res.stats);
    } catch (err) {
      showToast(err.message);
      return;
    }
  } else {
    Object.assign(item, patch);
    if (patch.is_favorite && !item.selected) item.selected = true;
    const favCount = getVisibleList().filter((x) => x.is_favorite).length;
    if ($('cnt-fav') && !state.jobItems.length) $('cnt-fav').textContent = favCount;
  }
  if (!opts.batch) {
    renderFilmstrip();
    if (state.stageMode === 'grid') renderContactGrid();
    else if (state.stageMode === 'burst') renderBurstCompare();
    else renderCurrentLoupe();
  }
}

function mutateCurrentPhoto(patch) {
  return mutatePhotoItem(getCurrentPhoto(), patch);
}

async function applyToActiveOrMulti(patch, label) {
  if (state.stageMode === 'grid' && state.multiSelectedIds.size > 1) {
    const list = getVisibleList().filter((it) => state.multiSelectedIds.has(it.photo_id));
    for (const it of list) {
      await mutatePhotoItem(it, patch, { batch: true });
    }
    renderFilmstrip();
    renderContactGrid();
    if (label) showToast(`${label}: ${list.length} zdjęć.`);
    return;
  }
  await mutateCurrentPhoto(patch);
}

async function undoLastMutation() {
  const entry = state.undoStack.pop();
  if (!entry) {
    showToast('Brak operacji do cofnięcia.');
    return;
  }
  const target = (state.jobItems.length ? state.jobItems : state.folderItems).find(
    (x) => x.photo_id === entry.photo_id
  );
  if (!target) return;
  await mutatePhotoItem(target, entry.prev, { skipUndo: true });
  showStageHud('↺ COFNIĘTO', 'neutral');
  showToast('Cofnięto ostatnią zmianę.');
}

function rotateCurrentPhoto(deltaDeg) {
  const cur = getCurrentPhoto();
  if (!cur) return;
  const next = (((Number(cur.rotation_90 || 0) + deltaDeg) % 360) + 360) % 360;
  mutateCurrentPhoto({ rotation_90: next });
  showStageHud(deltaDeg < 0 ? '↺ -90°' : '↻ +90°', 'neutral');
}

$('btn-flag-pick').addEventListener('click', () => {
  applyToActiveOrMulti({ selected: true }, 'Wybrane');
  showStageHud('✓ WYBRANE', 'pick');
});
$('btn-flag-reject').addEventListener('click', () => {
  applyToActiveOrMulti({ selected: false }, 'Odrzucone');
  showStageHud('✕ ODRZUCONE', 'reject');
});
$('btn-flag-bw').addEventListener('click', () => {
  const cur = getCurrentPhoto();
  if (!cur) return;
  if (cur.bw_pair) {
    applyToActiveOrMulti({ bw_pair: false, is_bw: false }, 'Kolor');
    showStageHud('KOLOR', 'neutral');
  } else {
    const nextBw = !cur.is_bw;
    applyToActiveOrMulti({ is_bw: nextBw }, nextBw ? 'B&W' : 'Kolor');
    showStageHud(nextBw ? 'B&W' : 'KOLOR', 'neutral');
  }
});
if ($('btn-flag-fav')) {
  $('btn-flag-fav').addEventListener('click', () => {
    const cur = getCurrentPhoto();
    if (!cur) return;
    const nextFav = !cur.is_favorite;
    applyToActiveOrMulti({ is_favorite: nextFav }, nextFav ? 'Zajawka ★' : 'Usunięto z Zajawki');
    showStageHud(nextFav ? '★ ZAJAWKA' : '☆ BEZ ZAJAWKI', nextFav ? 'fav' : 'neutral');
    if (!(state.stageMode === 'grid' && state.multiSelectedIds.size > 1)) {
      showToast(nextFav ? 'Dodano do paczki Zajawka ★ (2048px Social Media).' : 'Odznaczono z paczki Zajawka ★.');
    }
  });
}

if ($('btn-rot-left')) $('btn-rot-left').addEventListener('click', () => rotateCurrentPhoto(-90));
if ($('btn-rot-right')) $('btn-rot-right').addEventListener('click', () => rotateCurrentPhoto(90));

if ($('photo-angle-slider')) {
  $('photo-angle-slider').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('photo-angle-val').textContent = `${v >= 0 ? '+' : ''}${v.toFixed(1)}°`;
  });
  $('photo-angle-slider').addEventListener('change', (e) => {
    mutateCurrentPhoto({ user_straighten_override: Number(e.target.value) });
  });
}

$('photo-ev-slider').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  $('photo-ev-val').textContent = `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`;
});
$('photo-ev-slider').addEventListener('change', (e) => {
  mutateCurrentPhoto({ user_exposure_override: Number(e.target.value) });
});

function bindFineSlider(sliderId, valId, field, scale = 1) {
  const sl = $(sliderId);
  const vl = $(valId);
  if (!sl || !vl) return;
  sl.addEventListener('input', (e) => {
    const n = Number(e.target.value);
    vl.textContent = `${n > 0 ? '+' : ''}${Math.round(n)}`;
  });
  sl.addEventListener('change', (e) => {
    mutateCurrentPhoto({ [field]: Number(e.target.value) / scale });
  });
}

bindFineSlider('photo-temp-slider', 'photo-temp-val', 'user_temp_override', 1);
bindFineSlider('photo-tint-slider', 'photo-tint-val', 'user_tint_override', 1);
bindFineSlider('photo-hi-slider', 'photo-hi-val', 'user_highlights_override', 100);
bindFineSlider('photo-sh-slider', 'photo-sh-val', 'user_shadows_override', 100);
bindFineSlider('photo-con-slider', 'photo-con-val', 'user_contrast_override', 100);

if ($('btn-reset-fine')) {
  $('btn-reset-fine').addEventListener('click', () => {
    mutateCurrentPhoto({
      user_exposure_override: 0,
      user_straighten_override: 0,
      user_temp_override: 0,
      user_tint_override: 0,
      user_highlights_override: 0,
      user_shadows_override: 0,
      user_contrast_override: 0,
    });
    showToast('Wyzerowano dostrajanie bieżącego zdjęcia.');
  });
}

async function syncAdjustmentsScope(scope, label) {
  const cur = getCurrentPhoto();
  if (!cur) return;
  if (!state.activeJobId || !state.jobItems.length) {
    showToast('Synchronizacja działa po uruchomieniu selekcji AI.');
    return;
  }
  try {
    const res = await api(`/api/jobs/${state.activeJobId}/sync-adjustments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_photo_id: cur.photo_id, scope }),
    });
    const itemsRes = await api(`/api/jobs/${state.activeJobId}/items?filter_mode=all`);
    state.jobItems = itemsRes.items || [];
    renderFilmstrip();
    if (state.stageMode === 'grid') renderContactGrid();
    showToast(`Zsynchronizowano suwaki (${label}): ${res.updated_count} zdjęć.`);
  } catch (err) {
    showToast(err.message);
  }
}

if ($('btn-sync-scene')) {
  $('btn-sync-scene').addEventListener('click', () => syncAdjustmentsScope('scene', 'ta scena'));
}
if ($('btn-sync-selected')) {
  $('btn-sync-selected').addEventListener('click', () => syncAdjustmentsScope('selected', 'wybrane'));
}
if ($('btn-sync-all')) {
  $('btn-sync-all').addEventListener('click', () => syncAdjustmentsScope('all', 'cała sesja'));
}

if ($('btn-save-as-profile')) {
  $('btn-save-as-profile').addEventListener('click', async () => {
    const cur = getCurrentPhoto();
    const nameInput = $('save-profile-name');
    const name = nameInput ? nameInput.value.trim() : '';
    if (!name) {
      if (nameInput) nameInput.focus();
      showToast('Wpisz nazwę profilu powyżej i kliknij ponownie „Zapisz profil”.');
      return;
    }
    try {
      const prof = await api('/api/profiles/from-current', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          base_profile_id: state.selectedProfileId,
          edit_intensity: Number($('edit-intensity').value) / 100.0,
          user_exposure_override: Number(cur?.user_exposure_override || 0),
          user_temp_override: Number(cur?.user_temp_override || 0),
          user_tint_override: Number(cur?.user_tint_override || 0),
          user_highlights_override: Number(cur?.user_highlights_override || 0),
          user_shadows_override: Number(cur?.user_shadows_override || 0),
          user_contrast_override: Number(cur?.user_contrast_override || 0),
        }),
      });
      if (nameInput) nameInput.value = '';
      await loadProfiles();
      selectProfile(prof.id);
      showToast(`Zapisano profil „${prof.name}”!`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

/* --- Suwaki prawego panelu --- */

$('edit-intensity').addEventListener('input', (e) => {
  $('edit-intensity-val').textContent = e.target.value;
});
$('edit-intensity').addEventListener('change', () => {
  saveSettings();
  syncJobConfigIfReview();
  if (state.stageMode === 'compare5') renderCompare5Styles();
  else renderCurrentLoupe();
});
if ($('denoise-strength')) {
  $('denoise-strength').addEventListener('input', (e) => {
    $('denoise-strength-val').textContent = e.target.value;
  });
  $('denoise-strength').addEventListener('change', () => {
    saveSettings();
    syncJobConfigIfReview();
    if (state.stageMode === 'compare5') renderCompare5Styles();
    else renderCurrentLoupe();
  });
}
$('bw-ratio').addEventListener('input', (e) => {
  $('bw-ratio-val').textContent = e.target.value;
});
$('bw-ratio').addEventListener('change', saveSettings);
$('target-count').addEventListener('input', (e) => {
  $('target-count-val').textContent = e.target.value;
});
$('target-count').addEventListener('change', saveSettings);

/* --- Filtry w lewym panelu --- */

document.querySelectorAll('#filter-list .filter-row').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#filter-list .filter-row').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('#scene-filter-bar .scene-chip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeFilter = btn.dataset.filter;
    state.activeIndex = 0;
    renderFilmstrip();
    if (state.stageMode === 'grid') renderContactGrid();
    else if (state.stageMode === 'burst') renderBurstCompare();
    else renderCurrentLoupe();
  });
});

function renderSceneFilterBar(scenes) {
  const bar = $('scene-filter-bar');
  if (!bar) return;
  if (!scenes || scenes.length <= 1) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }
  bar.style.display = 'flex';
  bar.innerHTML = '';
  scenes.forEach((sc) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const key = `scene:${sc.scene_id}`;
    const customLabel = state.sceneNames[String(sc.scene_id)] || `S${sc.scene_id + 1}`;
    btn.className = `scene-chip ${state.activeFilter === key ? 'active' : ''}`;
    btn.textContent = `${customLabel} (${sc.selected}/${sc.total})`;
    btn.title = 'Kliknij aby filtrować · kliknij dwukrotnie aby zmienić nazwę sceny';
    btn.addEventListener('click', () => {
      document.querySelectorAll('#filter-list .filter-row').forEach((b) => b.classList.remove('active'));
      state.activeFilter = key;
      state.activeIndex = 0;
      renderSceneFilterBar(state.scenesMeta);
      renderFilmstrip();
      if (state.stageMode === 'grid') renderContactGrid();
      else if (state.stageMode === 'burst') renderBurstCompare();
      else renderCurrentLoupe();
    });
    btn.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.value = state.sceneNames[String(sc.scene_id)] || '';
      inp.placeholder = `S${sc.scene_id + 1} (np. Kościół)`;
      inp.style.cssText = 'width:110px;padding:2px 5px;font-size:10px;';
      btn.replaceWith(inp);
      inp.focus();
      const finish = async (save) => {
        if (save) {
          const val = inp.value.trim();
          if (val) state.sceneNames[String(sc.scene_id)] = val;
          else delete state.sceneNames[String(sc.scene_id)];
          if (state.activeJobId) {
            try {
              await api(`/api/jobs/${state.activeJobId}/scene-names`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scene_names: state.sceneNames }),
              });
            } catch (_) {}
          }
        }
        renderSceneFilterBar(state.scenesMeta);
      };
      inp.addEventListener('keydown', (ke) => {
        if (ke.key === 'Enter') { ke.preventDefault(); finish(true); }
        else if (ke.key === 'Escape') { ke.preventDefault(); finish(false); }
      });
      inp.addEventListener('blur', () => finish(true));
    });
    bar.appendChild(btn);
  });
}

function updateFilterCounts(stats) {
  $('cnt-all').textContent = stats.total_input ?? 0;
  $('cnt-selected').textContent = stats.selected_count ?? 0;
  $('cnt-rejected').textContent = stats.rejected_count ?? 0;
  $('cnt-bw').textContent = stats.bw_count ?? 0;
  if ($('cnt-fav')) $('cnt-fav').textContent = stats.favorites_count ?? 0;
  if (Array.isArray(stats.scenes)) {
    state.scenesMeta = stats.scenes;
    renderSceneFilterBar(stats.scenes);
  }
}

/* --- Skróty klawiszowe (jak w Lightroom Classic!) --- */

document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

  if (e.key === '?' || (e.shiftKey && e.key === '/')) {
    e.preventDefault();
    const onGuide = $('view-guide') && $('view-guide').classList.contains('active');
    switchModule(onGuide ? 'studio' : 'guide');
    return;
  }

  if (!$('view-studio').classList.contains('active')) return;

  const list = getVisibleList();
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    undoLastMutation();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === 'c' && !window.getSelection()?.toString()) {
    const cur = getCurrentPhoto();
    if (cur) {
      e.preventDefault();
      state.clipboardAdjustments = {
        user_exposure_override: Number(cur.user_exposure_override || 0),
        user_temp_override: Number(cur.user_temp_override || 0),
        user_tint_override: Number(cur.user_tint_override || 0),
        user_highlights_override: Number(cur.user_highlights_override || 0),
        user_shadows_override: Number(cur.user_shadows_override || 0),
        user_contrast_override: Number(cur.user_contrast_override || 0),
        user_straighten_override: Number(cur.user_straighten_override || 0),
      };
      showToast('Skopiowano korekty zdjęcia (Ctrl+V aby wkleić).');
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === 'v' && state.clipboardAdjustments) {
    e.preventDefault();
    applyToActiveOrMulti({ ...state.clipboardAdjustments }, 'Wklejono korekty');
    if (!(state.stageMode === 'grid' && state.multiSelectedIds.size > 1)) {
      showToast('Wklejono korekty na bieżące zdjęcie.');
    }
    return;
  }
  if (e.key === 'ArrowRight' && list.length) {
    state.activeIndex = Math.min(list.length - 1, state.activeIndex + 1);
    state.eyeFocusIndex = 0;
    if (state.zoom100) state.pendingZoomCenter = true;
    updateFilmstripActiveOnly();
    if (state.stageMode === 'loupe') renderCurrentLoupe();
    else if (state.stageMode === 'compare5') renderCompare5Styles();
    else if (state.stageMode === 'burst') renderBurstCompare();
    else updateContactGridActiveOnly();
  } else if (e.key === 'ArrowLeft' && list.length) {
    state.activeIndex = Math.max(0, state.activeIndex - 1);
    state.eyeFocusIndex = 0;
    if (state.zoom100) state.pendingZoomCenter = true;
    updateFilmstripActiveOnly();
    if (state.stageMode === 'loupe') renderCurrentLoupe();
    else if (state.stageMode === 'compare5') renderCompare5Styles();
    else if (state.stageMode === 'burst') renderBurstCompare();
    else updateContactGridActiveOnly();
  } else if (e.key === ' ') {
    e.preventDefault();
    state.splitEnabled = !state.splitEnabled;
    applySplitUI();
  } else if (e.key === '[') {
    rotateCurrentPhoto(-90);
  } else if (e.key === ']') {
    rotateCurrentPhoto(90);
  } else if (k === 'z') {
    if (state.stageMode !== 'loupe') setStageMode('loupe');
    setZoom100(!state.zoom100);
  } else if (k === 'a') {
    focusOnEyes();
  } else if (k === 'c') {
    setStageMode('burst');
  } else if (k === '5') {
    setStageMode('compare5');
  } else if (k === 'g') {
    setStageMode('grid');
  } else if (k === 'e') {
    setStageMode('loupe');
  } else if (k === 'p') {
    applyToActiveOrMulti({ selected: true }, 'Wybrane');
    showStageHud('✓ WYBRANE', 'pick');
  } else if (k === 'x') {
    applyToActiveOrMulti({ selected: false }, 'Odrzucone');
    showStageHud('✕ ODRZUCONE', 'reject');
  } else if (k === 'f') {
    const cur = getCurrentPhoto();
    if (!cur) return;
    const nextFav = !cur.is_favorite;
    applyToActiveOrMulti({ is_favorite: nextFav }, nextFav ? 'Zajawka ★' : 'Usunięto z Zajawki');
    showStageHud(nextFav ? '★ ZAJAWKA' : '☆ BEZ ZAJAWKI', nextFav ? 'fav' : 'neutral');
    if (!(state.stageMode === 'grid' && state.multiSelectedIds.size > 1)) {
      showToast(nextFav ? 'Dodano do paczki Zajawka ★.' : 'Odznaczono z paczki Zajawka ★.');
    }
  } else if (k === 'b') {
    const cur = getCurrentPhoto();
    if (!cur) return;
    if (cur.bw_pair) {
      applyToActiveOrMulti({ bw_pair: false, is_bw: false }, 'Kolor');
      showStageHud('KOLOR', 'neutral');
    } else {
      const nextBw = !cur.is_bw;
      applyToActiveOrMulti({ is_bw: nextBw }, nextBw ? 'B&W' : 'Kolor');
      showStageHud(nextBw ? 'B&W' : 'KOLOR', 'neutral');
    }
  }
});

/* --- Wybór folderu i natychmiastowy podgląd zdjęć --- */

async function pickFolderInto(inputEl, title, autoScan = false) {
  try {
    const res = await api(`/api/pick-folder?title=${encodeURIComponent(title)}`, { method: 'POST' });
    if (res.path) {
      inputEl.value = res.path;
      if (autoScan) await scanFolderNow();
    } else if (!res.supported) {
      showToast('Wklej ścieżkę folderu ręcznie (natywne okno wyboru działa na Windows 11 i macOS).');
    }
  } catch (err) {
    showToast(err.message);
  }
}

const SETTINGS_KEY = 'jezyk_studio_settings_v1';
const RECENT_KEY = 'jezyk_studio_recent_folders_v1';

function saveSettings() {
  try {
    const payload = {
      profile_id: state.selectedProfileId,
      edit_intensity: Number($('edit-intensity').value),
      denoise_strength: $('denoise-strength') ? Number($('denoise-strength').value) : 50,
      bw_ratio: Number($('bw-ratio').value),
      target_count: Number($('target-count').value),
      crop_mode: state.cropMode,
      aspect_ratio: state.aspectRatio,
      split_scene_subfolders: $('opt-split-scenes') ? $('opt-split-scenes').checked : false,
      watermark_text: $('watermark-text') ? $('watermark-text').value : '',
      include_subfolders: $('opt-subfolders') ? $('opt-subfolders').checked : false,
      export_web_copy: $('opt-web-copy') ? $('opt-web-copy').checked : false,
      xmp_conflict_mode: $('xmp-conflict-mode') ? $('xmp-conflict-mode').value : 'backup',
      jpg_quality: $('jpg-quality').value,
      naming_mode: $('naming-mode').value,
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(payload));
  } catch (_) {}
}

function loadSavedSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s.profile_id) state.selectedProfileId = s.profile_id;
    if (typeof s.edit_intensity === 'number') {
      $('edit-intensity').value = s.edit_intensity;
      $('edit-intensity-val').textContent = s.edit_intensity;
    }
    if (typeof s.denoise_strength === 'number' && $('denoise-strength')) {
      $('denoise-strength').value = s.denoise_strength;
      $('denoise-strength-val').textContent = s.denoise_strength;
    }
    if (typeof s.bw_ratio === 'number') {
      $('bw-ratio').value = s.bw_ratio;
      $('bw-ratio-val').textContent = s.bw_ratio;
    }
    if (typeof s.target_count === 'number') {
      $('target-count').value = s.target_count;
      $('target-count-val').textContent = s.target_count;
    }
    if ($('opt-subfolders') && typeof s.include_subfolders === 'boolean') {
      $('opt-subfolders').checked = s.include_subfolders;
    }
    if ($('opt-web-copy') && typeof s.export_web_copy === 'boolean') {
      $('opt-web-copy').checked = s.export_web_copy;
    }
    if ($('xmp-conflict-mode') && s.xmp_conflict_mode) {
      $('xmp-conflict-mode').value = s.xmp_conflict_mode;
    }
    if (s.jpg_quality) $('jpg-quality').value = s.jpg_quality;
    if (s.naming_mode) $('naming-mode').value = s.naming_mode;
    if (s.crop_mode) {
      state.cropMode = s.crop_mode;
      document.querySelectorAll('#crop-mode-seg .seg-item').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === s.crop_mode);
      });
    }
    if (s.aspect_ratio) {
      state.aspectRatio = s.aspect_ratio;
      document.querySelectorAll('#aspect-ratio-seg .seg-item').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === s.aspect_ratio);
      });
    }
    if ($('opt-split-scenes') && typeof s.split_scene_subfolders === 'boolean') {
      $('opt-split-scenes').checked = s.split_scene_subfolders;
    }
    if ($('watermark-text') && typeof s.watermark_text === 'string') {
      $('watermark-text').value = s.watermark_text;
    }
  } catch (_) {}
}

function recordRecentFolder(path) {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    const filtered = [path, ...list.filter((p) => p !== path)].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(filtered));
    renderRecentFolders();
  } catch (_) {}
}

function renderRecentFolders() {
  const wrap = $('recent-folders-wrap');
  if (!wrap) return;
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    if (!list.length) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'flex';
    wrap.innerHTML = '';
    list.forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-chip';
      btn.title = p;
      const parts = p.split(/[\\/]/).filter(Boolean);
      btn.textContent = `↺ ${parts.slice(-2).join(' / ') || p}`;
      btn.addEventListener('click', () => {
        $('input-folder').value = p;
        scanFolderNow();
      });
      wrap.appendChild(btn);
    });
  } catch (_) {}
}

function renderCameraOffsets(models) {
  const wrap = $('camera-offsets-wrap');
  if (!wrap) return;
  if (!models || models.length < 2) {
    wrap.style.display = 'none';
    wrap.innerHTML = '';
    return;
  }
  wrap.style.display = 'block';
  wrap.innerHTML = '<strong>Korekta zegara (2+ aparaty, sek.):</strong>';
  models.forEach((model) => {
    const row = document.createElement('div');
    row.className = 'camera-offset-row';
    const curVal = state.cameraTimeOffsets[model] || 0;
    row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(model)}</span><input type="number" step="1" value="${curVal}" />`;
    row.querySelector('input').addEventListener('change', (e) => {
      state.cameraTimeOffsets[model] = Math.round(Number(e.target.value) || 0);
    });
    wrap.appendChild(row);
  });
}

function getActiveFoldersList() {
  const out = [];
  const mainVal = $('input-folder').value.trim();
  const source = state.inputFolders.length ? state.inputFolders : (mainVal ? [mainVal] : []);
  source.forEach((f) => {
    const s = String(f || '').trim();
    if (s && !out.includes(s)) out.push(s);
  });
  if (mainVal && !out.includes(mainVal) && state.inputFolders.length <= 1) {
    return [mainVal];
  }
  return out;
}

function renderMultiFolders() {
  const wrap = $('multi-folders-list');
  if (!wrap) return;
  const list = state.inputFolders;
  if (list.length <= 1) {
    wrap.style.display = 'none';
    wrap.innerHTML = '';
    return;
  }
  wrap.style.display = 'flex';
  wrap.innerHTML = '';
  list.forEach((folderPath, idx) => {
    const chip = document.createElement('div');
    chip.className = 'multi-folder-chip';
    const shortName = folderPath.split(/[\\/]/).filter(Boolean).slice(-2).join(' / ') || folderPath;
    const drive = /^[A-Za-z]:/.test(folderPath) ? folderPath.slice(0, 2).toUpperCase() + ' ' : '';
    const offsetVal = state.folderTimeOffsets[folderPath] || 0;
    chip.innerHTML = `
      <span title="${escapeHtml(folderPath)}">${escapeHtml(drive + shortName)}</span>
      <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
        <input type="number" step="1" value="${offsetVal}" title="Korekta zegara tego folderu (sekundy)" style="width:48px;padding:1px 3px;font-size:10px;text-align:right;" />
        <button class="btn btn-xs" type="button" title="Usuń folder">×</button>
      </div>
    `;
    chip.querySelector('input').addEventListener('change', (e) => {
      state.folderTimeOffsets[folderPath] = Math.round(Number(e.target.value) || 0);
    });
    chip.querySelector('button').addEventListener('click', () => {
      state.inputFolders.splice(idx, 1);
      delete state.folderTimeOffsets[folderPath];
      if (state.inputFolders.length > 0) $('input-folder').value = state.inputFolders[0];
      renderMultiFolders();
      if (state.inputFolders.length > 0) scanFolderNow();
    });
    wrap.appendChild(chip);
  });
}

async function scanFolderNow() {
  const activeFolders = getActiveFoldersList();
  if (!activeFolders.length) {
    showToast('Podaj ścieżkę do folderu ze zdjęciami RAW.');
    return;
  }
  state.inputFolders = activeFolders;
  $('input-folder').value = activeFolders[0];
  renderMultiFolders();
  try {
    const data = await api('/api/scan-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: activeFolders[0],
        paths: activeFolders,
        include_subfolders: $('opt-subfolders') ? $('opt-subfolders').checked : false,
      }),
    });
    recordRecentFolder(data.path || activeFolders[0]);
    state.cameraModels = data.camera_models || [];
    renderCameraOffsets(state.cameraModels);
    const statsEl = $('folder-stats');
    statsEl.classList.add('visible');
    const previewCount = (data.preview_items || []).length;
    const truncNote = data.total_count > previewCount
      ? `<br /><span style="color:var(--text-muted);">Podgląd pierwszych ${previewCount} z ${data.total_count} (pełna analiza po kliknięciu „Uruchom selekcję i obróbkę”)</span>`
      : '';
    const camNote = state.cameraModels.length > 1
      ? `<br />Aparaty: ${escapeHtml(state.cameraModels.join(', '))}`
      : '';
    const dedupNote = (data.dedup_exact || 0) + (data.dedup_pairs || 0) > 0
      ? `<br />Duplikaty pominięte: ${data.dedup_exact || 0} (pary RAW+JPG: ${data.dedup_pairs || 0})`
      : '';
    const missNote = Array.isArray(data.missing_folders) && data.missing_folders.length
      ? `<br /><span style="color:#e6a23c;">Brakujące dyski/foldery: ${escapeHtml(data.missing_folders.join(', '))}</span>`
      : '';
    const multiNote = activeFolders.length > 1
      ? `<br />Foldery: <strong>${activeFolders.length}</strong> (połączone chronologicznie)`
      : '';
    statsEl.innerHTML = `<strong>${data.total_count}</strong> zdjęć (RAW: ${data.raw_count}, JPG: ${data.jpg_count})<br />${data.extensions.join(', ')}${multiNote}${camNote}${dedupNote}${missNote}${truncNote}`;

    const curOut = $('output-folder').value.trim();
    if (!curOut || curOut === state.lastAutoOutputFolder) {
      $('output-folder').value = data.default_output;
    }
    state.lastAutoOutputFolder = data.default_output;

    if (data.total_count > 0 && Number($('target-count').value) > data.total_count) {
      const clamped = Math.max(10, Math.min(data.total_count, 135));
      $('target-count').value = clamped;
      $('target-count-val').textContent = clamped;
    }

    // Zamknij ewentualny poprzedni WebSocket/polling i zresetuj stan poprzedniej sesji
    abortComparePreviews();
    stopJobPolling();
    if (state.ws) {
      try { state.ws.close(); } catch (_) {}
      state.ws = null;
    }
    state.jobItems = [];
    state.scenesMeta = [];
    state.sceneNames = {};
    state.activeJobId = null;
    state.activeJobStatus = null;
    state.outputFolder = null;
    state.gdriveUrl = null;
    state.jezykGaleriaUrl = null;
    state.multiSelectedIds.clear();
    renderSceneFilterBar([]);
    $('result-links').classList.remove('visible');
    $('link-gdrive').style.display = 'none';
    $('live-progress').classList.remove('visible');
    state.folderItems = (data.preview_items || []).map((it) => ({
      ...it,
      selected: true,
      is_favorite: false,
      is_bw: false,
      rotation_90: 0,
      user_straighten_override: 0,
      user_exposure_override: 0,
      user_temp_override: 0,
      user_tint_override: 0,
      user_highlights_override: 0,
      user_shadows_override: 0,
      user_contrast_override: 0,
    }));
    state.activeIndex = 0;
    state.eyeFocusIndex = 0;
    state.activeFilter = 'all';
    document.querySelectorAll('#filter-list .filter-row').forEach((b) => {
      b.classList.toggle('active', b.dataset.filter === 'all');
    });
    $('cnt-all').textContent = data.total_count;
    $('cnt-selected').textContent = '0';
    $('cnt-rejected').textContent = '0';
    $('cnt-bw').textContent = '0';
    if ($('cnt-fav')) $('cnt-fav').textContent = '0';

    updatePrimaryActionLabel();
    renderFilmstrip();
    if (state.stageMode === 'compare5') renderCompare5Styles();
    else if (state.stageMode === 'grid') renderContactGrid();
    else renderCurrentLoupe();
    showToast(`Wczytano ${data.total_count} zdjęć — możesz od razu porównać wszystkie style na żywo.`);
  } catch (err) {
    showToast(err.message);
  }
}

window.loadStudioFromSession = async (s) => {
  if (!s) return;
  state.linkedSessionId = s.id || null;
  state.inputFolders = [...(s.input_folders || [])];
  $('input-folder').value = state.inputFolders[0] || '';
  renderMultiFolders();
  if (s.output_folder) $('output-folder').value = s.output_folder;
  if (s.profile_id) selectProfile(s.profile_id);
  if ($('jg-gallery-name') && s.client_name) $('jg-gallery-name').value = s.client_name;
  if ($('jg-gallery-pass') && s.gallery_password) $('jg-gallery-pass').value = s.gallery_password;
  switchModule('studio');
  if (state.inputFolders.length > 0) await scanFolderNow();
  showToast(`Załadowano sesję: ${s.client_name || 'Sesja'}`);
};

$('btn-pick-input').addEventListener('click', async () => {
  try {
    const res = await api(`/api/pick-folder?title=${encodeURIComponent('Wybierz folder z RAW-ami')}`, { method: 'POST' });
    if (res.path) {
      $('input-folder').value = res.path;
      state.inputFolders = [res.path];
      renderMultiFolders();
      await scanFolderNow();
    } else if (!res.supported) {
      showToast('Wklej ścieżkę folderu ręcznie (natywne okno wyboru działa na Windows 11 i macOS).');
    }
  } catch (err) {
    showToast(err.message);
  }
});
if ($('btn-add-folder')) {
  $('btn-add-folder').addEventListener('click', async () => {
    try {
      const res = await api(`/api/pick-folder?title=${encodeURIComponent('Dodaj kolejny folder RAW (inny dysk)')}`, { method: 'POST' });
      if (res.path) {
        const curMain = $('input-folder').value.trim();
        if (curMain && !state.inputFolders.includes(curMain)) state.inputFolders.push(curMain);
        if (!state.inputFolders.includes(res.path)) state.inputFolders.push(res.path);
        $('input-folder').value = state.inputFolders[0];
        renderMultiFolders();
        await scanFolderNow();
      } else if (!res.supported) {
        showToast('Natywne okno wyboru działa na Windows 11 i macOS.');
      }
    } catch (err) {
      showToast(err.message);
    }
  });
}
$('input-folder').addEventListener('change', () => {
  const v = $('input-folder').value.trim();
  if (v && state.inputFolders.length <= 1) {
    state.inputFolders = [v];
    renderMultiFolders();
  }
});
if ($('btn-empty-open')) {
  $('btn-empty-open').addEventListener('click', () => $('btn-pick-input').click());
}
$('btn-scan-input').addEventListener('click', scanFolderNow);
$('btn-pick-output').addEventListener('click', () => pickFolderInto($('output-folder'), 'Wybierz folder docelowy'));
$('btn-pick-cal-ref').addEventListener('click', () => pickFolderInto($('cal-ref-folder'), 'Wybierz folder z gotowymi JPG'));
$('btn-pick-cal-raw').addEventListener('click', () => pickFolderInto($('cal-raw-folder'), 'Wybierz folder z RAW-ami'));

/* --- Przełączniki jeżyk Galeria i Dysk Google w prawym panelu --- */

if ($('opt-jezyk-galeria')) {
  $('opt-jezyk-galeria').addEventListener('change', (e) => {
    $('jg-inline-fields').style.display = e.target.checked ? 'block' : 'none';
    updatePrimaryActionLabel();
    syncJobConfigIfReview();
  });
}

$('opt-gdrive').addEventListener('change', (e) => {
  $('gdrive-inline-fields').style.display = e.target.checked ? 'block' : 'none';
  syncJobConfigIfReview();
});

[
  'output-folder',
  'naming-mode',
  'jpg-quality',
  'opt-subfolders',
  'opt-web-copy',
  'opt-split-scenes',
  'watermark-text',
  'opt-xmp',
  'xmp-conflict-mode',
  'opt-bw-pairs',
  'gdrive-folder-select',
  'jg-gallery-name',
  'jg-gallery-pass',
].forEach((id) => {
  const el = $(id);
  if (el) el.addEventListener('change', () => {
    saveSettings();
    syncJobConfigIfReview();
  });
});

async function syncJobConfigIfReview() {
  if (!state.activeJobId || state.activeJobStatus !== 'awaiting_review') return;
  const jobId = state.activeJobId;
  try {
    const patchRes = await api(`/api/jobs/${jobId}/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile_id: state.selectedProfileId,
        edit_intensity: Number($('edit-intensity').value) / 100.0,
        denoise_strength: $('denoise-strength') ? Number($('denoise-strength').value) / 100.0 : 0.5,
        crop_mode: state.cropMode,
        aspect_ratio: state.aspectRatio,
        split_scene_subfolders: $('opt-split-scenes') ? $('opt-split-scenes').checked : false,
        watermark_text: $('watermark-text') ? $('watermark-text').value.trim() || null : null,
        folder_time_offsets: state.folderTimeOffsets,
        camera_time_offsets: state.cameraTimeOffsets,
        session_id: state.linkedSessionId,
        naming_mode: $('naming-mode').value,
        jpg_quality: Number($('jpg-quality').value || 95),
        export_web_copy: $('opt-web-copy') ? $('opt-web-copy').checked : false,
        xmp_conflict_mode: $('xmp-conflict-mode') ? $('xmp-conflict-mode').value : 'backup',
        bw_pairs_for_portraits: $('opt-bw-pairs').checked,
        output_folder: $('output-folder').value.trim() || null,
        write_xmp_sidecars: $('opt-xmp').checked,
        upload_to_gdrive: $('opt-gdrive').checked,
        gdrive_folder_id: $('opt-gdrive').checked ? $('gdrive-folder-select').value : null,
        upload_to_jezyk_galeria: $('opt-jezyk-galeria') ? $('opt-jezyk-galeria').checked : false,
        jezyk_galeria_name: $('jg-gallery-name') ? $('jg-gallery-name').value.trim() || null : null,
        jezyk_galeria_password: $('jg-gallery-pass') ? $('jg-gallery-pass').value.trim() || null : null,
        jezyk_galeria_downloads_enabled: true,
      }),
    });
    if (patchRes.previews_invalidated && state.activeJobId === jobId) {
      const itemsRes = await api(`/api/jobs/${jobId}/items?filter_mode=all`);
      state.jobItems = itemsRes.items || [];
      renderFilmstrip();
      if (state.stageMode === 'grid') renderContactGrid();
    }
  } catch (_) {}
}

/* --- Główny przycisk akcji (Start selekcji -> Eksport i wysyłka) --- */

function updatePrimaryActionLabel() {
  const btn = $('btn-primary-action');
  if (state.activeJobStatus === 'awaiting_review') {
    if ($('opt-jezyk-galeria') && $('opt-jezyk-galeria').checked) {
      btn.textContent = 'Eksportuj i opublikuj w jeżyk Galeria';
    } else {
      btn.textContent = 'Eksportuj gotową paczkę (JPG + XMP)';
    }
  } else if (state.workMode === 'full_auto') {
    btn.textContent = 'Obrób wszystko (1-klik Automat)';
  } else {
    btn.textContent = 'Uruchom selekcję i obróbkę';
  }
}

$('btn-primary-action').addEventListener('click', async () => {
  if (state.activeJobId && state.activeJobStatus === 'awaiting_review') {
    await syncJobConfigIfReview();
    $('btn-primary-action').disabled = true;
    try {
      const expRes = await api(`/api/jobs/${state.activeJobId}/export`, { method: 'POST' });
      if (expRes.progress) renderProgress(expRes.progress);
      if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
        connectJobWS(state.activeJobId);
      }
      showToast('Rozpoczęto pełny 16-bitowy eksport RAW...');
    } catch (err) {
      showToast(err.message);
      $('btn-primary-action').disabled = false;
    }
    return;
  }

  const activeFolders = getActiveFoldersList();
  if (!activeFolders.length) {
    showToast('Najpierw wybierz folder ze zdjęciami RAW po lewej stronie.');
    return;
  }

  const payload = {
    input_folder: activeFolders[0],
    input_folders: activeFolders,
    include_subfolders: $('opt-subfolders') ? $('opt-subfolders').checked : false,
    camera_time_offsets: state.cameraTimeOffsets,
    folder_time_offsets: state.folderTimeOffsets,
    session_id: state.linkedSessionId,
    output_folder: $('output-folder').value.trim() || null,
    profile_id: state.selectedProfileId,
    target_count: Number($('target-count').value),
    work_mode: state.workMode,
    edit_intensity: Number($('edit-intensity').value) / 100.0,
    denoise_strength: $('denoise-strength') ? Number($('denoise-strength').value) / 100.0 : 0.5,
    crop_mode: state.cropMode,
    aspect_ratio: state.aspectRatio,
    split_scene_subfolders: $('opt-split-scenes') ? $('opt-split-scenes').checked : false,
    watermark_text: $('watermark-text') ? $('watermark-text').value.trim() || null : null,
    bw_ratio: Number($('bw-ratio').value) / 100.0,
    bw_pairs_for_portraits: $('opt-bw-pairs').checked,
    detect_blur: $('opt-blur').checked,
    detect_blinks: $('opt-blinks').checked,
    deduplicate_bursts: $('opt-bursts').checked,
    chronological_balance: $('opt-chrono').checked,
    jpg_quality: Number($('jpg-quality').value || 95),
    export_web_copy: $('opt-web-copy') ? $('opt-web-copy').checked : false,
    naming_mode: $('naming-mode').value,
    write_xmp_sidecars: $('opt-xmp').checked,
    xmp_conflict_mode: $('xmp-conflict-mode') ? $('xmp-conflict-mode').value : 'backup',
    upload_to_gdrive: $('opt-gdrive').checked,
    gdrive_folder_id: $('opt-gdrive').checked ? $('gdrive-folder-select').value : null,
    upload_to_jezyk_galeria: $('opt-jezyk-galeria') ? $('opt-jezyk-galeria').checked : false,
    jezyk_galeria_name: $('jg-gallery-name') ? $('jg-gallery-name').value.trim() || null : null,
    jezyk_galeria_password: $('jg-gallery-pass') ? $('jg-gallery-pass').value.trim() || null : null,
    jezyk_galeria_downloads_enabled: true,
  };

  $('btn-primary-action').disabled = true;
  $('result-links').classList.remove('visible');
  $('link-gdrive').style.display = 'none';
  if ($('link-jezyk-galeria')) $('link-jezyk-galeria').style.display = 'none';
  try {
    const res = await api('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.activeJobId = res.job_id;
    renderProgress(res.progress);
    connectJobWS(res.job_id);
  } catch (err) {
    showToast(err.message);
    $('btn-primary-action').disabled = false;
  }
});

function stopJobPolling() {
  if (state.wsPollTimer) {
    clearInterval(state.wsPollTimer);
    state.wsPollTimer = null;
  }
}

function startJobPollingFallback(jobId) {
  stopJobPolling();
  state.wsPollTimer = setInterval(async () => {
    if (state.activeJobId !== jobId) return stopJobPolling();
    try {
      const data = await api(`/api/jobs/${jobId}`);
      if (data.progress) {
        renderProgress(data.progress);
        if (['completed', 'error', 'awaiting_review'].includes(data.progress.status)) {
          stopJobPolling();
        }
      }
    } catch (_) {}
  }, 1200);
}

function connectJobWS(jobId) {
  stopJobPolling();
  if (state.ws) {
    try { state.ws.close(); } catch (_) {}
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws/jobs/${jobId}`);
  state.ws = ws;
  ws.onmessage = (ev) => {
    const prog = JSON.parse(ev.data);
    if (prog.status) renderProgress(prog);
  };
  ws.onclose = () => {
    if (
      state.activeJobId === jobId &&
      !['completed', 'error', 'awaiting_review'].includes(state.activeJobStatus)
    ) {
      startJobPollingFallback(jobId);
    }
  };
  ws.onerror = () => {
    try { ws.close(); } catch (_) {}
  };
}

async function loadJobItems(jobId) {
  const res = await api(`/api/jobs/${jobId}/items?filter_mode=all`);
  state.jobItems = res.items || [];
  state.activeFilter = 'selected';
  document.querySelectorAll('#filter-list .filter-row').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === 'selected');
  });
  state.activeIndex = 0;
  renderFilmstrip();
  if (state.stageMode === 'grid') renderContactGrid();
  else renderCurrentLoupe();
}

function renderProgress(prog) {
  const prevStatus = state.activeJobStatus;
  state.activeJobStatus = prog.status;
  if (prog.output_folder) state.outputFolder = prog.output_folder;
  if (prog.gdrive_url) state.gdriveUrl = prog.gdrive_url;
  if (prog.jezyk_galeria_url) state.jezykGaleriaUrl = prog.jezyk_galeria_url;

  const box = $('live-progress');
  box.classList.add('visible');
  $('lp-stage').textContent = prog.stage_label || prog.status;
  $('lp-pct').textContent = `${Math.round(prog.percent || 0)}%`;
  $('lp-fill').style.width = `${Math.min(100, Math.max(0, prog.percent || 0))}%`;
  $('lp-msg').textContent = prog.message || '';

  const busy = ['scanning', 'culling', 'previewing', 'exporting', 'uploading'].includes(prog.status);
  $('btn-primary-action').disabled = busy;
  updatePrimaryActionLabel();

  if (prog.stats && typeof prog.stats.total_input === 'number') {
    updateFilterCounts(prog.stats);
  }

  if (prog.status === 'awaiting_review' && prevStatus !== 'awaiting_review') {
    loadJobItems(state.activeJobId);
    showToast('Selekcja gotowa! Sprawdź kadry lub kliknij „Eksportuj gotową paczkę”.');
  } else if (prog.status === 'completed') {
    $('result-links').classList.add('visible');
    if (prog.gdrive_url) {
      $('link-gdrive').href = prog.gdrive_url;
      $('link-gdrive').style.display = 'inline-flex';
    }
    if (prog.jezyk_galeria_url && $('link-jezyk-galeria')) {
      $('link-jezyk-galeria').href = prog.jezyk_galeria_url;
      $('link-jezyk-galeria').style.display = 'inline-flex';
    }
    if (prevStatus !== 'completed') {
      playCompletionChime();
      showToast('Paczka gotowa! Możesz otworzyć folder lub opublikowaną galerię.');
      if (state.jezykGaleriaStatus?.configured) loadJezykGaleriaList();
      if (window.StudioCRM && typeof window.StudioCRM.refresh === 'function') {
        window.StudioCRM.refresh();
      }
    }
  } else if (prog.status === 'error') {
    showToast(prog.error || 'Błąd podczas przetwarzania.');
  }
}

$('btn-open-output').addEventListener('click', async () => {
  if (!state.outputFolder) return;
  await api('/api/open-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: state.outputFolder }),
  });
});

/* --- Szybki eksport Zajawki ★ / XMP / Import wyborów klienta --- */

if ($('btn-export-favs')) {
  $('btn-export-favs').addEventListener('click', async () => {
    if (!state.activeJobId || !state.jobItems.length) {
      showToast('Najpierw uruchom selekcję AI i oznacz zdjęcia gwiazdką ★ (F).');
      return;
    }
    try {
      await syncJobConfigIfReview();
      const res = await api(`/api/jobs/${state.activeJobId}/export-favorites`, { method: 'POST' });
      showToast(`Wyeksportowano ${res.exported_count || 0} zdjęć Zajawka ★ do ${res.folder || '00_Zajawka_SocialMedia'}!`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

if ($('btn-export-xmp')) {
  $('btn-export-xmp').addEventListener('click', async () => {
    if (!state.activeJobId || !state.jobItems.length) {
      showToast('Najpierw uruchom selekcję AI.');
      return;
    }
    try {
      await syncJobConfigIfReview();
      const res = await api(`/api/jobs/${state.activeJobId}/export-xmp-only`, { method: 'POST' });
      showToast(`Zapisano ${res.xmp_count || 0} plików .xmp obok zdjęć RAW!`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

if ($('btn-open-import-picks')) {
  $('btn-open-import-picks').addEventListener('click', () => {
    if (!state.activeJobId || !state.jobItems.length) {
      showToast('Najpierw uruchom selekcję AI, aby dopasować wybory klienta.');
      return;
    }
    if ($('picks-modal-backdrop')) $('picks-modal-backdrop').style.display = 'flex';
  });
}
if ($('btn-picks-close')) {
  $('btn-picks-close').addEventListener('click', () => {
    if ($('picks-modal-backdrop')) $('picks-modal-backdrop').style.display = 'none';
  });
}
if ($('btn-picks-apply')) {
  $('btn-picks-apply').addEventListener('click', async () => {
    if (!state.activeJobId) return;
    const rawText = $('picks-raw-text')?.value || '';
    const rejectOthers = $('picks-reject-others')?.checked || false;
    try {
      const res = await api(`/api/jobs/${state.activeJobId}/import-picks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw_text: rawText, mark_others_rejected: rejectOthers }),
      });
      const itemsRes = await api(`/api/jobs/${state.activeJobId}/items?filter_mode=all`);
      state.jobItems = itemsRes.items || [];
      if (res.stats) updateFilterCounts(res.stats);
      renderFilmstrip();
      if (state.stageMode === 'grid') renderContactGrid();
      else renderCurrentLoupe();
      if ($('picks-modal-backdrop')) $('picks-modal-backdrop').style.display = 'none';
      showToast(`Dopasowano ${res.matched_count || 0} zdjęć klienta!`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

/* --- Zapisane selekcje (Wznów przerwaną selekcję) --- */

async function loadSavedReviews() {
  const wrap = $('saved-reviews-wrap');
  if (!wrap) return;
  try {
    const res = await api('/api/jobs/saved-reviews');
    const reviews = res.reviews || [];
    if (!reviews.length) {
      wrap.style.display = 'none';
      wrap.innerHTML = '';
      return;
    }
    wrap.style.display = 'flex';
    wrap.innerHTML = '';
    reviews.slice(0, 4).forEach((rv) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-chip';
      btn.title = `Wznów selekcję: ${rv.title || rv.session_key}`;
      btn.textContent = `↺ Wznów: ${rv.title || 'Sesja'}`;
      btn.addEventListener('click', async () => {
        try {
          const data = await api('/api/jobs/restore-review', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session_key: rv.session_key }),
          });
          state.activeJobId = data.job_id;
          state.activeJobStatus = data.progress?.status || 'awaiting_review';
          state.sceneNames = data.scene_names || {};
          if (data.config) {
            const c = data.config;
            state.inputFolders = c.input_folders && c.input_folders.length ? c.input_folders : (c.input_folder ? [c.input_folder] : []);
            if (state.inputFolders.length) $('input-folder').value = state.inputFolders[0];
            state.folderTimeOffsets = c.folder_time_offsets || {};
            state.linkedSessionId = c.session_id || null;
            if (c.output_folder) $('output-folder').value = c.output_folder;
            if (c.profile_id) state.selectedProfileId = c.profile_id;
            if (c.aspect_ratio) state.aspectRatio = c.aspect_ratio;
            if ($('watermark-text') && c.watermark_text) $('watermark-text').value = c.watermark_text;
            renderMultiFolders();
            renderPresetSidebar();
          }
          if (data.progress?.stats) updateFilterCounts(data.progress.stats);
          updatePrimaryActionLabel();
          await loadJobItems(data.job_id);
          showToast(`Wznowiono selekcję: ${rv.title || 'Sesja'}`);
        } catch (err) {
          showToast(err.message);
        }
      });
      wrap.appendChild(btn);
    });
  } catch (_) {}
}

/* --- Kalibracja nowego profilu --- */

$('btn-calibrate').addEventListener('click', async () => {
  const name = $('cal-name').value.trim();
  const refFolder = $('cal-ref-folder').value.trim();
  const rawFolder = $('cal-raw-folder').value.trim() || null;
  if (!name || !refFolder) {
    showToast('Podaj nazwę profilu oraz ścieżkę do folderu z gotowymi zdjęciami.');
    return;
  }
  const btn = $('btn-calibrate');
  btn.disabled = true;
  btn.textContent = 'Analizuję paczkę wzorcową...';
  try {
    const prof = await api('/api/profiles/calibrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, reference_folder: refFolder, raw_pairs_folder: rawFolder }),
    });
    $('cal-name').value = '';
    await loadProfiles();
    selectProfile(prof.id);
    showToast(`Zapisano profil „${prof.name}” — możesz go porównać w Pracowni.`);
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Analizuj paczkę i utwórz profil';
  }
});

/* --- jeżyk Galeria (Cloudflare Workers + R2 + D1) --- */

function extractIsoDate(val) {
  if (!val) return '';
  const m = String(val).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function computeGalleryDaysRemaining(g) {
  if (typeof g?.days_remaining === 'number' && Number.isFinite(g.days_remaining)) {
    return g.days_remaining;
  }
  const expIso = extractIsoDate(g?.expires_at);
  if (!expIso) return null;
  const [y, m, d] = expIso.split('-').map(Number);
  const expUtc = Date.UTC(y, m - 1, d);
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((expUtc - todayUtc) / 86400000);
}

function formatPlRemainingDays(days) {
  if (days === null || days === undefined) {
    return { label: '∞ Bezterminowo', cls: 'days-forever', status: 'active' };
  }
  if (days < 0) {
    const abs = Math.abs(days);
    return {
      label: `Wygasła (${abs} ${abs === 1 ? 'dzień' : 'dni'} temu)`,
      cls: 'days-expired',
      status: 'expired',
    };
  }
  if (days === 0) {
    return { label: '⏳ Wygasa dziś!', cls: 'days-warn', status: 'expiring' };
  }
  const mod10 = days % 10;
  const mod100 = days % 100;
  const verb = days === 1 ? 'Został' : (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'Zostały' : 'Zostało');
  const unit = days === 1 ? 'dzień' : 'dni';
  if (days <= 14) {
    return { label: `⏳ ${verb} ${days} ${unit}`, cls: 'days-warn', status: 'expiring' };
  }
  return { label: `● ${verb} ${days} ${unit}`, cls: 'days-ok', status: 'active' };
}

function formatPlViews(n) {
  const v = Math.max(0, Number(n || 0));
  if (v === 1) return '1 odwiedzina';
  const mod10 = v % 10;
  const mod100 = v % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${v} odwiedziny`;
  return `${v} odwiedzin`;
}

function formatPlDownloads(n) {
  const v = Math.max(0, Number(n || 0));
  if (v === 1) return '1 pobranie';
  const mod10 = v % 10;
  const mod100 = v % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${v} pobrania`;
  return `${v} pobrań`;
}

function formatPlDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (x) => String(x).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function computeGalleryLifespanPct(createdAt, expiresAt, daysLeft) {
  if (daysLeft === null || !expiresAt) return null;
  if (daysLeft < 0) return 0;
  const createdIso = extractIsoDate(createdAt);
  const expIso = extractIsoDate(expiresAt);
  if (!createdIso || !expIso) return null;
  const [cy, cm, cd] = createdIso.split('-').map(Number);
  const [ey, em, ed] = expIso.split('-').map(Number);
  const totalDays = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(cy, cm - 1, cd)) / 86400000);
  if (totalDays <= 0) return daysLeft > 0 ? 100 : 0;
  return Math.max(2, Math.min(100, Math.round((daysLeft / totalDays) * 100)));
}

function switchJgSubTab(tab) {
  state.jgTab = tab;
  document.querySelectorAll('#jg-subnav [data-jg-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.jgTab === tab);
  });
  ['galleries', 'publish', 'site', 'settings'].forEach((t) => {
    const el = $(`jg-panel-${t}`);
    if (el) el.style.display = t === tab ? 'block' : 'none';
  });
  if (tab === 'galleries' && state.jezykGaleriaStatus?.configured) {
    loadJezykGaleriaList();
  }
  if (tab === 'publish') {
    populateGaleriaSessionDropdown();
  }
  if (tab === 'site' && state.jezykGaleriaStatus?.configured) {
    loadJezykSiteProfile();
  }
}

document.querySelectorAll('#jg-subnav [data-jg-tab]').forEach((b) => {
  b.addEventListener('click', () => switchJgSubTab(b.dataset.jgTab));
});

if ($('btn-jg-goto-settings')) {
  $('btn-jg-goto-settings').addEventListener('click', () => switchJgSubTab('settings'));
}

function updateJezykGaleriaUI(st) {
  state.jezykGaleriaStatus = st || {};
  const box = $('jg-status-box');
  const inline = $('jg-inline-status');
  const pill = $('jg-header-pill');
  const unconf = $('jg-unconfigured-banner');

  if ($('jg-endpoint-url') && !document.activeElement?.isSameNode($('jg-endpoint-url'))) {
    $('jg-endpoint-url').value = st?.endpoint_url || '';
  }
  if ($('jg-studio-name') && !document.activeElement?.isSameNode($('jg-studio-name'))) {
    $('jg-studio-name').value = st?.studio_name || 'Moje Studio Fotografia';
  }
  if (typeof st?.default_expiry_days === 'number') {
    if ($('jg-manual-expiry') && !document.activeElement?.isSameNode($('jg-manual-expiry'))) {
      $('jg-manual-expiry').value = String(st.default_expiry_days);
    }
    if ($('jg-default-expiry') && !document.activeElement?.isSameNode($('jg-default-expiry'))) {
      $('jg-default-expiry').value = String(st.default_expiry_days);
    }
  }

  if (st && st.configured) {
    if (box) {
      box.innerHTML = `<strong>Połączono z jeżyk Galeria!</strong> Adres: <code>${escapeHtml(st.endpoint_url)}</code> · Token: <code>${escapeHtml(st.token_masked || 'zapisany')}</code> · Studio: <strong>${escapeHtml(st.studio_name || '')}</strong>`;
    }
    if (inline) inline.textContent = `Połączono z ${st.endpoint_url} — gotowe do publikacji 1 klik!`;
    if (pill) {
      pill.className = 'jg-conn-pill connected';
      pill.textContent = `● Połączono · ${st.endpoint_url.replace(/^https?:\/\//, '')}`;
    }
    if (unconf) unconf.style.display = 'none';
    loadJezykGaleriaList();
  } else {
    if (box) {
      box.innerHTML = 'Wpisz adres swojego Workera <strong>jeżyk Galeria</strong> (np. <code>http://127.0.0.1:8787</code> lokalnie lub <code>https://galeria.twojadomena.pl</code>) oraz <strong>Admin Token</strong>, a następnie kliknij „Zapisz konfigurację”.';
    }
    if (inline) inline.textContent = 'Skonfiguruj adres i Admin Token w zakładce „Galerie & Dysk → Ustawienia”.';
    if (pill) {
      pill.className = 'jg-conn-pill offline';
      pill.textContent = '○ Nie skonfigurowano';
    }
    if (unconf) unconf.style.display = 'block';
    state.jgGalleries = [];
    renderJezykGaleriaList();
  }
  populateGaleriaSessionDropdown();
}

async function populateGaleriaSessionDropdown() {
  const sel = $('jg-manual-session');
  if (!sel) return;
  try {
    const res = await api('/api/studio/sessions');
    const sessions = res.sessions || [];
    const curVal = sel.value;
    sel.innerHTML = '<option value="">Bez powiązania z sesją CRM</option>' +
      sessions.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.primary_date || 'Bez daty')} — ${escapeHtml(s.client_name || 'Sesja')}</option>`).join('');
    if (curVal) sel.value = curVal;
  } catch (_) {}
}

function renderJezykGaleriaList() {
  const wrap = $('jg-galleries-list');
  const kpiWrap = $('jg-kpis');
  const cntBadge = $('jg-tab-count');
  if (!wrap) return;

  const all = state.jgGalleries || [];
  if (cntBadge) cntBadge.textContent = String(all.length);

  let activeCnt = 0;
  let expiringCnt = 0;
  let expiredCnt = 0;
  let totalPhotos = 0;
  let totalViews = 0;
  let totalDownloads = 0;
  const enriched = all.map((g) => {
    const daysLeft = computeGalleryDaysRemaining(g);
    const meta = formatPlRemainingDays(daysLeft);
    const createdIso = extractIsoDate(g.created_at);
    const expIso = extractIsoDate(g.expires_at);
    if (meta.status === 'expired') expiredCnt += 1;
    else {
      activeCnt += 1;
      if (meta.status === 'expiring') expiringCnt += 1;
    }
    totalPhotos += Number(g.photo_count || 0);
    totalViews += Number(g.views_count || 0);
    totalDownloads += Number(g.downloads_count || 0);
    return { g, daysLeft, meta, createdIso, expIso };
  });

  if (kpiWrap) {
    kpiWrap.innerHTML = `
      <div class="kpi-card" style="--stagger-i:0"><span>Aktywne galerie</span><strong style="color:#82d194;">${activeCnt}</strong><small>z ${all.length} wygenerowanych</small></div>
      <div class="kpi-card" style="--stagger-i:1"><span>Wygasają ≤ 14 dni</span><strong style="color:${expiringCnt > 0 ? '#ecc06d' : 'var(--text-main)'};">${expiringCnt}</strong><small>wymagają uwagi lub przedłużenia</small></div>
      <div class="kpi-card" style="--stagger-i:2"><span>Wygasłe</span><strong style="color:${expiredCnt > 0 ? '#e48478' : 'var(--text-main)'};">${expiredCnt}</strong><small>możesz przedłużyć lub usunąć</small></div>
      <div class="kpi-card" style="--stagger-i:3"><span>Zdjęć online</span><strong>${totalPhotos.toLocaleString('pl-PL')}</strong><small>👁 ${totalViews.toLocaleString('pl-PL')} odwiedzin · ↓ ${totalDownloads.toLocaleString('pl-PL')} pobrań</small></div>
    `;
  }

  if (!state.jezykGaleriaStatus?.configured) {
    wrap.innerHTML = '<div class="info-note">Po skonfigurowaniu połączenia zobaczysz tutaj wszystkie wygenerowane galerie z datą utworzenia i odliczaniem dni.</div>';
    return;
  }

  if (!enriched.length) {
    wrap.innerHTML = '<div class="info-note">Brak wygenerowanych galerii. Kliknij zakładkę <strong>+ Opublikuj folder</strong> powyżej albo zaznacz „Opublikuj w jeżyk Galeria” w Pracowni!</div>';
    return;
  }

  const q = (state.jgSearch || '').trim().toLowerCase();
  let filtered = enriched.filter(({ g, meta }) => {
    if (state.jgFilter === 'active' && meta.status === 'expired') return false;
    if (state.jgFilter === 'expiring' && meta.status !== 'expiring') return false;
    if (state.jgFilter === 'expired' && meta.status !== 'expired') return false;
    if (q) {
      const hay = `${g.title || ''} ${g.slug || ''} ${g.access_code || ''} ${g.location || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.jgSort === 'expiring') {
    filtered.sort((a, b) => {
      const da = a.daysLeft === null ? 999999 : a.daysLeft;
      const db = b.daysLeft === null ? 999999 : b.daysLeft;
      return da - db;
    });
  } else if (state.jgSort === 'title') {
    filtered.sort((a, b) => String(a.g.title || '').localeCompare(String(b.g.title || ''), 'pl'));
  } else {
    filtered.sort((a, b) => String(b.g.created_at || b.g.updated_at || '').localeCompare(String(a.g.created_at || a.g.updated_at || '')));
  }

  if (!filtered.length) {
    wrap.innerHTML = '<div class="info-note">Brak galerii pasujących do wybranego filtra lub wyszukiwania.</div>';
    return;
  }

  wrap.innerHTML = filtered.map(({ g, daysLeft, meta, createdIso, expIso }) => {
    const createdStr = createdIso ? formatPlDate(createdIso) : '—';
    const expStr = expIso ? formatPlDate(expIso) : 'Bezterminowo';
    const lifePct = computeGalleryLifespanPct(g.created_at, g.expires_at, daysLeft);
    const barCls = meta.status === 'expired' ? 'danger' : (meta.status === 'expiring' ? 'warn' : '');
    const rowCls = meta.status === 'expired' ? ' is-expired' : (meta.status === 'expiring' ? ' is-expiring' : '');
    const pwPill = g.has_password ? '<span class="jg-pill subtle" title="Galeria zabezpieczona hasłem dla klienta">🔑 Hasło</span>' : '';
    const favCount = Number(g.selected_count || 0);
    const views = Number(g.views_count || 0);
    const downloads = Number(g.downloads_count || 0);
    const viewTitle = g.last_viewed_at ? `Ostatnia wizyta: ${formatPlDateTime(g.last_viewed_at)}` : 'Brak wizyt klientów';
    const dlTitle = g.last_downloaded_at ? `Ostatnie pobranie: ${formatPlDateTime(g.last_downloaded_at)}` : 'Brak pobrań';

    return `<div class="jg-gal-row${rowCls}" data-slug="${escapeHtml(g.slug)}">
      <div class="jg-gal-meta">
        <div class="jg-gal-title">
          <a href="${escapeHtml(g.public_url)}" target="_blank" rel="noopener">${escapeHtml(g.title)}</a>
          <span class="jg-pill ${meta.cls}">${escapeHtml(meta.label)}</span>
          ${pwPill}
        </div>
        <div class="jg-gal-dates">
          <span>Wygenerowano: <strong>${escapeHtml(createdStr)}</strong></span>
          <span>·</span>
          <span>Ważna do: <strong>${escapeHtml(expStr)}</strong></span>
        </div>
        ${lifePct !== null ? `<div class="jg-life-bar" title="Pozostały czas trwania galerii (${lifePct}%)"><div class="jg-life-fill ${barCls}" style="width:${lifePct}%"></div></div>` : ''}
        <div class="jg-gal-sub">
          ${Number(g.photo_count || 0)} zdjęć · ♥ ${favCount} ulubionych · <span title="${escapeHtml(viewTitle)}">👁 ${escapeHtml(formatPlViews(views))}</span> · <span title="${escapeHtml(dlTitle)}">↓ ${escapeHtml(formatPlDownloads(downloads))}</span>${g.event_date ? ` · Data sesji: ${escapeHtml(formatPlDate(extractIsoDate(g.event_date)) || g.event_date)}` : ''}
        </div>
      </div>
      <div class="jg-gal-actions">
        <a class="btn btn-xs" href="${escapeHtml(g.public_url)}" target="_blank" rel="noopener">Otwórz ↗</a>
        <button class="btn btn-xs" type="button" data-jg-copy="${escapeHtml(g.public_url)}">Kopiuj link</button>
        <button class="btn btn-xs" type="button" data-jg-cover="${escapeHtml(g.slug)}">🖼 Okładka</button>
        <button class="btn btn-xs" type="button" data-jg-expiry="${escapeHtml(g.slug)}">📅 Ważność</button>
        <button class="btn btn-xs btn-accent" type="button" data-jg-pull="${escapeHtml(g.slug)}" data-ses-id="${escapeHtml(g.studio_session_id || '')}">♥ Wybory</button>
        <button class="btn btn-xs btn-danger" type="button" data-jg-del="${escapeHtml(g.slug)}">Usuń</button>
      </div>
    </div>`;
  }).join('');
}

async function loadJezykGaleriaList() {
  const wrap = $('jg-galleries-list');
  const pill = $('jg-header-pill');
  if (!wrap || !state.jezykGaleriaStatus?.configured) return;
  try {
    const res = await api('/api/galeria/galleries');
    state.jgGalleries = res.galleries || [];
    if (pill && state.jezykGaleriaStatus?.endpoint_url) {
      pill.className = 'jg-conn-pill connected';
      pill.textContent = `● Połączono · ${state.jezykGaleriaStatus.endpoint_url.replace(/^https?:\/\//, '')}`;
    }
    renderJezykGaleriaList();
  } catch (err) {
    if (pill) {
      pill.className = 'jg-conn-pill offline';
      pill.textContent = '○ Brak odpowiedzi serwera galerii';
    }
    wrap.innerHTML = `<div class="info-note">Nie udało się pobrać listy galerii: ${escapeHtml(err.message)}</div>`;
  }
}

document.querySelectorAll('#jg-filter-pills [data-jg-filter]').forEach((b) => {
  b.addEventListener('click', () => {
    state.jgFilter = b.dataset.jgFilter || 'all';
    document.querySelectorAll('#jg-filter-pills [data-jg-filter]').forEach((x) => {
      x.classList.toggle('active', x === b);
    });
    renderJezykGaleriaList();
  });
});

if ($('jg-search')) {
  $('jg-search').addEventListener('input', (e) => {
    state.jgSearch = e.target.value || '';
    renderJezykGaleriaList();
  });
}

if ($('jg-sort')) {
  $('jg-sort').addEventListener('change', (e) => {
    state.jgSort = e.target.value || 'newest';
    renderJezykGaleriaList();
  });
}

function addDaysToIsoDate(baseIso, addDays) {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let baseUtc = todayUtc;
  if (baseIso && /^\d{4}-\d{2}-\d{2}$/.test(baseIso)) {
    const [y, m, d] = baseIso.split('-').map(Number);
    const parsed = Date.UTC(y, m - 1, d);
    if (parsed > todayUtc) baseUtc = parsed;
  }
  const target = new Date(baseUtc + addDays * 86400000);
  return target.toISOString().slice(0, 10);
}

function updateJgExpiryModalPreview() {
  const prev = $('jg-exp-preview');
  const inp = $('jg-exp-date-input');
  if (!prev || !inp) return;
  const val = (inp.value || '').trim();
  if (!val) {
    prev.innerHTML = 'Po zapisaniu: <span class="jg-pill days-forever">∞ Bezterminowo</span>';
    return;
  }
  const iso = extractIsoDate(val);
  if (!iso) {
    prev.textContent = 'Wybierz poprawną datę lub zostaw puste (bezterminowo).';
    return;
  }
  const days = computeGalleryDaysRemaining({ expires_at: iso });
  const meta = formatPlRemainingDays(days);
  prev.innerHTML = `Po zapisaniu: <strong>${escapeHtml(formatPlDate(iso))}</strong> <span class="jg-pill ${meta.cls}">${escapeHtml(meta.label)}</span>`;
}

function openJgExpiryModal(slug) {
  const g = (state.jgGalleries || []).find((x) => x.slug === slug);
  if (!g) return;
  state.jgEditingExpirySlug = slug;
  const createdIso = extractIsoDate(g.created_at);
  const expIso = extractIsoDate(g.expires_at);
  const daysLeft = computeGalleryDaysRemaining(g);
  const meta = formatPlRemainingDays(daysLeft);
  if ($('jg-exp-modal-title')) $('jg-exp-modal-title').textContent = `Ważność galerii — ${g.title}`;
  if ($('jg-exp-modal-info')) {
    $('jg-exp-modal-info').innerHTML = `Wygenerowano: <strong>${escapeHtml(createdIso ? formatPlDate(createdIso) : '—')}</strong> · Obecnie: <strong>${escapeHtml(expIso ? formatPlDate(expIso) : 'Bezterminowo')}</strong> (${escapeHtml(meta.label)})`;
  }
  if ($('jg-exp-date-input')) $('jg-exp-date-input').value = expIso || '';
  updateJgExpiryModalPreview();
  if ($('jg-expiry-modal-backdrop')) $('jg-expiry-modal-backdrop').style.display = 'flex';
}

function closeJgExpiryModal() {
  state.jgEditingExpirySlug = null;
  if ($('jg-expiry-modal-backdrop')) $('jg-expiry-modal-backdrop').style.display = 'none';
}

async function saveJgExpiryDate(nextDateStr) {
  const slug = state.jgEditingExpirySlug;
  if (!slug) return;
  const saveBtn = $('btn-jg-exp-save');
  if (saveBtn) saveBtn.disabled = true;
  try {
    await api(`/api/galeria/galleries/${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expires_at: (nextDateStr || '').trim() }),
    });
    closeJgExpiryModal();
    showToast(nextDateStr ? `Zaktualizowano ważność galerii do ${formatPlDate(nextDateStr)}.` : 'Ustawiono galerię jako bezterminową.');
    loadJezykGaleriaList();
  } catch (err) {
    showToast(err.message);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

if ($('btn-jg-exp-close')) $('btn-jg-exp-close').addEventListener('click', closeJgExpiryModal);
if ($('btn-jg-exp-cancel')) $('btn-jg-exp-cancel').addEventListener('click', closeJgExpiryModal);
if ($('jg-expiry-modal-backdrop')) {
  $('jg-expiry-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('jg-expiry-modal-backdrop')) closeJgExpiryModal();
  });
}
if ($('jg-exp-date-input')) {
  $('jg-exp-date-input').addEventListener('input', updateJgExpiryModalPreview);
  $('jg-exp-date-input').addEventListener('change', updateJgExpiryModalPreview);
}
if ($('jg-exp-presets')) {
  $('jg-exp-presets').addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-exp-add]');
    if (addBtn) {
      const days = Number(addBtn.dataset.expAdd || 0);
      const curVal = $('jg-exp-date-input')?.value || '';
      const nextIso = addDaysToIsoDate(curVal, days);
      if ($('jg-exp-date-input')) $('jg-exp-date-input').value = nextIso;
      updateJgExpiryModalPreview();
      return;
    }
    const clrBtn = e.target.closest('[data-exp-clear]');
    if (clrBtn) {
      if ($('jg-exp-date-input')) $('jg-exp-date-input').value = '';
      updateJgExpiryModalPreview();
    }
  });
}
if ($('btn-jg-exp-save')) {
  $('btn-jg-exp-save').addEventListener('click', () => {
    saveJgExpiryDate($('jg-exp-date-input')?.value || '');
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.jgEditingExpirySlug && $('jg-expiry-modal-backdrop')?.style.display === 'flex') {
    e.preventDefault();
    closeJgExpiryModal();
  }
  if (e.key === 'Escape' && state.jgEditingCoverSlug && $('jg-cover-modal-backdrop')?.style.display === 'flex') {
    e.preventDefault();
    closeJgCoverModal();
  }
});

async function openJgCoverModal(slug) {
  const g = (state.jgGalleries || []).find((x) => x.slug === slug);
  state.jgEditingCoverSlug = slug;
  const modal = $('jg-cover-modal-backdrop');
  const titleEl = $('jg-cover-modal-title');
  const grid = $('jg-cover-grid');
  if (titleEl) titleEl.textContent = `Wybierz okładkę galerii — ${g?.title || slug}`;
  if (grid) grid.innerHTML = '<div class="info-note">Wczytywanie miniatur z galerii...</div>';
  if (modal) modal.style.display = 'flex';
  try {
    const detail = await api(`/api/galeria/galleries/${encodeURIComponent(slug)}/detail`);
    const photos = detail.photos || [];
    if (!grid) return;
    if (!photos.length) {
      grid.innerHTML = '<div class="info-note">Ta galeria nie ma jeszcze żadnych zdjęć.</div>';
      return;
    }
    grid.innerHTML = photos.map((p) => {
      const thumbUrl = `/api/galeria/galleries/${encodeURIComponent(slug)}/photos/${encodeURIComponent(p.id)}/thumb`;
      const dlCnt = Number(p.downloads_count || 0);
      const label = dlCnt > 0 ? `${p.filename} · ↓${dlCnt}` : p.filename;
      return `<button type="button" class="jg-cover-tile${p.is_cover ? ' is-cover' : ''}" data-cover-pid="${escapeHtml(p.id)}" data-cover-fn="${escapeHtml(p.filename)}">
        <img src="${thumbUrl}" alt="${escapeHtml(p.filename)}" loading="lazy" />
        ${p.is_cover ? '<span class="jg-cover-badge">★ Okładka</span>' : ''}
        <span class="jg-cover-name">${escapeHtml(label)}</span>
      </button>`;
    }).join('');
  } catch (err) {
    if (grid) grid.innerHTML = `<div class="info-note">Nie udało się wczytać zdjęć: ${escapeHtml(err.message)}</div>`;
  }
}

function closeJgCoverModal() {
  state.jgEditingCoverSlug = null;
  if ($('jg-cover-modal-backdrop')) $('jg-cover-modal-backdrop').style.display = 'none';
}

if ($('btn-jg-cover-close')) $('btn-jg-cover-close').addEventListener('click', closeJgCoverModal);
if ($('btn-jg-cover-cancel')) $('btn-jg-cover-cancel').addEventListener('click', closeJgCoverModal);
if ($('jg-cover-modal-backdrop')) {
  $('jg-cover-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('jg-cover-modal-backdrop')) closeJgCoverModal();
  });
}
if ($('jg-cover-grid')) {
  $('jg-cover-grid').addEventListener('click', async (e) => {
    const tile = e.target.closest('[data-cover-pid]');
    if (!tile || !state.jgEditingCoverSlug) return;
    const slug = state.jgEditingCoverSlug;
    const pid = tile.dataset.coverPid;
    const fn = tile.dataset.coverFn || pid;
    tile.disabled = true;
    try {
      await api(`/api/galeria/galleries/${encodeURIComponent(slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cover_photo_id: pid }),
      });
      document.querySelectorAll('#jg-cover-grid .jg-cover-tile').forEach((t) => {
        const isMe = t.dataset.coverPid === pid;
        t.classList.toggle('is-cover', isMe);
        const oldBadge = t.querySelector('.jg-cover-badge');
        if (oldBadge) oldBadge.remove();
        if (isMe) {
          const b = document.createElement('span');
          b.className = 'jg-cover-badge';
          b.textContent = '★ Okładka';
          t.appendChild(b);
        }
      });
      showToast(`Ustawiono nową okładkę galerii: ${fn}`);
      closeJgCoverModal();
      loadJezykGaleriaList();
    } catch (err) {
      showToast(err.message);
      tile.disabled = false;
    }
  });
}

function resolveSiteAssetPreviewSrc(rawUrl) {
  const raw = (rawUrl || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return '';
  const ep = (state.jezykGaleriaStatus?.endpoint_url || '').replace(/\/+$/, '');
  return `${ep}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

function renderSiteHeroPreview(heroUrl) {
  const wrap = $('jg-site-hero-preview');
  if (!wrap) return;
  const fullSrc = resolveSiteAssetPreviewSrc(heroUrl);
  if (!fullSrc) {
    wrap.innerHTML = '<div class="jg-hero-empty">Brak zdjęcia startowego — wgraj zdjęcie poziome z dysku</div>';
    return;
  }
  wrap.innerHTML = `<img src="${escapeHtml(fullSrc)}" alt="Podgląd zdjęcia startowego Hero" />`;
}

function renderSiteLogoPreview(previewId, logoUrl, altLabel) {
  const wrap = $(previewId);
  if (!wrap) return;
  const fullSrc = resolveSiteAssetPreviewSrc(logoUrl);
  if (!fullSrc) {
    wrap.innerHTML = '<div class="jg-logo-empty">Brak — wyświetla monogram i nazwę studia</div>';
    return;
  }
  const img = document.createElement('img');
  img.src = fullSrc;
  img.alt = altLabel;
  img.addEventListener('error', () => {
    wrap.innerHTML = '<div class="jg-logo-empty">Nie udało się wczytać podglądu — sprawdź adres lub wgraj PNG</div>';
  }, { once: true });
  wrap.innerHTML = '';
  wrap.appendChild(img);
}

async function loadJezykSiteProfile() {
  const statusEl = $('jg-site-status');
  if (statusEl) statusEl.textContent = 'Wczytywanie...';
  try {
    const p = await api('/api/galeria/profile');
    if ($('jg-site-hero-url')) $('jg-site-hero-url').value = p.hero_photo_url || '';
    if ($('jg-site-logo-light-url')) $('jg-site-logo-light-url').value = p.logo_light_url || '';
    if ($('jg-site-logo-dark-url')) $('jg-site-logo-dark-url').value = p.logo_dark_url || '';
    if ($('jg-site-name')) $('jg-site-name').value = p.studio_name || '';
    if ($('jg-site-initial')) $('jg-site-initial').value = p.brand_initial || '';
    if ($('jg-site-tagline')) $('jg-site-tagline').value = p.tagline || '';
    if ($('jg-site-location')) $('jg-site-location').value = p.location || '';
    if ($('jg-site-phone')) $('jg-site-phone').value = p.phone || '';
    if ($('jg-site-email')) $('jg-site-email').value = p.email || '';
    if ($('jg-site-instagram')) $('jg-site-instagram').value = p.instagram || '';
    if ($('jg-site-facebook')) $('jg-site-facebook').value = p.facebook_url || '';
    if ($('jg-site-bio')) $('jg-site-bio').value = p.bio || '';
    renderSiteHeroPreview(p.hero_photo_url || '');
    renderSiteLogoPreview('jg-site-logo-light-preview', p.logo_light_url || '', 'Podgląd logo jasnego');
    renderSiteLogoPreview('jg-site-logo-dark-preview', p.logo_dark_url || '', 'Podgląd logo ciemnego');
    if (statusEl) statusEl.textContent = 'Wczytano dane strony.';
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
  }
}

if ($('jg-site-hero-url')) {
  $('jg-site-hero-url').addEventListener('change', (e) => renderSiteHeroPreview(e.target.value));
}

function bindSiteLogoUploader({ inputId, fileId, btnId, clearBtnId, previewId, slot, field, label }) {
  const urlInput = $(inputId);
  const fileInput = $(fileId);
  const btn = $(btnId);
  const clearBtn = clearBtnId ? $(clearBtnId) : null;
  if (urlInput) {
    const syncPreview = (e) => renderSiteLogoPreview(previewId, e.target.value, label);
    urlInput.addEventListener('change', syncPreview);
    urlInput.addEventListener('input', syncPreview);
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      const statusEl = $('jg-site-status');
      clearBtn.disabled = true;
      try {
        if (urlInput) urlInput.value = '';
        renderSiteLogoPreview(previewId, '', label);
        await api('/api/galeria/profile', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [field]: '' }),
        });
        if (statusEl) statusEl.textContent = `${label} usunięte — przywrócono monogram.`;
        showToast(`Usunięto ${label.toLowerCase()} ze strony wizytówkowej.`);
      } catch (err) {
        if (statusEl) statusEl.textContent = err.message;
        showToast(err.message);
      } finally {
        clearBtn.disabled = false;
      }
    });
  }
  if (!btn || !fileInput) return;
  btn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = $('jg-site-status');
    btn.disabled = true;
    btn.textContent = 'Wgrywanie...';
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('max_dim', '1400');
      const res = await fetch(`/api/galeria/site-assets/${encodeURIComponent(slot)}`, { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || data.error || `Błąd uploadu (HTTP ${res.status})`);
      if (urlInput) urlInput.value = data.url;
      renderSiteLogoPreview(previewId, data.url, label);
      await api('/api/galeria/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: data.url }),
      });
      if (statusEl) statusEl.textContent = `${label} wgrane i zapisane!`;
      showToast(`Zaktualizowano ${label.toLowerCase()} na stronie wizytówkowej!`);
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message;
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Wgraj PNG';
      e.target.value = '';
    }
  });
}

bindSiteLogoUploader({
  inputId: 'jg-site-logo-light-url',
  fileId: 'jg-site-logo-light-file',
  btnId: 'btn-jg-site-upload-logo-light',
  clearBtnId: 'btn-jg-site-clear-logo-light',
  previewId: 'jg-site-logo-light-preview',
  slot: 'logo-light',
  field: 'logo_light_url',
  label: 'Logo jasne',
});
bindSiteLogoUploader({
  inputId: 'jg-site-logo-dark-url',
  fileId: 'jg-site-logo-dark-file',
  btnId: 'btn-jg-site-upload-logo-dark',
  clearBtnId: 'btn-jg-site-clear-logo-dark',
  previewId: 'jg-site-logo-dark-preview',
  slot: 'logo-dark',
  field: 'logo_dark_url',
  label: 'Logo ciemne',
});
if ($('btn-jg-site-upload-hero') && $('jg-site-hero-file')) {
  $('btn-jg-site-upload-hero').addEventListener('click', () => $('jg-site-hero-file').click());
  $('jg-site-hero-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const btn = $('btn-jg-site-upload-hero');
    const statusEl = $('jg-site-status');
    btn.disabled = true;
    btn.textContent = 'Wgrywanie Hero...';
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('max_dim', '2400');
      const res = await fetch('/api/galeria/site-assets/hero', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || data.error || 'Błąd uploadu');
      if ($('jg-site-hero-url')) $('jg-site-hero-url').value = data.url;
      renderSiteHeroPreview(data.url);
      await api('/api/galeria/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hero_photo_url: data.url }),
      });
      if (statusEl) statusEl.textContent = 'Zdjęcie startowe (Hero) wgrane i zapisane!';
      showToast('Zaktualizowano zdjęcie startowe (Hero) na stronie wizytówkowej!');
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message;
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Wgraj zdjęcie startowe (Hero) z dysku';
      e.target.value = '';
    }
  });
}
if ($('btn-jg-site-save')) {
  $('btn-jg-site-save').addEventListener('click', async () => {
    const btn = $('btn-jg-site-save');
    const statusEl = $('jg-site-status');
    btn.disabled = true;
    try {
      const payload = {
        hero_photo_url: $('jg-site-hero-url')?.value.trim() || '',
        logo_light_url: $('jg-site-logo-light-url')?.value.trim() || '',
        logo_dark_url: $('jg-site-logo-dark-url')?.value.trim() || '',
        studio_name: $('jg-site-name')?.value.trim() || '',
        brand_initial: $('jg-site-initial')?.value.trim() || '',
        tagline: $('jg-site-tagline')?.value.trim() || '',
        location: $('jg-site-location')?.value.trim() || '',
        phone: $('jg-site-phone')?.value.trim() || '',
        email: $('jg-site-email')?.value.trim() || '',
        instagram: $('jg-site-instagram')?.value.trim() || '',
        facebook_url: $('jg-site-facebook')?.value.trim() || '',
        bio: $('jg-site-bio')?.value.trim() || '',
      };
      await api('/api/galeria/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (statusEl) statusEl.textContent = 'Zapisano na żywo!';
      showToast('Zapisano stronę wizytówkową!');
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message;
      showToast(err.message);
    } finally {
      btn.disabled = false;
    }
  });
}
if ($('btn-jg-site-preview')) {
  $('btn-jg-site-preview').addEventListener('click', () => {
    const ep = (state.jezykGaleriaStatus?.endpoint_url || '').replace(/\/+$/, '');
    if (!ep) {
      showToast('Najpierw skonfiguruj adres jeżyk Galeria w Ustawieniach.');
      return;
    }
    window.open(ep, '_blank', 'noopener');
  });
}

if ($('jg-galleries-list')) {
  $('jg-galleries-list').addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-jg-copy]');
    if (copyBtn) {
      await navigator.clipboard?.writeText(copyBtn.dataset.jgCopy);
      showToast('Skopiowano link do galerii klienta!');
      return;
    }
    const coverBtn = e.target.closest('[data-jg-cover]');
    if (coverBtn) {
      openJgCoverModal(coverBtn.dataset.jgCover);
      return;
    }
    const expBtn = e.target.closest('[data-jg-expiry]');
    if (expBtn) {
      openJgExpiryModal(expBtn.dataset.jgExpiry);
      return;
    }
    const pullBtn = e.target.closest('[data-jg-pull]');
    if (pullBtn) {
      const slug = pullBtn.dataset.jgPull;
      const sesId = pullBtn.dataset.sesId || state.linkedSessionId || null;
      try {
        const res = await api(`/api/galeria/galleries/${encodeURIComponent(slug)}/pull-selections`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sesId,
            job_id: state.activeJobId || null,
            mark_others_rejected: false,
          }),
        });
        const parts = [`Pobrano ${res.selected_count} ulubionych ♥`];
        if (res.session_updated) {
          parts.push('powiązano z Sesje i Finanse');
          if (window.StudioCRM?.refresh) window.StudioCRM.refresh();
        }
        if (res.job_import) {
          parts.push(`zaznaczono ${res.job_import.matched_count} w Pracowni`);
          if (state.activeJobId) loadJobItems(state.activeJobId);
        }
        showToast(parts.join(' · ') + '!');
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const delBtn = e.target.closest('[data-jg-del]');
    if (delBtn) {
      const slug = delBtn.dataset.jgDel;
      if (!window.confirm(`Na pewno usunąć galerię „${slug}” wraz ze zdjęciami z Cloudflare R2?`)) return;
      try {
        await api(`/api/galeria/galleries/${encodeURIComponent(slug)}`, { method: 'DELETE' });
        showToast('Usunięto galerię i zwolniono miejsce w R2.');
        loadJezykGaleriaList();
      } catch (err) {
        showToast(err.message);
      }
    }
  });
}

if ($('btn-jg-toggle-token')) {
  $('btn-jg-toggle-token').addEventListener('click', () => {
    const inp = $('jg-admin-token');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('btn-jg-toggle-token').textContent = show ? 'Ukryj' : 'Pokaż';
  });
}

if ($('btn-jg-save')) {
  $('btn-jg-save').addEventListener('click', async () => {
    try {
      const rawDef = $('jg-default-expiry')?.value ?? $('jg-manual-expiry')?.value;
      const defDays = rawDef === '' || rawDef === undefined ? 180 : Math.max(0, Number(rawDef));
      const st = await api('/api/galeria/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint_url: $('jg-endpoint-url').value.trim(),
          admin_token: $('jg-admin-token').value.trim() || null,
          studio_name: $('jg-studio-name').value.trim() || 'Moje Studio Fotografia',
          default_expiry_days: Number.isFinite(defDays) ? Math.max(0, defDays) : 180,
          default_downloads_enabled: true,
        }),
      });
      $('jg-admin-token').value = '';
      updateJezykGaleriaUI(st);
      showToast('Zapisano konfigurację jeżyk Galeria!');
    } catch (err) {
      showToast(err.message);
    }
  });
}

if ($('btn-jg-test')) {
  $('btn-jg-test').addEventListener('click', async () => {
    const btn = $('btn-jg-test');
    btn.disabled = true;
    btn.textContent = 'Łączenie...';
    try {
      const res = await api('/api/galeria/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint_url: $('jg-endpoint-url').value.trim() || null,
          admin_token: $('jg-admin-token').value.trim() || null,
        }),
      });
      showToast(`Połączono z ${res.studio_name || 'jeżyk Galeria'} (galerie: ${res.galleries_count})!`);
      loadJezykGaleriaList();
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Testuj połączenie';
    }
  });
}

if ($('btn-jg-open-site')) {
  $('btn-jg-open-site').addEventListener('click', () => {
    const ep = ($('jg-endpoint-url')?.value.trim() || state.jezykGaleriaStatus?.endpoint_url || '').replace(/\/+$/, '');
    if (!ep) {
      showToast('Najpierw wpisz adres jeżyk Galeria w zakładce Ustawienia.');
      return;
    }
    window.open(ep, '_blank', 'noopener');
  });
}

if ($('btn-jg-refresh')) {
  $('btn-jg-refresh').addEventListener('click', () => loadJezykGaleriaList());
}

if ($('btn-pick-jg-folder')) {
  $('btn-pick-jg-folder').addEventListener('click', () =>
    pickFolderInto($('jg-manual-folder'), 'Wybierz folder z gotowymi JPG do jeżyk Galeria', false)
  );
}

if ($('btn-jg-upload-now')) {
  $('btn-jg-upload-now').addEventListener('click', async () => {
    const folder = $('jg-manual-folder').value.trim();
    if (!folder) {
      showToast('Wskaż folder z gotowymi plikami JPG.');
      return;
    }
    const btn = $('btn-jg-upload-now');
    btn.disabled = true;
    btn.textContent = 'Publikowanie zdjęć do jeżyk Galeria...';
    const outBox = $('jg-upload-result');
    try {
      const expRaw = $('jg-manual-expiry')?.value;
      const expDays = expRaw === '' || expRaw === undefined ? 180 : Math.max(0, Number(expRaw));
      const res = await api('/api/galeria/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          local_folder: folder,
          gallery_name: $('jg-manual-name').value.trim() || null,
          gallery_password: $('jg-manual-pass').value.trim() || null,
          session_id: $('jg-manual-session').value || null,
          expiry_days: Number.isFinite(expDays) ? expDays : 180,
          downloads_enabled: true,
        }),
      });
      if (outBox) {
        outBox.style.display = 'block';
        outBox.innerHTML = `<strong>Opublikowano!</strong> (${res.uploaded_count} wysłano, ${res.skipped_count} pominięto)<br />Link: <a href="${escapeHtml(res.gallery_url)}" target="_blank" rel="noopener" style="color:var(--accent);">${escapeHtml(res.gallery_url)}</a>${res.password ? ` · Hasło: <code>${escapeHtml(res.password)}</code>` : ''}`;
      }
      showToast(`Opublikowano galerię „${res.title}” (${res.total_count} zdjęć)!`);
      await loadJezykGaleriaList();
      if (res.session_id && window.StudioCRM?.refresh) window.StudioCRM.refresh();
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Opublikuj w jeżyk Galeria (szybki upload równoległy)';
    }
  });
}

/* --- Google Drive --- */

function updateGdriveUI(status) {
  state.gdriveConnected = Boolean(status && status.connected);
  const box = $('gdrive-status-box');
  if (state.gdriveConnected) {
    box.innerHTML = `<strong>Połączono z Dyskiem Google</strong><br />${escapeHtml(status.user_name || '')} (${escapeHtml(status.user_email || '')})`;
    $('btn-gdrive-disconnect').style.display = 'inline-flex';
    loadGdriveFolders();
  } else if (status && status.has_credentials_file) {
    box.innerHTML = 'Klucz <strong>credentials.json</strong> zapisany. Kliknij <strong>Połącz z Dyskiem Google</strong>.';
    $('btn-gdrive-disconnect').style.display = 'none';
  } else {
    box.innerHTML = 'Brak połączenia API. Wgraj <strong>credentials.json</strong> lub wskaż lokalny folder aplikacji Dysk Google.';
    $('btn-gdrive-disconnect').style.display = 'none';
  }
}

async function loadGdriveFolders() {
  try {
    const res = await api('/api/gdrive/folders');
    const sel = $('gdrive-folder-select');
    sel.innerHTML = '';
    res.folders.forEach((f) => {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = f.name;
      sel.appendChild(opt);
    });
  } catch (_) {}
}

$('btn-upload-creds').addEventListener('click', async () => {
  const inp = $('gdrive-creds-input');
  if (!inp.files || !inp.files[0]) return showToast('Wybierz plik credentials.json.');
  const fd = new FormData();
  fd.append('file', inp.files[0]);
  try {
    const res = await api('/api/gdrive/credentials', { method: 'POST', body: fd });
    updateGdriveUI(res.status);
    showToast('Zapisano credentials.json.');
  } catch (err) {
    showToast(err.message);
  }
});

$('btn-gdrive-connect').addEventListener('click', async () => {
  try {
    const st = await api('/api/gdrive/connect', { method: 'POST' });
    updateGdriveUI(st);
    showToast('Połączono z Dyskiem Google!');
  } catch (err) {
    showToast(err.message);
  }
});

$('btn-gdrive-disconnect').addEventListener('click', async () => {
  const st = await api('/api/gdrive/disconnect', { method: 'POST' });
  updateGdriveUI(st);
  showToast('Rozłączono Dysk Google.');
});

/* --- Aktualizacje z GitHub (1 klik + auto-restart, Git lub ZIP) --- */

async function waitForServerAndReload(previousBootId = null, maxAttempts = 30) {
  let sawDown = false;
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, 800));
    try {
      const res = await fetch('/api/system', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (previousBootId && data && data.boot_id) {
          if (data.boot_id !== previousBootId) {
            location.reload();
            return;
          }
          continue;
        }
        if (sawDown || i >= 3) {
          location.reload();
          return;
        }
      }
    } catch (_) {
      sawDown = true;
    }
  }
  showToast('Zaktualizowano — uruchom program ponownie.');
}

function formatPlDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
}

function showUpdateAvailableUI(info) {
  const btn = $('btn-check-update');
  const banner = $('update-banner');
  const bannerTxt = $('update-banner-text');
  if (btn) {
    btn.classList.add('btn-update-ready');
    btn.textContent = info.behind > 1 ? `✦ Dostępna aktualizacja (${info.behind})` : '✦ Dostępna aktualizacja';
    btn.title = `Nowa wersja: ${info.latest_message || info.remote_commit}`;
  }
  if (banner && bannerTxt && !state.updateBannerDismissed) {
    const dt = info.remote_date ? ` (${formatPlDate(info.remote_date)})` : '';
    const msg = info.latest_message ? `: ${info.latest_message}` : '';
    bannerTxt.textContent = `Dostępna aktualizacja programu jeżyk${dt}${msg}`;
    banner.style.display = 'flex';
  }
}

async function checkUpdateInBackground() {
  const btn = $('btn-check-update');
  if (!btn) return;
  try {
    const info = await api('/api/app/check-update');
    if (info && info.update_available) {
      state.pendingUpdate = info;
      showUpdateAvailableUI(info);
    }
  } catch (_) {}
}

async function triggerAppUpdate() {
  const btn = $('btn-check-update');
  const bBtn = $('btn-banner-update');
  if (btn) btn.disabled = true;
  if (bBtn) bBtn.disabled = true;
  try {
    let info = state.pendingUpdate;
    if (!info) {
      if (btn) btn.textContent = 'Sprawdzam...';
      info = await api('/api/app/check-update');
    }
    if (!info || !info.update_available) {
      state.pendingUpdate = null;
      if (btn) {
        btn.classList.remove('btn-update-ready');
        btn.textContent = 'Aktualizuj';
      }
      if ($('update-banner')) $('update-banner').style.display = 'none';
      const verLabel = info && info.current_version ? `v${info.current_version}` : 'v1.0';
      const dateLabel = info && info.release_date ? ` (${formatPlDate(info.release_date)})` : '';
      showToast(
        info && info.error
          ? `Nie udało się sprawdzić: ${info.error}`
          : `Masz najnowszą wersję jeżyk ${verLabel}${dateLabel}!`
      );
      if (btn) btn.disabled = false;
      if (bBtn) bBtn.disabled = false;
      return;
    }

    if (btn) btn.textContent = 'Aktualizuję...';
    if (bBtn) bBtn.textContent = 'Aktualizuję...';
    showToast(`Pobieram aktualizację (${info.remote_commit || 'main'})...`);
    const up = await api('/api/app/update', { method: 'POST' });
    state.pendingUpdate = null;
    if (btn) btn.classList.remove('btn-update-ready');
    if ($('update-banner')) $('update-banner').style.display = 'none';
    if (up.restarting) {
      showToast(`Zaktualizowano do ${up.commit || 'najnowszej wersji'}! Restartuję jeżyk...`);
      await waitForServerAndReload(up.boot_id || null);
    } else {
      showToast(`Zaktualizowano do ${up.commit || 'najnowszej wersji'}!`);
      if (btn) {
        btn.textContent = 'Aktualizuj';
        btn.disabled = false;
      }
      if (bBtn) {
        bBtn.textContent = 'Zainstaluj teraz';
        bBtn.disabled = false;
      }
    }
  } catch (err) {
    showToast(err.message);
    if (btn) {
      btn.textContent = 'Aktualizuj';
      btn.disabled = false;
    }
    if (bBtn) {
      bBtn.textContent = 'Zainstaluj teraz';
      bBtn.disabled = false;
    }
  }
}

if ($('btn-check-update')) {
  $('btn-check-update').addEventListener('click', triggerAppUpdate);
}
if ($('btn-banner-update')) {
  $('btn-banner-update').addEventListener('click', triggerAppUpdate);
}
if ($('btn-banner-dismiss')) {
  $('btn-banner-dismiss').addEventListener('click', () => {
    state.updateBannerDismissed = true;
    if ($('update-banner')) $('update-banner').style.display = 'none';
  });
}

/* --- Inicjalizacja aplikacji --- */

async function loadProfiles() {
  state.profiles = await api('/api/profiles');
  if (!state.profiles.some((p) => p.id === state.selectedProfileId) && state.profiles.length) {
    state.selectedProfileId = state.profiles[0].id;
  }
  renderPresetSidebar();
  renderProfilesPage();
}

async function initApp() {
  try {
    loadSavedSettings();
    renderRecentFolders();
    const [sys] = await Promise.all([api('/api/system'), loadProfiles()]);
    $('compute-device').textContent = sys.compute_device;
    const pill = $('app-version-pill');
    if (pill && sys.version) {
      const dt = sys.release_date ? ` · ${formatPlDate(sys.release_date)}` : '';
      const sha = sys.commit_sha ? ` · #${sys.commit_sha}` : '';
      pill.textContent = `v${sys.version}${dt}`;
      pill.title = `jeżyk v${sys.version}${dt}${sha}`;
    }
    state.demoSamplePath = sys.demo_sample_path || null;
    updateGdriveUI(sys.gdrive);
    updateJezykGaleriaUI(sys.jezyk_galeria);
    applySplitUI();
    updateNavIndicator();
    renderFilmstrip();
    renderCurrentLoupe();
    loadSavedReviews();
    checkUpdateInBackground();
    setInterval(checkUpdateInBackground, 15 * 60 * 1000);
  } catch (err) {
    console.error(err);
  }
}

initApp();
