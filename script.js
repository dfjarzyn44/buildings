const PIXELS_PER_METER = 10;
const MIN_SCREEN_PADDING = 55;

const CANVAS_TOP_MARGIN = 0.20;
const EMPTY_CANVAS_HEIGHT = 450;
const STAGE_BORDER = 12;

let buildingsData = [];
let currentZoom = 1;
let panX = 0;
let panY = 0;

let isFullscreen = false;
let ticking = false;
let isExporting = false;

let stageDim = {
  wrapperW: 0,
  wrapperH: 0,
  stageW: 0,
  stageH: 0
};

let addedBuildings = new Set();
let singleBuildingLayoutActive = false;


/* BUILDING DIMENSIONS */

function getBuildingHeight(img) {
  if (!img) return 0;

  const scale = Number(img.dataset.scale || 1);

  return img.offsetHeight ||
    ((img.naturalHeight || 0) * scale);
}

function getMaxBuildingHeight() {
  const images = Array.from(
    document.querySelectorAll('#stage .building-item img')
  );

  return Math.max(0, ...images.map(getBuildingHeight));
}


/* DYNAMIC PADDING */

function updateDynamicPadding() {
  const stage = document.getElementById('stage');
  if (!stage) return;

  const zoom = Math.max(currentZoom, 0.001);

  stage.style.paddingLeft =
    `${Math.round(55 / zoom)}px`;

  stage.style.paddingRight =
    `${Math.round(10 / zoom)}px`;
}



/* URL STATE */

function syncUrlState() {
  const params = new URLSearchParams(window.location.search);
  ['buildings', 'lang', 'grid', 'units', 'table'].forEach(key => params.delete(key));
  const language = document.documentElement.lang?.trim().toLowerCase() || 'en';
  if (language !== 'en') params.set('lang', language);
  const gridCheckbox = document.getElementById('showGridCheckbox');
  if (gridCheckbox && !gridCheckbox.checked) params.set('grid', '0');
  const selectedUnit = document.querySelector('input[name="gridUnit"]:checked')?.value || 'metric';
  if (selectedUnit === 'imperial') params.set('units', 'imperial');
  const detailsCheckbox = document.getElementById('showDetailsCheckbox');
  if (detailsCheckbox?.checked) params.set('table', '1');
  if (addedBuildings.size) params.set('buildings', Array.from(addedBuildings).join(','));
  const query = params.toString();
  const newUrl = query
    ? `${window.location.pathname}?${query}${window.location.hash}`
    : `${window.location.pathname}${window.location.hash}`;
  window.history.replaceState({}, '', newUrl);
}

function applyUrlSettings() {
  const params = new URLSearchParams(window.location.search);
  const language = params.get('lang') || 'en';
  document.documentElement.lang = language;
  const gridCheckbox = document.getElementById('showGridCheckbox');
  if (gridCheckbox) gridCheckbox.checked = params.get('grid') !== '0';
  const selectedUnit = params.get('units') === 'imperial' ? 'imperial' : 'metric';
  document.querySelectorAll('input[name="gridUnit"]').forEach(radio => {
    radio.checked = radio.value === selectedUnit;
  });
  const detailsCheckbox = document.getElementById('showDetailsCheckbox');
  if (detailsCheckbox) detailsCheckbox.checked = params.get('table') === '1';
  toggleGridControls();
  renderComparisonTable();
}

function restoreBuildingsFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const requestedIds = (params.get('buildings') || '').split(',').map(id => id.trim()).filter(Boolean);
  document.querySelectorAll('#stage .building-item').forEach(item => item.remove());
  addedBuildings.clear();
  requestedIds.forEach(id => {
    const building = buildingsData.find(item => item.id === id);
    if (building && !addedBuildings.has(building.id)) addToStage(building, false);
  });
  filterData();
  renderComparisonTable();
  fitToStage();
}

function restoreStateFromUrl() {
  applyUrlSettings();
  restoreBuildingsFromUrl();
}


/* LOAD JSON */

async function loadData() {
  try {
    const response = await fetch('budynki.json');

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    buildingsData = await response.json();

    populateCategoryFilter();
    applyUrlSettings();
    initInteractions();
    restoreBuildingsFromUrl();
    filterData();
    renderComparisonTable();
    fitToStage();

  } catch (e) {
    console.error('JSON loading error:', e);
  }
}


/* DIMENSIONS CACHE */

function updateDimensionsCache() {
  const wrapper = document.getElementById('stageWrapper');
  const stage = document.getElementById('stage');

  stageDim.wrapperW = wrapper.clientWidth || 1;
  stageDim.wrapperH = wrapper.clientHeight || 1;
  stageDim.stageW = stage.scrollWidth || 1;
  stageDim.stageH = stage.offsetHeight || 1;
}


/* BUILDING UI AND GRID LABELS */

function updateBuildingUI() {
  const inverseScale = 1 / Math.max(currentZoom, 0.001);

  document.querySelectorAll('.grid-label').forEach(label => {
    label.style.transform = `scale(${inverseScale})`;
  });

  const items = Array.from(
    document.querySelectorAll('#stage .building-item')
  );

  items.forEach(item => {
    const img = item.querySelector('img');

    if (!img) return;

    const height = getBuildingHeight(img);
    const halfMargin = Math.round((height * 0.15) / 2);

    item.style.marginLeft = `${halfMargin}px`;
    item.style.marginRight = `${halfMargin}px`;
  });
}


/* FULLSCREEN */

function toggleFullscreen() {
  const wrapper = document.getElementById('stageWrapper');
  const btn = document.getElementById('toggleFsBtn');

  isFullscreen = !isFullscreen;

  wrapper.classList.toggle('fullscreen', isFullscreen);
  document.body.classList.toggle('no-scroll', isFullscreen);

  if (btn) {
    btn.innerText = isFullscreen
      ? 'Exit Canvas'
      : 'Open Interactive Canvas';
  }

  if (isFullscreen) {
    wrapper.style.height = '';
  }

  requestAnimationFrame(() => fitToStage());
}


/* AUTOMATIC CANVAS HEIGHT */

function updateStageHeight() {
  const stage = document.getElementById('stage');

  const maxHeight = getMaxBuildingHeight();

  const count = stage.querySelectorAll(
    '.building-item'
  ).length;

  if (!count || !maxHeight || (count === 1 && !isFullscreen)) {
    stage.style.height = EMPTY_CANVAS_HEIGHT + 'px';

  } else {
    const targetHeight =
      maxHeight * (1 + CANVAS_TOP_MARGIN);

    stage.style.height =
      Math.ceil(targetHeight + STAGE_BORDER) + 'px';
  }

  renderHeightGrid();
}


/* PAN LIMITS */

function clampPan() {
  if (!isFullscreen) {
    panX = 0;
    panY = 0;
    return;
  }

  const {
    wrapperW,
    wrapperH,
    stageW,
    stageH
  } = stageDim;

  const scaledH = stageH * currentZoom;
  const scaledW = stageW * currentZoom;

  if (scaledH <= wrapperH) {
    panY = wrapperH - scaledH;
  } else {
    panY = Math.min(
      0,
      Math.max(wrapperH - scaledH, panY)
    );
  }

  if (scaledW > wrapperW) {
    panX = Math.min(
      0,
      Math.max(wrapperW - scaledW, panX)
    );
  } else {
    panX = 0;
  }
}


/* APPLY TRANSFORM */

function applyTransform() {
  if (ticking) return;

  ticking = true;

  requestAnimationFrame(() => {
    updateDynamicPadding();
    updateDimensionsCache();
    clampPan();

    const zoomValue = document.getElementById('zoomVal');

    if (zoomValue) {
      zoomValue.innerText =
        `${Math.round(currentZoom * 100)}%`;
    }

    document.getElementById('stage').style.transform =
      `translate3d(${panX}px, ${panY}px, 0) scale(${currentZoom})`;

    updateBuildingUI();
    renderHeightGrid();

    ticking = false;
  });
}


/* FIT CANVAS TO BUILDINGS */

function fitToStage() {
  const stage = document.getElementById('stage');
  const wrapper = document.getElementById('stageWrapper');

  if (!stage || !wrapper) return;

  const items = stage.querySelectorAll('.building-item');

  if (!isFullscreen) {
    wrapper.style.height = EMPTY_CANVAS_HEIGHT + 'px';
  }

  if (!items.length) {
    if (singleBuildingLayoutActive) {
      stage.style.justifyContent = '';
      singleBuildingLayoutActive = false;
    }

    currentZoom = 1;

    updateDynamicPadding();
    updateStageHeight();

    panX = 0;
    panY = 0;

    applyTransform();
    return;
  }

  /* SINGLE BUILDING: FIXED CANVAS, ALL DEVICES */

  if (items.length === 1 && !isFullscreen) {
    const item = items[0];
    const img = item.querySelector('img');

    if (!img || !img.naturalHeight || !img.naturalWidth) return;

    singleBuildingLayoutActive = true;
    stage.style.justifyContent = 'center';
    stage.style.height = EMPTY_CANVAS_HEIGHT + 'px';
    wrapper.style.height = EMPTY_CANVAS_HEIGHT + 'px';

    const wrapperW = wrapper.clientWidth || 1;

    const availableHeight =
      (EMPTY_CANVAS_HEIGHT - STAGE_BORDER) /
      (1 + CANVAS_TOP_MARGIN);

    const availableWidth = Math.max(1, wrapperW - 65);

    const originalHeight =
      img.naturalHeight * Number(img.dataset.scale || 1);

    const aspectRatio = img.naturalWidth / img.naturalHeight;

    const fittedHeight = Math.min(
      originalHeight,
      availableHeight,
      availableWidth / (aspectRatio + 0.15)
    );

    img.style.height = Math.max(1, fittedHeight) + 'px';
    img.style.width = 'auto';

    currentZoom = 1;

    updateDynamicPadding();
    updateBuildingUI();
    updateStageHeight();
    updateDimensionsCache();

    panX = 0;
    panY = 0;

    applyTransform();
    return;
  }

  /* RESTORE ORIGINAL LAYOUT WHEN THERE IS MORE THAN ONE */

  if (singleBuildingLayoutActive) {
    stage.style.justifyContent = '';

    items.forEach(item => {
      const img = item.querySelector('img');

      if (!img || !img.naturalHeight) return;

      img.style.height =
        (img.naturalHeight * Number(img.dataset.scale || 1)) + 'px';

      img.style.width = 'auto';
    });

    singleBuildingLayoutActive = false;
  }

  let zoom = 1;

  const wrapperW = wrapper.clientWidth || 1;
  const wrapperH = wrapper.clientHeight || EMPTY_CANVAS_HEIGHT;

  for (let i = 0; i < 8; i++) {
    currentZoom = zoom;

    updateDynamicPadding();
    updateBuildingUI();
    updateStageHeight();
    updateDimensionsCache();

    const horizontalPadding = 65;

    const widthFit = Math.max(
      0.001,
      (wrapperW - horizontalPadding) /
      Math.max(
        1,
        stageDim.stageW - horizontalPadding / zoom
      )
    );

    const heightFit = isFullscreen
      ? wrapperH / Math.max(1, stageDim.stageH)
      : Infinity;

    const next = Math.min(1, widthFit, heightFit);

    if (!Number.isFinite(next) || next <= 0) {
      break;
    }

    if (Math.abs(next - zoom) < 0.0001) {
      zoom = next;
      break;
    }

    zoom = next;
  }

  currentZoom = zoom;

  updateDynamicPadding();
  updateBuildingUI();
  updateStageHeight();
  updateDimensionsCache();

  if (!isFullscreen) {
    wrapper.style.height =
      `${Math.ceil(stageDim.stageH * currentZoom)}px`;
  }

  panX = 0;

  panY = isFullscreen
    ? stageDim.wrapperH - stageDim.stageH * currentZoom
    : 0;

  applyTransform();
}


/* USER INTERACTIONS */

function initInteractions() {
  const wrapper = document.getElementById('stageWrapper');

  const detailsCheckbox =
    document.getElementById('showDetailsCheckbox');

  if (detailsCheckbox) {
    detailsCheckbox.addEventListener('change', () => {
      renderComparisonTable();
      syncUrlState();
    });
  }

  const gridCheckbox =
    document.getElementById('showGridCheckbox');

  if (gridCheckbox) {
    gridCheckbox.addEventListener('change', () => {
      toggleGridControls();
      syncUrlState();
    });
  }

  document.querySelectorAll(
    'input[name="gridUnit"]'
  ).forEach(radio => {
    radio.addEventListener('change', () => {
      renderHeightGrid();
      renderComparisonTable();
      syncUrlState();
    });
  });

  toggleGridControls();


  /* MOUSE WHEEL ZOOM */

  wrapper.addEventListener('wheel', e => {
    if (!isFullscreen) return;

    e.preventDefault();

    const factor = e.deltaY < 0
      ? 1.12
      : 1 / 1.12;

    const newZoom = Math.min(
      5,
      Math.max(0.05, currentZoom * factor)
    );

    const actualFactor = newZoom / currentZoom;
    const rect = wrapper.getBoundingClientRect();

    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    panX =
      mouseX - MIN_SCREEN_PADDING -
      (mouseX - panX - MIN_SCREEN_PADDING) * actualFactor;

    panY =
      mouseY - (mouseY - panY) * actualFactor;

    currentZoom = newZoom;

    applyTransform();

  }, { passive: false });


  /* MOUSE DRAG */

  let isDown = false;
  let startX = 0;
  let startY = 0;

  wrapper.addEventListener('mousedown', e => {
    if (!isFullscreen) return;

    isDown = true;

    startX = e.clientX - panX;
    startY = e.clientY - panY;
  });

  window.addEventListener('mouseup', () => {
    isDown = false;
  });

  wrapper.addEventListener('mousemove', e => {
    if (!isDown || !isFullscreen) return;

    panX = e.clientX - startX;
    panY = e.clientY - startY;

    applyTransform();
  });


  /* TOUCH CONTROLS */

  let touchStartDist = 0;
  let touchStartZoom = 1;

  let touchStartPanX = 0;
  let touchStartPanY = 0;

  let touchStartMidX = 0;
  let touchStartMidY = 0;

  wrapper.addEventListener('touchstart', e => {
    if (!isFullscreen) return;

    if (e.touches.length >= 3) {
      isDown = false;
      touchStartDist = 0;
      return;
    }

    if (e.touches.length === 1) {
      isDown = true;

      startX = e.touches[0].clientX - panX;
      startY = e.touches[0].clientY - panY;

    } else if (e.touches.length === 2) {
      isDown = false;

      touchStartDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );

      const rect = wrapper.getBoundingClientRect();

      touchStartMidX =
        (e.touches[0].clientX + e.touches[1].clientX) / 2 -
        rect.left;

      touchStartMidY =
        (e.touches[0].clientY + e.touches[1].clientY) / 2 -
        rect.top;

      touchStartZoom = currentZoom;

      touchStartPanX = panX;
      touchStartPanY = panY;
    }

  }, { passive: true });


  wrapper.addEventListener('touchmove', e => {
    if (!isFullscreen) return;

    if (e.touches.length >= 3) {
      isDown = false;
      touchStartDist = 0;
      return;
    }

    if (e.touches.length === 2) {
      if (e.cancelable) {
        e.preventDefault();
      }

      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );

      if (!dist || !touchStartDist) return;

      const rect = wrapper.getBoundingClientRect();

      const midX =
        (e.touches[0].clientX + e.touches[1].clientX) / 2 -
        rect.left;

      const midY =
        (e.touches[0].clientY + e.touches[1].clientY) / 2 -
        rect.top;

      const newZoom = Math.min(
        5,
        Math.max(
          0.05,
          touchStartZoom * dist / touchStartDist
        )
      );

      const scaleFactor = newZoom / touchStartZoom;

      panX =
        midX - MIN_SCREEN_PADDING -
        (touchStartMidX - touchStartPanX - MIN_SCREEN_PADDING) *
        scaleFactor;

      panY =
        midY -
        (touchStartMidY - touchStartPanY) * scaleFactor;

      currentZoom = newZoom;

      applyTransform();

    } else if (e.touches.length === 1 && isDown) {
      panX = e.touches[0].clientX - startX;
      panY = e.touches[0].clientY - startY;

      applyTransform();
    }

  }, { passive: false });


  wrapper.addEventListener('touchend', e => {
    if (e.touches.length >= 3) {
      isDown = false;
      touchStartDist = 0;
      return;
    }

    if (e.touches.length < 2) {
      touchStartDist = 0;
    }

    if (e.touches.length === 1) {
      isDown = true;

      startX = e.touches[0].clientX - panX;
      startY = e.touches[0].clientY - panY;

    } else {
      isDown = false;
    }
  });

  window.addEventListener('resize', fitToStage);
  window.addEventListener('popstate', restoreStateFromUrl);
}


/* HEIGHT GRID */

function getMetricGridSettings(height) {
  if (height <= 50) return { main: 50, auxiliary: 10 };
  if (height <= 100) return { main: 100, auxiliary: 10 };
  if (height <= 500) return { main: 100, auxiliary: 50 };
  if (height <= 1000) return { main: 200, auxiliary: 100 };
  if (height <= 2000) return { main: 500, auxiliary: 100 };

  return { main: 1000, auxiliary: 200 };
}


function getImperialGridSettings(height) {
  if (height <= 200) return { main: 50, auxiliary: 10 };
  if (height <= 330) return { main: 100, auxiliary: 10 };
  if (height <= 1640) return { main: 100, auxiliary: 50 };
  if (height <= 3280) return { main: 200, auxiliary: 100 };
  if (height <= 6560) return { main: 500, auxiliary: 100 };

  return { main: 1000, auxiliary: 200 };
}


function renderHeightGrid() {
  const overlay = document.getElementById('gridOverlay');
  const checkbox = document.getElementById('showGridCheckbox');

  if (!overlay || !checkbox) return;

  overlay.innerHTML = '';

  const stage = document.getElementById('stage');
  const wrapper = document.getElementById('stageWrapper');

  const buildingCount = stage
    ? stage.querySelectorAll('.building-item').length
    : 0;

  if (!checkbox.checked || !buildingCount) {
    overlay.style.display = 'none';
    overlay.style.width = '100%';
    overlay.classList.remove('subtle-grid');
    return;
  }

  overlay.style.display = 'block';

  if (stage && wrapper) {
    const visibleRightEdge =
      (wrapper.clientWidth - Math.min(0, panX)) /
      Math.max(currentZoom, 0.001);

    overlay.style.width =
      Math.max(stage.clientWidth, visibleRightEdge) + 'px';
  }

  /* SPECIAL SCALE FOR ONE BUILDING IN NORMAL VIEW */

  const singleBuildingMode =
    singleBuildingLayoutActive &&
    buildingCount === 1 &&
    !isFullscreen;

  let gridPixelsPerMeter = PIXELS_PER_METER;
  let comparisonHeightMeters;

  if (singleBuildingMode) {
    const img = stage.querySelector('.building-item img');

    if (img && img.naturalHeight) {
      const scale = Number(img.dataset.scale || 1);
      const originalHeight = img.naturalHeight * scale;
      const displayedHeight = getBuildingHeight(img);

      comparisonHeightMeters =
        originalHeight / PIXELS_PER_METER;

      if (comparisonHeightMeters > 0) {
        gridPixelsPerMeter =
          displayedHeight / comparisonHeightMeters;
      } else {
        comparisonHeightMeters =
          getMaxBuildingHeight() / PIXELS_PER_METER;
      }
    } else {
      comparisonHeightMeters =
        getMaxBuildingHeight() / PIXELS_PER_METER;
    }

  } else {
    comparisonHeightMeters =
      getMaxBuildingHeight() / PIXELS_PER_METER;
  }

  overlay.classList.toggle(
    'subtle-grid',
    comparisonHeightMeters <= 50
  );

  const unit = document.querySelector(
    'input[name="gridUnit"]:checked'
  )?.value || 'metric';

  const stageHeightMeters =
    (stage?.clientHeight || EMPTY_CANVAS_HEIGHT) /
    gridPixelsPerMeter;

  let mainInterval;
  let auxiliaryInterval;
  let maxGridValue;
  let maxAuxiliaryValue;
  let pixelsPerUnit;

  if (unit === 'metric') {
    const settings = getMetricGridSettings(comparisonHeightMeters);

    mainInterval = settings.main;
    auxiliaryInterval = settings.auxiliary;
    pixelsPerUnit = gridPixelsPerMeter;

    const desiredTop =
      Math.ceil(comparisonHeightMeters / mainInterval) * mainInterval;

    const canvasTop =
      Math.floor(stageHeightMeters / mainInterval) * mainInterval;

    maxGridValue = Math.min(desiredTop, canvasTop);

    maxAuxiliaryValue = maxGridValue;

    if (singleBuildingMode && auxiliaryInterval > 0) {
      const desiredAuxiliaryTop =
        Math.ceil(comparisonHeightMeters / auxiliaryInterval) *
        auxiliaryInterval;

      const canvasAuxiliaryTop =
        Math.floor(stageHeightMeters / auxiliaryInterval) *
        auxiliaryInterval;

      maxAuxiliaryValue = Math.min(
        desiredAuxiliaryTop,
        canvasAuxiliaryTop
      );
    }

  } else {
    const comparisonHeightFeet =
      comparisonHeightMeters / 0.3048;

    const stageHeightFeet =
      stageHeightMeters / 0.3048;

    const settings = getImperialGridSettings(comparisonHeightFeet);

    mainInterval = settings.main;
    auxiliaryInterval = settings.auxiliary;
    pixelsPerUnit = 0.3048 * gridPixelsPerMeter;

    const desiredTop =
      Math.ceil(comparisonHeightFeet / mainInterval) * mainInterval;

    const canvasTop =
      Math.floor(stageHeightFeet / mainInterval) * mainInterval;

    maxGridValue = Math.min(desiredTop, canvasTop);
    maxAuxiliaryValue = maxGridValue;
  }

  if (
    (!maxGridValue || maxGridValue <= 0) &&
    (!maxAuxiliaryValue || maxAuxiliaryValue <= 0)
  ) {
    updateBuildingUI();
    return;
  }

  // Auxiliary lines: thin, subtle and without labels.
  for (
    let value = auxiliaryInterval;
    value <= maxAuxiliaryValue;
    value += auxiliaryInterval
  ) {
    if (value % mainInterval === 0) continue;

    createGridLine(
      overlay,
      value * pixelsPerUnit,
      null,
      false,
      true
    );
  }

  // Main lines: stronger and labeled.
  for (
    let value = mainInterval;
    value <= maxGridValue;
    value += mainInterval
  ) {
    const label = unit === 'metric'
      ? `${value}m`
      : `${value}ft`;

    createGridLine(
      overlay,
      value * pixelsPerUnit,
      label,
      true,
      false,
      singleBuildingMode
    );
  }

  updateBuildingUI();
}


/* CREATE GRID LINE */

function createGridLine(
  container,
  bottomPx,
  labelText,
  isMajor,
  isAuxiliary = false,
  singleBuildingMode = false
) {
  const line = document.createElement('div');

  line.className =
    `grid-line ${isMajor ? 'major' : 'minor'}`;

  line.style.bottom = `${bottomPx}px`;

  if (singleBuildingMode && isMajor) {
    line.style.borderTopWidth = '1px';
  }

  if (isAuxiliary) {
    line.style.borderTop =
      '1px solid rgba(0, 0, 0, 0.10)';
    line.style.opacity = '0.65';
  }

  if (labelText) {
    const label = document.createElement('span');

    label.className = 'grid-label';
    label.textContent = labelText;

    if (bottomPx >= container.clientHeight - 24) {
      label.style.top = '4px';
      label.style.bottom = 'auto';
    }

    if (container.classList.contains('subtle-grid')) {
      label.style.color = '#777';
      label.style.background = 'rgba(255, 255, 255, 0.72)';
      label.style.fontWeight = 'normal';
    }

    line.appendChild(label);
  }

  if (container.classList.contains('subtle-grid')) {
    line.style.borderTopWidth = '1px';
    line.style.borderTopColor = isMajor
      ? 'rgba(0, 0, 0, 0.20)'
      : 'rgba(0, 0, 0, 0.12)';
    line.style.borderTopStyle = isMajor ? 'solid' : 'dashed';
  }

  container.appendChild(line);
}


/* GRID CONTROLS */

function toggleGridControls() {
  const show =
    document.getElementById('showGridCheckbox')?.checked ??
    false;

  document.querySelectorAll(
    'input[name="gridUnit"]'
  ).forEach(radio => {
    radio.disabled = !show;
  });

  document.getElementById('unitSelector')
    ?.classList.toggle('disabled', !show);

  renderHeightGrid();
}


/* CLEAR CANVAS */

function clearStage() {
  document.querySelectorAll('#stage .building-item').forEach(item => item.remove());
  addedBuildings.clear();
  filterData();
  renderComparisonTable();
  fitToStage();
  syncUrlState();
}


/* REMOVE BUILDING */

function removeBuilding(id) {
  addedBuildings.delete(id);
  document.querySelectorAll('#stage .building-item').forEach(item => {
    if (item.dataset.id === id) item.remove();
  });
  filterData();
  renderComparisonTable();
  fitToStage();
  syncUrlState();
}


/* ADD BUILDING */

function addToStage(building, updateUrl = true) {
  if (!building.id || addedBuildings.has(building.id)) return;
  addedBuildings.add(building.id);
  const stage = document.getElementById('stage');
  const item = document.createElement('div');
  item.className = 'building-item';
  item.dataset.id = building.id;
  item.dataset.name = building.name;
  const img = document.createElement('img');
  img.src = building.image_2d;
  img.alt = building.name;
  const scale = building.scale_multiplier != null ? Number(building.scale_multiplier) : 1;
  img.dataset.scale = String(Number.isFinite(scale) && scale > 0 ? scale : 1);
  item.appendChild(img);
  stage.appendChild(item);
  const ready = () => {
    img.style.height = `${img.naturalHeight * Number(img.dataset.scale)}px`;
    img.style.width = 'auto';
    img.style.transformOrigin = 'bottom center';
    fitToStage();
  };
  if (img.complete && img.naturalHeight) {
    requestAnimationFrame(ready);
  } else {
    img.onload = ready;
    img.onerror = () => {
      console.error('Image loading error:', img.src);
      fitToStage();
    };
  }
  filterData();
  renderComparisonTable();
  fitToStage();
  if (updateUrl) syncUrlState();
}


/* RENDER BUILDING CARDS */

function renderGrid(data) {
  const grid = document.getElementById('buildingsGrid');

  if (!grid) return;

  grid.innerHTML = '';

  data.forEach(b => {
    const added = addedBuildings.has(b.id);

    const card = document.createElement('div');

    card.className = `card ${added ? 'added' : ''}`;

    if (added) {
      const indicator = document.createElement('div');

      indicator.className = 'card-remove-indicator';
      indicator.textContent = '×';

      card.appendChild(indicator);
    }

    const img = document.createElement('img');

    img.src = b.thumbnail;
    img.alt = b.name;

    card.appendChild(img);

    const title = document.createElement('h3');

    title.textContent = b.name;

    card.appendChild(title);

    const location = [b.city, b.country]
      .filter(Boolean)
      .join(', ');

    if (location) {
      const p = document.createElement('p');

      p.className = 'card-location';
      p.textContent = location;

      card.appendChild(p);
    }

    card.onclick = () => {
      if (addedBuildings.has(b.id)) {
        removeBuilding(b.id);
      } else {
        addToStage(b);
      }
    };

    grid.appendChild(card);
  });
}


/* SEARCH, CATEGORY FILTER AND SORTING */

function populateCategoryFilter() {
  const select = document.getElementById('categoryFilter');
  if (!select) return;

  const currentValue = select.value || 'all';
  const categories = [...new Set(
    buildingsData.flatMap(building =>
      Array.isArray(building.category) ? building.category : []
    )
  )].sort((a, b) => a.localeCompare(b));

  select.innerHTML = '';

  const allOption = document.createElement('option');
  allOption.value = 'all';
  allOption.textContent = 'All categories';
  select.appendChild(allOption);

  categories.forEach(category => {
    const option = document.createElement('option');
    option.value = category;
    option.textContent = category;
    select.appendChild(option);
  });

  select.value = categories.includes(currentValue)
    ? currentValue
    : 'all';
}

function setupFilters() {
  document.getElementById('searchInput')
    ?.addEventListener('input', filterData);

  document.getElementById('categoryFilter')
    ?.addEventListener('change', filterData);

  document.getElementById('sortSelect')
    ?.addEventListener('change', filterData);
}

function getSortableHeight(building) {
  const raw = String(building.height_m ?? '');
  const match = raw.match(/^\s*([\d,.]+)/);

  if (!match) return 0;

  const value = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(value) ? value : 0;
}

function filterData() {
  const search = (
    document.getElementById('searchInput')?.value || ''
  ).toLowerCase();

  const category =
    document.getElementById('categoryFilter')?.value || 'all';

  const sort =
    document.getElementById('sortSelect')?.value || 'default';

  let filtered = buildingsData.filter(b => {
    const matchesSearch = [b.name, b.city, b.country].some(value =>
      (value || '').toLowerCase().includes(search)
    );

    const categories = Array.isArray(b.category) ? b.category : [];
    const matchesCategory =
      category === 'all' || categories.includes(category);

    return matchesSearch && matchesCategory;
  });

  if (sort === 'height-desc') {
    filtered = [...filtered].sort(
      (a, b) => getSortableHeight(b) - getSortableHeight(a)
    );
  } else if (sort === 'height-asc') {
    filtered = [...filtered].sort(
      (a, b) => getSortableHeight(a) - getSortableHeight(b)
    );
  } else if (sort === 'name-asc') {
    filtered = [...filtered].sort(
      (a, b) => a.name.localeCompare(b.name)
    );
  } else if (sort === 'name-desc') {
    filtered = [...filtered].sort(
      (a, b) => b.name.localeCompare(a.name)
    );
  }

  renderGrid(filtered);
}


/* TABLE: HEIGHT FORMATTING */

function formatHeightForSelectedUnit(rawHeight) {
  const raw = String(rawHeight ?? '').trim();

  if (!raw || raw === 'N/A') {
    return 'N/A';
  }

  const parts = raw.split('/');

  const metric = parts[0]?.trim() || '';
  const imperial = parts[1]?.trim() || '';

  const unit = document.querySelector(
    'input[name="gridUnit"]:checked'
  )?.value || 'metric';

  if (unit === 'imperial') {
    const feetMatch = imperial.match(/^[\d,.]+(?:\s*ft)?/i);

    if (feetMatch) {
      const value = feetMatch[0].trim();

      return /\bft\b/i.test(value)
        ? value
        : `${value} ft`;
    }

    return imperial || 'N/A';
  }

  const metricMatch = metric.match(/^[\d,.]+(?:\s*m)?/i);

  if (metricMatch) {
    const value = metricMatch[0].trim();

    return /\bm\b/i.test(value)
      ? value
      : `${value} m`;
  }

  return metric || 'N/A';
}

function getTableHeight(building) {
  return formatHeightForSelectedUnit(building.height_m);
}


/* TABLE: YEAR FORMATTING */

function getTableYear(building) {
  const year = building.year_built ?? building.built;

  if (year == null || String(year).trim() === '' ||
      String(year).trim() === 'N/A') {
    return 'N/A';
  }

  return String(year);
}


/* RENDER COMPARISON TABLE */

function renderComparisonTable() {
  const container = document.getElementById(
    'comparisonTableContainer'
  );

  const tbody = document.getElementById(
    'comparisonTableBody'
  );

  const checkbox = document.getElementById(
    'showDetailsCheckbox'
  );

  if (!container || !tbody || !checkbox) return;

  container.hidden = !checkbox.checked;
  tbody.innerHTML = '';

  if (!checkbox.checked) return;

  const selectedIds = Array.from(
    document.querySelectorAll('#stage .building-item')
  ).map(item => item.dataset.id);

  selectedIds.forEach(id => {
    const building = buildingsData.find(
      item => item.id === id
    );

    if (!building) return;

    const row = document.createElement('tr');

    const buildingCell = document.createElement('td');
    buildingCell.className = 'building-cell';

    const thumbnail = document.createElement('img');

    thumbnail.className = 'table-thumbnail';
    thumbnail.src = building.thumbnail;
    thumbnail.alt = '';

    thumbnail.onerror = () => {
      thumbnail.style.visibility = 'hidden';
    };

    const buildingInfo = document.createElement('div');
    buildingInfo.className = 'table-building-info';

    const nameElement = document.createElement('div');

    nameElement.className = 'table-building-name';
    nameElement.textContent = building.name;

    buildingInfo.appendChild(nameElement);

    const location = [building.city, building.country]
      .filter(Boolean)
      .join(', ');

    if (location) {
      const locationElement = document.createElement('div');

      locationElement.className = 'table-building-location';
      locationElement.textContent = location;

      buildingInfo.appendChild(locationElement);
    }

    const buildingContent = document.createElement('div');
    buildingContent.className = 'building-content';
    buildingContent.appendChild(thumbnail);
    buildingContent.appendChild(buildingInfo);
    buildingCell.appendChild(buildingContent);

    const heightCell = document.createElement('td');
    heightCell.className = 'table-height';

    if (Array.isArray(building.height_history) &&
        building.height_history.length) {
      building.height_history.forEach(entry => {
        const historyLine = document.createElement('div');
        historyLine.className = 'history-entry';

        if (entry.shown === true) {
          historyLine.classList.add('shown');
        }

        const height = formatHeightForSelectedUnit(entry.height);
        const period = entry.period ? ` (${entry.period})` : '';

        historyLine.textContent = `${height}${period}`;
        heightCell.appendChild(historyLine);
      });
    } else {
      heightCell.textContent = getTableHeight(building);
    }

    const yearCell = document.createElement('td');
    yearCell.textContent = getTableYear(building);

    row.appendChild(buildingCell);
    row.appendChild(heightCell);
    row.appendChild(yearCell);

    tbody.appendChild(row);
  });
}


/* EXPORT ENTIRE COMPARISON AS PNG */

async function exportComparison() {
  if (isExporting) return;

  const area = document.getElementById('capture-export-area');
  const button = document.getElementById('exportBtn');

  if (!area) return;

  if (typeof html2canvas !== 'function') {
    alert(
      'The image export library could not be loaded. ' +
      'Check your internet connection and try again.'
    );
    return;
  }

  isExporting = true;

  if (button) {
    button.disabled = true;
    button.textContent = 'Preparing image...';
  }

  const EXPORT_VIEWPORT_WIDTH = 1600;
  const EXPORT_IMAGE_WIDTH = 1800;
  const EXPORT_SCALE = EXPORT_IMAGE_WIDTH / EXPORT_VIEWPORT_WIDTH;

  let exportCopy = null;

  try {
    renderComparisonTable();

    exportCopy = area.cloneNode(true);
    exportCopy.setAttribute('data-export-copy', 'true');

    exportCopy.style.width = EXPORT_VIEWPORT_WIDTH + 'px';
    exportCopy.style.minWidth = EXPORT_VIEWPORT_WIDTH + 'px';
    exportCopy.style.maxWidth = 'none';
    exportCopy.style.position = 'fixed';
    exportCopy.style.left = '0';
    exportCopy.style.top = '0';
    exportCopy.style.zIndex = '-1';
    exportCopy.style.visibility = 'hidden';
    exportCopy.style.pointerEvents = 'none';
    exportCopy.style.background = '#ffffff';
    exportCopy.style.margin = '0';

    const exportStyle = document.createElement('style');

    exportStyle.textContent = `
      [data-export-copy="true"] #comparisonTable {
        font-size: 13px !important;
      }

      [data-export-copy="true"] #comparisonTable th,
      [data-export-copy="true"] #comparisonTable td {
        padding: 9px 8px !important;
      }

      [data-export-copy="true"] #comparisonTable .building-column {
        width: 52% !important;
      }

      [data-export-copy="true"] #comparisonTable .height-column {
        width: 28% !important;
      }

      [data-export-copy="true"] #comparisonTable .year-column {
        width: 20% !important;
      }

      [data-export-copy="true"] #comparisonTable .table-building-name {
        font-size: 13px !important;
      }

      [data-export-copy="true"] #comparisonTable .building-content {
        gap: 9px !important;
      }

      [data-export-copy="true"] #comparisonTable .table-thumbnail {
        width: 54px !important;
        height: 40px !important;
        flex-basis: 54px !important;
      }
    `;

    exportCopy.appendChild(exportStyle);

    document.body.appendChild(exportCopy);

    const exportWrapper = exportCopy.querySelector('#stageWrapper');
    const exportStage = exportCopy.querySelector('#stage');

    if (!exportWrapper || !exportStage) {
      throw new Error('The copied comparison canvas could not be found.');
    }

    exportWrapper.classList.remove('fullscreen');
    exportWrapper.style.width = EXPORT_VIEWPORT_WIDTH + 'px';
    exportWrapper.style.height = EMPTY_CANVAS_HEIGHT + 'px';
    exportWrapper.style.position = 'relative';
    exportWrapper.style.top = 'auto';
    exportWrapper.style.left = 'auto';
    exportWrapper.style.overflow = 'hidden';
    exportWrapper.style.transition = 'none';

    exportStage.style.transform = 'none';

    const copiedImages = Array.from(exportCopy.querySelectorAll('img'));

    await Promise.all(copiedImages.map(img => {
      if (img.complete) return Promise.resolve();

      return new Promise(resolve => {
        img.onload = resolve;
        img.onerror = resolve;
      });
    }));

    const exportItems = Array.from(
      exportStage.querySelectorAll('.building-item')
    );

    const maxBuildingHeight = Math.max(
      0,
      ...exportItems.map(item => {
        const img = item.querySelector('img');

        if (!img) return 0;

        return img.offsetHeight ||
          (img.naturalHeight * Number(img.dataset.scale || 1));
      })
    );

    if (exportItems.length && maxBuildingHeight > 0) {
      exportStage.style.height =
        Math.ceil(
          maxBuildingHeight * (1 + CANVAS_TOP_MARGIN) +
          STAGE_BORDER
        ) + 'px';
    } else {
      exportStage.style.height = EMPTY_CANVAS_HEIGHT + 'px';
    }

    let exportZoom = 1;
    let exportStageWidth = 1;
    let exportStageHeight = 1;

    for (let i = 0; i < 8; i++) {
      exportStage.style.paddingLeft =
        Math.round(55 / exportZoom) + 'px';

      exportStage.style.paddingRight =
        Math.round(10 / exportZoom) + 'px';

      exportItems.forEach(item => {
        const img = item.querySelector('img');

        if (!img) return;

        const height = img.offsetHeight ||
          (img.naturalHeight * Number(img.dataset.scale || 1));

        const halfMargin = Math.round((height * 0.15) / 2);

        item.style.marginLeft = halfMargin + 'px';
        item.style.marginRight = halfMargin + 'px';
      });

      exportStageWidth = exportStage.scrollWidth || 1;
      exportStageHeight = exportStage.offsetHeight || 1;

      const widthFit = Math.max(
        0.001,
        (EXPORT_VIEWPORT_WIDTH - 65) /
        Math.max(1, exportStageWidth - 65 / exportZoom)
      );

      const nextZoom = Math.min(1, widthFit);

      if (!Number.isFinite(nextZoom) || nextZoom <= 0) {
        break;
      }

      if (Math.abs(nextZoom - exportZoom) < 0.0001) {
        exportZoom = nextZoom;
        break;
      }

      exportZoom = nextZoom;
    }

    exportStage.style.paddingLeft =
      Math.round(55 / exportZoom) + 'px';

    exportStage.style.paddingRight =
      Math.round(10 / exportZoom) + 'px';

    exportItems.forEach(item => {
      const img = item.querySelector('img');

      if (!img) return;

      const height = img.offsetHeight ||
        (img.naturalHeight * Number(img.dataset.scale || 1));

      const halfMargin = Math.round((height * 0.15) / 2);

      item.style.marginLeft = halfMargin + 'px';
      item.style.marginRight = halfMargin + 'px';
    });

    exportStageHeight = exportStage.offsetHeight || exportStageHeight;

    const exportGridOverlay =
      exportStage.querySelector('#gridOverlay');

    if (exportGridOverlay) {
      exportGridOverlay.style.width =
        Math.max(
          exportStage.clientWidth,
          EXPORT_VIEWPORT_WIDTH / Math.max(exportZoom, 0.001)
        ) + 'px';
    }

    exportStage.querySelectorAll('.grid-label').forEach(label => {
      label.style.transform =
        `scale(${1 / Math.max(exportZoom, 0.001)})`;
    });

    exportStage.style.transform =
      `translate3d(0, 0, 0) scale(${exportZoom})`;

    exportWrapper.style.height =
      Math.ceil(exportStageHeight * exportZoom) + 'px';

    const tableContainer = exportCopy.querySelector(
      '#comparisonTableContainer'
    );

    const exportHeight =
      exportWrapper.offsetHeight +
      (tableContainer && !tableContainer.hidden
        ? tableContainer.scrollHeight
        : 0);

    const canvas = await html2canvas(exportCopy, {
      backgroundColor: '#ffffff',
      scale: EXPORT_SCALE,
      useCORS: true,
      allowTaint: false,
      logging: false,
      width: EXPORT_VIEWPORT_WIDTH,
      height: exportHeight,
      windowWidth: EXPORT_VIEWPORT_WIDTH,
      windowHeight: Math.max(1000, exportHeight),
      scrollX: 0,
      scrollY: 0,

      onclone: clonedDocument => {
        const clonedArea = clonedDocument.querySelector(
          '[data-export-copy="true"]'
        );

        if (clonedArea) {
          clonedArea.style.visibility = 'visible';
          clonedArea.style.position = 'fixed';
          clonedArea.style.left = '0';
          clonedArea.style.top = '0';
          clonedArea.style.zIndex = '1';
        }
      },

      ignoreElements: element => {
        return element.classList?.contains('close-fullscreen-btn');
      }
    });

    /* CROP EMPTY SPACE FROM THE RIGHT */

    const CROP_RIGHT_PX = 120;

    const croppedCanvas = document.createElement('canvas');

    croppedCanvas.width = Math.max(
      1,
      canvas.width - CROP_RIGHT_PX
    );

    croppedCanvas.height = canvas.height;

    const ctx = croppedCanvas.getContext('2d');

    ctx.drawImage(
      canvas,
      0,
      0,
      croppedCanvas.width,
      croppedCanvas.height,
      0,
      0,
      croppedCanvas.width,
      croppedCanvas.height
    );

    const link = document.createElement('a');

    link.download = 'building-comparison.png';
    link.href = croppedCanvas.toDataURL('image/png');

    document.body.appendChild(link);
    link.click();
    link.remove();

  } catch (error) {
    console.error('Image export error:', error);

    alert('Could not create the image. Please try again.');

  } finally {
    if (exportCopy && exportCopy.parentNode) {
      exportCopy.parentNode.removeChild(exportCopy);
    }

    isExporting = false;

    if (button) {
      button.disabled = false;
      button.textContent = 'Download Image';
    }
  }
}


/* START APPLICATION */

setupFilters();
loadData();