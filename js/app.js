/**
 * js/app.js — v2
 * المتحكم الرئيسي لتطبيق «العون الذكي» v2 (Offline-First PWA)
 * يربط: القوانين الخمسة المعيارية، القطاعات العشرة وقوائم التحقق، التكييف المباشر،
 * فاحص سلسلة التبريد (17-140)، حاسبة الصلح والعود والتواريخ، الكاميرا الهجينة،
 * بطاقة المعاينة الرسمية A4، النسخ الاحتياطي JSON، وقفل SHA-256.
 */

import {
  loadAllLegalData,
  getViolationById,
  getDeadlinesForViolation,
  searchLegalData,
  filterArticles,
  evaluateRecidivism,
  calculateRecidivismWindow,
  addAlgerianBusinessDays,
  addCalendarDays,
  evaluateTemperature
} from './classifier.js';

import {
  generateInspectionNumber,
  saveInspection,
  getAllInspections,
  deleteInspection,
  savePhoto,
  getAllPhotos,
  updatePhotoAIResult,
  deletePhoto,
  getSetting,
  setSetting,
  isPinEnabled,
  setPinCode,
  clearPinCode,
  verifyPinCode,
  resetPinAndWipeArchive,
  exportBackupJSON,
  importBackupJSON
} from './db.js';

import {
  CAMERA_DISCLAIMER,
  compressAndStampImage,
  runOnlineVisionAnalysis
} from './camera.js';

/* ==================== Application State ==================== */

const state = {
  legalDB: null,
  activeTab: 'wizard',
  wizardMode: 'sector', // 'sector' | 'direct'
  activeSectorId: null,
  activeDirectCatId: null,
  currentViolationId: null,

  searchLawFilter: 'all',
  lawCodeFilter: 'all',
  lawStatusFilter: 'all',

  // Inspection Form State
  inspectionNumber: generateInspectionNumber(),
  selectedViolationIds: [],
  attachedPhotoIds: [],
  photosCache: [],
  inspectionsCache: [],

  // Settings & PIN
  pinEnabled: false,
  archiveUnlocked: false,
  pinModalMode: 'setup', // 'setup' | 'unlock'
  customVisionEndpoint: '',
  defaultTeamMembers: ''
};

/* ==================== Helpers ==================== */

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTimeAr(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function todayIsoDate() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

let toastTimer = null;
function showToast(message) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

function lawCodeBadgeHtml(lawCode) {
  const safe = escapeHtml(lawCode || '09-03');
  const cls = `law-${safe.replace(/[^0-9a-z]/gi, '-')}`;
  return `<span class="law-code-badge ${cls}">قانون ${safe}</span>`;
}

function severityBadgeHtml(severity) {
  const map = {
    critical: { label: 'خطورة قصوى', cls: 'badge-danger' },
    high: { label: 'خطورة عالية', cls: 'badge-warning' },
    medium: { label: 'مخالفة متوسطة', cls: 'badge-info' },
    low: { label: 'مخالفة إدارية', cls: 'badge-neutral' }
  };
  const info = map[severity] || map.medium;
  return `<span class="badge ${info.cls}">${info.label}</span>`;
}

function updateNavBadge() {
  const badge = $('navInspectionsBadge');
  if (!badge) return;
  const count = state.selectedViolationIds.length;
  if (count > 0) {
    badge.textContent = String(count);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

/* ==================== Theme & Connectivity & SW ==================== */

function initTheme() {
  const saved = localStorage.getItem('elAounTheme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  $('themeToggleBtn').textContent = saved === 'dark' ? '☀️' : '🌙';
  $('themeToggleBtn').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('elAounTheme', next);
    $('themeToggleBtn').textContent = next === 'dark' ? '☀️' : '🌙';
  });
}

function initConnectivity() {
  const update = () => {
    const online = navigator.onLine;
    const pill = $('connectivityPill');
    const txt = $('connectivityText');
    if (online) {
      pill.classList.remove('is-offline');
      txt.textContent = 'متصل (أوفلاين جاهز)';
    } else {
      pill.classList.add('is-offline');
      txt.textContent = 'وضع أوفلاين 100%';
    }
  };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

/* ==================== Navigation ==================== */

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((sec) => {
    sec.hidden = sec.id !== `tab-${tabName}`;
  });
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (tabName === 'inspections') {
    renderInspectionPreview();
  }
}

function initNavigation() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
}

/* ==================== TAB 1: Wizard (10 Sectors + Checklist + Direct Mode) ==================== */

function setWizardMode(mode) {
  state.wizardMode = mode;
  state.activeSectorId = null;
  state.activeDirectCatId = null;

  $('modeBySectorBtn').classList.toggle('active', mode === 'sector');
  $('modeBySectorBtn').setAttribute('aria-selected', String(mode === 'sector'));
  $('modeByNatureBtn').classList.toggle('active', mode === 'direct');
  $('modeByNatureBtn').setAttribute('aria-selected', String(mode === 'direct'));

  $('wizardSectorsContainer').hidden = mode !== 'sector';
  $('wizardDirectContainer').hidden = mode !== 'direct';
  $('wizardDetailView').hidden = true;
  $('wizardResultContainer').hidden = true;
  $('wizardResetBtn').hidden = true;
}

function renderSectorsGrid() {
  const container = $('wizardSectorsContainer');
  container.innerHTML = (state.legalDB.sectors || [])
    .map(
      (sec) => `
      <button class="sector-card" type="button" data-sector-id="${escapeHtml(sec.id)}">
        <div class="sector-icon" aria-hidden="true">${sec.icon}</div>
        <div class="sector-title">${escapeHtml(sec.title)}</div>
        <div class="sector-desc">${escapeHtml(sec.subtitle)}</div>
        <div style="margin-top: 8px; font-size: 0.76rem; font-weight: 800; color: var(--emerald);">
          ✅ ${sec.checklist.length} نقاط مراقبة • 📋 ${sec.violationIds.length} مخالفة
        </div>
      </button>
    `
    )
    .join('');

  container.querySelectorAll('[data-sector-id]').forEach((btn) => {
    btn.addEventListener('click', () => openSectorDetail(btn.dataset.sectorId));
  });
}

function renderDirectCategoriesGrid() {
  const container = $('wizardDirectContainer');
  container.innerHTML = (state.legalDB.directCategories || [])
    .map(
      (cat) => `
      <button class="sector-card" type="button" data-direct-id="${escapeHtml(cat.id)}">
        <div class="sector-icon" aria-hidden="true">${cat.icon}</div>
        <div class="sector-title">${escapeHtml(cat.title)}</div>
        <div class="sector-desc">${escapeHtml(cat.desc)}</div>
        <div style="margin-top: 8px; font-size: 0.76rem; font-weight: 800; color: var(--emerald);">
          📋 ${cat.violationIds.length} حالة ميدانية موثّقة
        </div>
      </button>
    `
    )
    .join('');

  container.querySelectorAll('[data-direct-id]').forEach((btn) => {
    btn.addEventListener('click', () => openDirectCategoryDetail(btn.dataset.directId));
  });
}

function openSectorDetail(sectorId) {
  const sector = (state.legalDB.sectors || []).find((s) => s.id === sectorId);
  if (!sector) return;
  state.activeSectorId = sectorId;
  state.activeDirectCatId = null;

  // Auto-fill activity in Inspection Form if empty or matches another default
  const actInput = $('activityInput');
  if (actInput && (!actInput.value.trim() || actInput.dataset.autofilled === 'true')) {
    actInput.value = sector.defaultActivity || sector.title;
    actInput.dataset.autofilled = 'true';
    renderInspectionPreview();
  }

  $('wizardSectorsContainer').hidden = true;
  $('wizardDirectContainer').hidden = true;
  $('wizardDetailView').hidden = false;
  $('wizardResultContainer').hidden = true;
  $('wizardResetBtn').hidden = false;

  $('wizardActiveTitle').textContent = `${sector.icon} ${sector.title}`;
  $('wizardActiveSubtitle').textContent = sector.subtitle;

  // Render Activity Checklist
  const checkCard = $('activityChecklistCard');
  const checkBox = $('activityChecklistItems');
  checkCard.hidden = false;
  checkBox.innerHTML = (sector.checklist || [])
    .map(
      (item) => `
      <button class="checklist-item-btn" type="button" data-check-vid="${escapeHtml(item.violationId)}">
        <span>☑️ ${escapeHtml(item.label)}</span>
        <span class="checklist-item-arrow">تكييف ←</span>
      </button>
    `
    )
    .join('');

  checkBox.querySelectorAll('[data-check-vid]').forEach((btn) => {
    btn.addEventListener('click', () => showViolationResult(btn.dataset.checkVid));
  });

  renderViolationOptionList(sector.violationIds || []);
}

function openDirectCategoryDetail(catId) {
  const cat = (state.legalDB.directCategories || []).find((c) => c.id === catId);
  if (!cat) return;
  state.activeDirectCatId = catId;
  state.activeSectorId = null;

  $('wizardSectorsContainer').hidden = true;
  $('wizardDirectContainer').hidden = true;
  $('wizardDetailView').hidden = false;
  $('wizardResultContainer').hidden = true;
  $('wizardResetBtn').hidden = false;
  $('activityChecklistCard').hidden = true;

  $('wizardActiveTitle').textContent = `${cat.icon} ${cat.title}`;
  $('wizardActiveSubtitle').textContent = cat.desc;

  renderViolationOptionList(cat.violationIds || []);
}

function renderViolationOptionList(violationIds) {
  const listEl = $('sectorViolationsList');
  const items = violationIds
    .map((id) => getViolationById(state.legalDB, id))
    .filter(Boolean);

  listEl.innerHTML = items
    .map(
      (v) => `
      <button class="option-btn" type="button" data-open-vid="${escapeHtml(v.id)}">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
          <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
            ${lawCodeBadgeHtml(v.lawCode)}
            ${severityBadgeHtml(v.severity)}
            ${
              v.lawCode === '21-15'
                ? '<span class="badge badge-danger">🚨 غير قابلة للصلح</span>'
                : v.settlementEligible
                  ? '<span class="badge badge-success">صلح ممكن بشروط</span>'
                  : '<span class="badge badge-danger">متابعة قضائية</span>'
            }
          </div>
          <span style="font-size:0.78rem; color:var(--emerald); font-weight:800;">عرض التكييف ←</span>
        </div>
        <div style="font-weight: 800; color: var(--text);">${escapeHtml(v.title)}</div>
        <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">${escapeHtml(v.penaltyArticle)}</div>
      </button>
    `
    )
    .join('');

  listEl.querySelectorAll('[data-open-vid]').forEach((btn) => {
    btn.addEventListener('click', () => showViolationResult(btn.dataset.openVid));
  });
}

function showViolationResult(violationId, { scrollIntoView = true } = {}) {
  const v = getViolationById(state.legalDB, violationId);
  if (!v) return;
  state.currentViolationId = v.id;

  const container = $('wizardResultContainer');
  const deadlines = getDeadlinesForViolation(state.legalDB, v);
  const isSpeculation = v.lawCode === '21-15' || Boolean(v.speculationWarning);
  const isExcluded = !v.settlementEligible || isSpeculation;

  container.hidden = false;
  container.innerHTML = `
    <div class="card result-card">
      ${
        isSpeculation
          ? `<div class="speculation-banner">🚨 تحذير قانوني أحمر (قانون 21-15): متابعة قضائية وجوبية — غير قابلة للصلح إطلاقاً</div>`
          : ''
      }
      <div class="result-header">
        <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin-bottom:6px;">
          ${lawCodeBadgeHtml(v.lawCode)}
          ${severityBadgeHtml(v.severity)}
          ${v.verified ? '<span class="badge badge-success">✓ نص موثّق</span>' : ''}
        </div>
        <h3 class="result-title">${escapeHtml(v.title)}</h3>
        <p class="section-desc">${escapeHtml(v.lawName || '')}</p>
      </div>

      <div class="result-grid">
        <div class="result-item">
          <div class="result-label">التكييف القانوني الرسمي المقترح</div>
          <div class="result-value">${escapeHtml(v.officialWording)}</div>
        </div>
        <div class="result-item">
          <div class="result-label">مواد الإلزام المرجعية</div>
          <div class="result-value">${escapeHtml((v.obligationArticles || []).join('، '))}</div>
        </div>
        <div class="result-item">
          <div class="result-label">مادة التجريم والعقوبة</div>
          <div class="result-value"><strong>${escapeHtml(v.penaltyArticle)}</strong></div>
        </div>
        <div class="result-item">
          <div class="result-label">العقوبة والغرامة القانونية</div>
          <div class="result-value">${escapeHtml(v.fineRange)}</div>
        </div>
        <div class="result-item">
          <div class="result-label">التدبير التحفظي والإجراء الميداني</div>
          <div class="result-value">${escapeHtml(v.precautionaryMeasure)}</div>
        </div>
        <div class="result-item">
          <div class="result-label">وضعية غرامة الصلح</div>
          <div class="result-value">
            ${
              isExcluded
                ? `<strong style="color: var(--danger);">⛔ مخالفة مستبعدة من غرامة الصلح بقوة القانون — تُحال وجوباً للمتابعة القضائية.</strong><br/><span style="font-size:0.84rem;">${escapeHtml(v.settlementAmount)}</span>`
                : `<strong style="color: var(--success);">✅ مؤهلة لغرامة الصلح مبدئياً (في غياب موانع العود أو التعدد أو الضرر):</strong><br/>${escapeHtml(v.settlementAmount)}`
            }
          </div>
        </div>
      </div>

      ${
        deadlines.length
          ? `<div class="alert alert-info" style="margin-top:10px;">
              <strong>⏱️ الآجال القانونية المرتبطة:</strong>
              ${deadlines.map((d) => `<div>• <strong>${escapeHtml(d.title)}:</strong> ${escapeHtml(d.duration)} (${escapeHtml(d.article)})</div>`).join('')}
            </div>`
          : ''
      }

      <div class="btn-row" style="margin-top: 12px;">
        <button class="btn btn-primary" type="button" id="resultAddToInspectionBtn">➕ إضافة مباشرة إلى بطاقة المعاينة</button>
        <button class="btn btn-secondary btn-sm" type="button" id="resultCopyTextBtn">📋 نسخ التكييف</button>
      </div>
    </div>
  `;

  $('resultAddToInspectionBtn').addEventListener('click', () => {
    addViolationToInspection(v.id, { switchAfter: false });
  });

  $('resultCopyTextBtn').addEventListener('click', () => {
    const txt = [
      `المخالفة: ${v.title}`,
      `القانون: ${v.lawName} (${v.lawCode})`,
      `التكييف الرسمي: ${v.officialWording}`,
      `مواد الإلزام: ${(v.obligationArticles || []).join('، ')}`,
      `مادة العقوبة: ${v.penaltyArticle}`,
      `الغرامة/العقوبة: ${v.fineRange}`,
      `التدبير التحفظي: ${v.precautionaryMeasure}`,
      `الصلح: ${v.settlementAmount}`
    ].join('\n');
    navigator.clipboard?.writeText(txt).then(
      () => showToast('تم نسخ التكييف القانوني إلى الحافظة.'),
      () => showToast('تعذر النسخ التلقائي.')
    );
  });

  updateRecidivismCalculator();
  if (scrollIntoView) {
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/* ==================== Calculator: Settlement, Recidivism & Real Dates ==================== */

function getRecidivismFlags() {
  return {
    isRecidivist: $('flagRecidivist').checked,
    hasMultipleOffenses: $('flagMultiple').checked,
    hasHarm: $('flagHarm').checked
  };
}

function updateRecidivismCalculator() {
  const violation = state.currentViolationId
    ? getViolationById(state.legalDB, state.currentViolationId)
    : null;

  $('calcLinkedViolationLabel').textContent = violation
    ? `مرتبطة تلقائياً بالمخالفة: «${violation.title}» (${violation.lawCode})`
    : 'مرتبطة تلقائياً بالمخالفة المختارة وبعدد المخالفات في بطاقة المعاينة.';

  const res = evaluateRecidivism(violation, getRecidivismFlags(), state.legalDB);
  const out = $('recidivismOutput');

  out.innerHTML = `
    <div class="alert alert-${res.summaryTone}" style="margin-top: 10px;">
      <div style="font-weight: 800; margin-bottom: 4px;">${escapeHtml(res.summaryBadge)}</div>
      <div style="font-size: 0.86rem;">${escapeHtml(res.actionGuidance)}</div>
      ${
        res.reasons.length
          ? `<ul style="margin: 8px 0 0; padding-right: 18px; font-size: 0.83rem;">
              ${res.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
            </ul>`
          : ''
      }
    </div>
  `;

  $('deadlinesGrid').innerHTML = (res.deadlines || [])
    .map(
      (d) => `
      <div class="deadline-card">
        <div class="deadline-title">${escapeHtml(d.title)}</div>
        <div class="deadline-value">${escapeHtml(d.duration)}</div>
        <div class="deadline-meta">${escapeHtml(d.article)}</div>
        <div class="deadline-note">${escapeHtml(d.note)}</div>
      </div>
    `
    )
    .join('');

  renderInspectionPreview();
}

function updateDateCalculators() {
  // 1) 5-year recidivism window
  const prevVal = $('prevPenaltyEndDateInput').value;
  const recBox = $('recidivismDateResult');
  if (prevVal) {
    const calc = calculateRecidivismWindow(prevVal);
    if (calc) {
      if (calc.inWindow) {
        recBox.innerHTML = `<strong style="color: var(--danger);">🚨 داخل مهلة العود (5 سنوات)!</strong><br/>تنتهي المهلة يوم: <strong>${escapeHtml(calc.windowEndFormatted)}</strong> (متبقي <strong>${calc.remainingDays} يوماً</strong>).`;
        if (!$('flagRecidivist').checked) {
          $('flagRecidivist').checked = true;
          updateRecidivismCalculator();
        }
      } else {
        recBox.innerHTML = `<strong style="color: var(--success);">✅ خارج مهلة العود (انقضت الـ 5 سنوات).</strong><br/>انتهت المهلة بتاريخ: ${escapeHtml(calc.windowEndFormatted)} (منذ ${calc.expiredSinceDays} يوماً).`;
      }
    }
  } else {
    recBox.textContent = 'أدخل تاريخ انقضاء العقوبة السابقة للتحقق من بقاء المخالف داخل مهلة 5 سنوات (المادة 85).';
  }

  // 2) Statutory deadlines from inspection date
  const inspVal = $('inspectionDateCalcInput').value || todayIsoDate();
  const w7 = addAlgerianBusinessDays(inspVal, 7);
  const c15 = addCalendarDays(inspVal, 15);
  const c30 = addCalendarDays(inspVal, 30);

  $('deadlinesDateResult').innerHTML = `
    <div>• <strong>السحب المؤقت (7 أيام عمل — م59، دون جمعة/سبت):</strong> ${escapeHtml(w7?.formatted || '—')}</div>
    <div>• <strong>أقصى أجل غلق إداري ق 09-03 (15 يوماً — م65):</strong> ${escapeHtml(c15?.formatted || '—')}</div>
    <div>• <strong>أقصى أجل غلق إداري ق 04-02 / المداومة (30 يوماً):</strong> ${escapeHtml(c30?.formatted || '—')}</div>
  `;
}

/* ==================== Cold Chain Temperature Checker (Decree 17-140) ==================== */

function initTemperatureModal() {
  const modal = $('tempModal');
  const select = $('tempCategorySelect');
  const input = $('tempReadingInput');
  const rules = state.legalDB.temperatureReference || [];

  select.innerHTML = rules
    .map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.category)} (${escapeHtml(r.legalRange)})</option>`)
    .join('');

  $('tempReferenceTableWrap').innerHTML = `
    <table class="ref-table">
      <thead>
        <tr>
          <th>فئة المادة الغذائية</th>
          <th>الدرجة القانونية</th>
          <th>ملاحظة ميدانية</th>
        </tr>
      </thead>
      <tbody>
        ${rules
          .map(
            (r) => `
            <tr>
              <td><strong>${escapeHtml(r.category)}</strong></td>
              <td style="white-space:nowrap; font-weight:800; color:var(--emerald);">${escapeHtml(r.legalRange)}</td>
              <td>${escapeHtml(r.note)}</td>
            </tr>
          `
          )
          .join('')}
      </tbody>
    </table>
  `;

  const runCheck = () => {
    const rule = rules.find((r) => r.id === select.value);
    const valStr = input.value;
    const box = $('tempCheckVerdict');
    if (!rule || valStr === '') {
      box.innerHTML = `<div class="alert alert-info">أدخل درجة الحرارة المقاسة بالمحرار الميداني (°C) للتحقق الفوري وفق المرسوم التنفيذي 17-140.</div>`;
      return;
    }
    const res = evaluateTemperature(rule, Number(valStr));
    if (!res) return;
    box.innerHTML = `
      <div class="alert alert-${res.compliant ? 'success' : 'danger'}">
        <div style="font-weight:800;">${escapeHtml(res.message)}</div>
        ${
          !res.compliant
            ? `<div class="btn-row" style="margin-top: 8px;">
                <button id="tempClassifyBtn" class="btn btn-danger btn-sm" type="button">⚖️ تكييف مخالفة سلسلة التبريد</button>
                <button id="tempAddInspectionBtn" class="btn btn-primary btn-sm" type="button">➕ إضافة مباشرة لبطاقة المعاينة</button>
              </div>`
            : ''
        }
      </div>
    `;
    if (!res.compliant) {
      $('tempClassifyBtn')?.addEventListener('click', () => {
        modal.hidden = true;
        switchTab('wizard');
        showViolationResult(rule.violationId);
      });
      $('tempAddInspectionBtn')?.addEventListener('click', () => {
        const noteEl = $('inspectorNoteInput');
        const tempNote = `قراءة المحرار الميداني لـ (${rule.category}): ${res.measured}°م (الحد القانوني: ${rule.legalRange} — المرسوم 17-140).`;
        noteEl.value = noteEl.value.trim() ? `${noteEl.value.trim()}\n${tempNote}` : tempNote;
        addViolationToInspection(rule.violationId, { switchAfter: true });
        modal.hidden = true;
      });
    }
  };

  select.addEventListener('change', runCheck);
  input.addEventListener('input', runCheck);
  runCheck();

  const openModal = () => {
    modal.hidden = false;
    input.focus();
  };
  $('tempToolBtn').addEventListener('click', openModal);
  $('openTempCheckerInlineBtn').addEventListener('click', openModal);
  $('tempModalCloseBtn').addEventListener('click', () => {
    modal.hidden = true;
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.hidden = true;
  });
}

/* ==================== TAB 2: Instant Offline Search ==================== */

function runSearch() {
  const query = $('searchInput').value;
  const { violations, articles } = searchLegalData(state.legalDB, query, state.searchLawFilter);

  $('searchSummary').textContent = `النتائج: ${violations.length} حالة مخالفة ميدانية • ${articles.length} مادة قانونية.`;

  const vList = $('searchViolationsList');
  if (violations.length === 0) {
    vList.innerHTML = `<div class="card"><p class="section-desc">لا توجد مخالفات مطابقة لعبارة البحث.</p></div>`;
  } else {
    vList.innerHTML = violations
      .map(
        (v) => `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              ${lawCodeBadgeHtml(v.lawCode)}
              ${severityBadgeHtml(v.severity)}
              ${
                v.lawCode === '21-15'
                  ? '<span class="badge badge-danger">🚨 متابعة قضائية وجوبية</span>'
                  : v.settlementEligible
                    ? '<span class="badge badge-success">صلح ممكن</span>'
                    : '<span class="badge badge-danger">غير قابلة للصلح</span>'
              }
            </div>
          </div>
          <h3 style="margin:0 0 4px; font-size:0.98rem; color:var(--slate);">${escapeHtml(v.title)}</h3>
          <p class="section-desc" style="margin-bottom:6px;">${escapeHtml(v.officialWording)}</p>
          <div style="font-size:0.83rem; margin-bottom:8px;">
            <strong>العقوبة:</strong> ${escapeHtml(v.penaltyArticle)} — ${escapeHtml(v.fineRange)}
          </div>
          <div class="btn-row">
            <button class="btn btn-primary btn-sm" type="button" data-search-add="${escapeHtml(v.id)}">➕ إضافة مباشرة إلى بطاقة المعاينة</button>
            <button class="btn btn-secondary btn-sm" type="button" data-search-open="${escapeHtml(v.id)}">⚖️ فتح التكييف والحاسبة</button>
          </div>
        </div>
      `
      )
      .join('');

    vList.querySelectorAll('[data-search-add]').forEach((btn) => {
      btn.addEventListener('click', () => addViolationToInspection(btn.dataset.searchAdd, { switchAfter: false }));
    });
    vList.querySelectorAll('[data-search-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab('wizard');
        showViolationResult(btn.dataset.searchOpen);
      });
    });
  }

  const aList = $('searchArticlesList');
  if (articles.length > 0 && query.trim()) {
    aList.innerHTML = `
      <h3 class="section-title" style="font-size: 1rem; margin: 14px 0 8px;">📖 المواد القانونية المطابقة (${articles.length})</h3>
      ${articles
        .slice(0, 15)
        .map(
          (a) => `
          <div class="card card-alt">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin-bottom:4px;">
              ${lawCodeBadgeHtml(a.lawCode)}
              <span class="badge badge-neutral">${escapeHtml(a.statusBadge || a.law)}</span>
            </div>
            <h4 style="margin:0 0 4px; font-size:0.95rem;">${escapeHtml(a.number)} — ${escapeHtml(a.title)}</h4>
            <p class="section-desc" style="color:var(--text);">${escapeHtml(a.text)}</p>
          </div>
        `
        )
        .join('')}
    `;
  } else {
    aList.innerHTML = '';
  }
}

function initSearchTab() {
  $('searchInput').addEventListener('input', runSearch);

  $('searchLawFilterChips').querySelectorAll('[data-law]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.searchLawFilter = btn.dataset.law;
      $('searchLawFilterChips').querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      runSearch();
    });
  });

  $('quickSearchChips').querySelectorAll('[data-query]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('searchInput').value = btn.dataset.query;
      runSearch();
    });
  });
}

/* ==================== TAB 3: Camera & Hybrid Vision ==================== */

async function handleImageSelected(file) {
  if (!file) return;
  try {
    showToast('جاري ضغط الصورة وختم التاريخ والوقت محلياً...');
    const processed = await compressAndStampImage(file);
    const saved = await savePhoto({
      ...processed,
      aiStatus: 'offline_queued'
    });
    state.photosCache.unshift(saved);
    renderPhotosGrid();
    showToast(`تم حفظ الصورة محلياً (${saved.sizeKb} ك.ب).`);
  } catch (err) {
    showToast(err.message || 'تعذر معالجة الصورة.');
  }
}

function renderPhotosGrid() {
  const grid = $('photosGrid');
  const photos = state.photosCache;
  const queuedCount = photos.filter((p) => p.aiStatus === 'offline_queued').length;
  $('photoQueueStatus').textContent = `إجمالي الصور المحفوظة محلياً: ${photos.length} • في قائمة انتظار التحليل الذكي: ${queuedCount}`;

  if (photos.length === 0) {
    grid.innerHTML = `<div class="card"><p class="section-desc">لم يتم التقاط أي صور بعد. جميع الصور تُضغط وتُحفظ في جهازك فقط.</p></div>`;
    return;
  }

  grid.innerHTML = photos
    .map((p) => {
      const isAttached = state.attachedPhotoIds.includes(p.id);
      const ai = p.aiResult;
      const suggestedV = ai?.suggested_violation_id ? getViolationById(state.legalDB, ai.suggested_violation_id) : null;

      return `
        <div class="card photo-card">
          <img src="${p.dataUrl}" alt="صورة معاينة ميدانية" class="photo-thumb" />
          <div class="photo-meta">
            <span>🕒 ${escapeHtml(formatDateTimeAr(p.capturedAt))}</span>
            <span>📦 ${p.sizeKb} KB</span>
          </div>
          ${
            ai
              ? `<div class="alert alert-info" style="font-size:0.8rem; margin:8px 0;">
                  <div><strong>التحليل البصري (${escapeHtml(ai.provider || 'استرشادي')}):</strong> ${escapeHtml(ai.summary)}</div>
                  <div>• تاريخ الصلاحية: <strong>${escapeHtml(ai.dlc_dluo)}</strong> ${ai.is_expired === true ? '(⚠️ منتهي!)' : ''}</div>
                  <div>• الوسم بالعربية: <strong>${ai.has_arabic_label === 'yes' ? 'موجود' : ai.has_arabic_label === 'no' ? 'غير ظاهر' : 'غير واضح'}</strong></div>
                  ${ai.price_display_status !== 'not_applicable' ? `<div>• إشهار السعر: <strong>${ai.price_display_status === 'visible' ? 'ظاهر' : 'غائب'}</strong></div>` : ''}
                  ${ai.visible_defects?.length ? `<div>• ملاحظات ظاهرة: ${escapeHtml(ai.visible_defects.join('، '))}</div>` : ''}
                  ${
                    suggestedV
                      ? `<div style="margin-top:6px;">
                          <button class="btn btn-primary btn-sm" type="button" data-ai-add-vid="${escapeHtml(suggestedV.id)}">
                            ➕ إضافة المخالفة المقترحة: ${escapeHtml(suggestedV.title.slice(0, 42))}
                          </button>
                        </div>`
                      : ''
                  }
                </div>`
              : ''
          }
          <div class="btn-row" style="margin-top:8px;">
            <button class="btn ${isAttached ? 'btn-primary' : 'btn-outline-emerald'} btn-sm" type="button" data-attach-photo="${escapeHtml(p.id)}">
              ${isAttached ? '✓ مرفقة بالمعاينة' : '📎 إرفاق بالمعاينة'}
            </button>
            <button class="btn btn-secondary btn-sm" type="button" data-analyze-photo="${escapeHtml(p.id)}">
              🤖 تحليل بصري (أونلاين)
            </button>
            <button class="btn btn-danger btn-sm" type="button" data-delete-photo="${escapeHtml(p.id)}">🗑️</button>
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-attach-photo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.attachPhoto;
      if (state.attachedPhotoIds.includes(id)) {
        state.attachedPhotoIds = state.attachedPhotoIds.filter((x) => x !== id);
      } else {
        state.attachedPhotoIds.push(id);
      }
      renderPhotosGrid();
      renderAttachedPhotosPreview();
      renderInspectionPreview();
    });
  });

  grid.querySelectorAll('[data-analyze-photo]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.analyzePhoto;
      const photo = state.photosCache.find((x) => x.id === id);
      if (!photo) return;
      btn.disabled = true;
      btn.textContent = '⏳ جاري التحليل...';
      try {
        const validIds = state.legalDB.violations.map((v) => v.id);
        const result = await runOnlineVisionAnalysis(photo.dataUrl, validIds, state.customVisionEndpoint);
        await updatePhotoAIResult(id, 'analyzed', result);
        photo.aiStatus = 'analyzed';
        photo.aiResult = result;
        renderPhotosGrid();
        showToast('تم إتمام التحليل البصري الاسترشادي.');
      } catch (err) {
        showToast(err.message || 'تعذر التحليل البصري.');
        btn.disabled = false;
        btn.textContent = '🤖 تحليل بصري (أونلاين)';
      }
    });
  });

  grid.querySelectorAll('[data-ai-add-vid]').forEach((btn) => {
    btn.addEventListener('click', () => addViolationToInspection(btn.dataset.aiAddVid, { switchAfter: false }));
  });

  grid.querySelectorAll('[data-delete-photo]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deletePhoto;
      await deletePhoto(id);
      state.photosCache = state.photosCache.filter((p) => p.id !== id);
      state.attachedPhotoIds = state.attachedPhotoIds.filter((x) => x !== id);
      renderPhotosGrid();
      renderAttachedPhotosPreview();
      renderInspectionPreview();
      showToast('تم حذف الصورة محلياً.');
    });
  });
}

function initCameraTab() {
  $('cameraMainDisclaimer').textContent = CAMERA_DISCLAIMER;

  $('cameraCaptureInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImageSelected(file);
    e.target.value = '';
  });
  $('galleryPickInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImageSelected(file);
    e.target.value = '';
  });

  $('aiEndpointInput').value = state.customVisionEndpoint || '';
  $('saveEndpointBtn').addEventListener('click', async () => {
    const val = $('aiEndpointInput').value.trim();
    state.customVisionEndpoint = val;
    await setSetting('customVisionEndpoint', val);
    showToast(val ? 'تم حفظ رابط نقطة التحليل الخاصة بنجاح.' : 'تم المسح — سيتم استخدام الوضع الاحتياطي عند الطلب.');
  });
}

/* ==================== TAB 4: Official Inspection Card (A4) & Archive & Backup ==================== */

function populateViolationDropdown() {
  const select = $('addViolationSelect');
  const groups = {};
  for (const v of state.legalDB.violations) {
    const k = v.lawCode || '09-03';
    if (!groups[k]) groups[k] = [];
    groups[k].push(v);
  }
  select.innerHTML = Object.entries(groups)
    .map(
      ([lawCode, list]) => `
      <optgroup label="القانون ${escapeHtml(lawCode)}">
        ${list.map((v) => `<option value="${escapeHtml(v.id)}">[${escapeHtml(lawCode)}] ${escapeHtml(v.title)}</option>`).join('')}
      </optgroup>
    `
    )
    .join('');
}

function syncMultipleOffensesFlag() {
  const multiple = state.selectedViolationIds.length > 1;
  $('flagMultiple').checked = multiple;
  updateRecidivismCalculator();
}

function addViolationToInspection(violationId, { switchAfter = false } = {}) {
  const v = getViolationById(state.legalDB, violationId);
  if (!v) return;
  if (!state.selectedViolationIds.includes(v.id)) {
    state.selectedViolationIds.push(v.id);
    // Auto-fill precautionary measure if empty
    const mInput = $('measureTakenInput');
    if (mInput && !mInput.value.trim()) {
      mInput.value = v.precautionaryMeasure;
    }
    showToast(`تمت إضافة «${v.title.slice(0, 36)}» إلى بطاقة المعاينة.`);
  } else {
    showToast('هذه المخالفة مضافة مسبقاً في بطاقة المعاينة.');
  }
  state.currentViolationId = v.id;
  updateNavBadge();
  renderSelectedViolationsBox();
  syncMultipleOffensesFlag();
  renderInspectionPreview();
  if (switchAfter) switchTab('inspections');
}

function renderSelectedViolationsBox() {
  const box = $('selectedViolationsBox');
  if (state.selectedViolationIds.length === 0) {
    box.innerHTML = `<p class="section-desc" style="margin-bottom:10px;">لم تُضف أي مخالفات بعد. يمكنك الإضافة من هنا أو عبر زر «➕ إضافة مباشرة إلى بطاقة المعاينة» في التكييف والبحث.</p>`;
    return;
  }

  box.innerHTML = state.selectedViolationIds
    .map((id) => {
      const v = getViolationById(state.legalDB, id);
      if (!v) return '';
      return `
        <div class="selected-violation-chip">
          <div>
            ${lawCodeBadgeHtml(v.lawCode)}
            <strong>${escapeHtml(v.title)}</strong>
            <div style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(v.penaltyArticle)} — ${escapeHtml(v.fineRange)}</div>
          </div>
          <button class="btn btn-danger btn-sm" type="button" data-remove-vid="${escapeHtml(v.id)}">✕</button>
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('[data-remove-vid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedViolationIds = state.selectedViolationIds.filter((x) => x !== btn.dataset.removeVid);
      updateNavBadge();
      renderSelectedViolationsBox();
      syncMultipleOffensesFlag();
      renderInspectionPreview();
    });
  });
}

function renderAttachedPhotosPreview() {
  const box = $('attachedPhotosPreview');
  if (state.attachedPhotoIds.length === 0) {
    box.innerHTML = `<span class="section-desc">لا توجد صور مرفقة حالياً.</span>`;
    return;
  }
  box.innerHTML = state.attachedPhotoIds
    .map((id, idx) => `<span class="badge badge-info">🖼️ صورة #${idx + 1}</span>`)
    .join('');
}

function getFormRecord() {
  return {
    inspectionNumber: $('inspectionNumberInput').value.trim() || state.inspectionNumber,
    shopName: $('shopNameInput').value.trim(),
    activity: $('activityInput').value.trim(),
    rcNumber: $('rcNumberInput').value.trim(),
    nifNumber: $('nifNumberInput').value.trim(),
    managerName: $('managerNameInput').value.trim(),
    address: $('addressInput').value.trim(),
    teamMembers: $('teamMembersInput').value.trim(),
    measureTaken: $('measureTakenInput').value.trim(),
    inspectorNote: $('inspectorNoteInput').value.trim(),
    violationIds: [...state.selectedViolationIds],
    photoIds: [...state.attachedPhotoIds],
    recidivismFlags: getRecidivismFlags(),
    createdAt: new Date().toISOString()
  };
}

function renderInspectionPreview() {
  const sheet = $('printPreviewSheet');
  if (!sheet) return;
  const rec = getFormRecord();
  const violations = rec.violationIds.map((id) => getViolationById(state.legalDB, id)).filter(Boolean);
  const attachedPhotos = state.photosCache.filter((p) => rec.photoIds.includes(p.id));
  const flags = rec.recidivismFlags;
  const hasAnyExclusion =
    flags.isRecidivist ||
    flags.hasMultipleOffenses ||
    flags.hasHarm ||
    violations.some((v) => !v.settlementEligible || v.lawCode === '21-15');

  sheet.innerHTML = `
    <div class="print-header">
      <div style="font-size:0.86rem; font-weight:800;">الجمهورية الجزائرية الديمقراطية الشعبية</div>
      <div style="font-size:0.82rem; color:#334155;">وزارة التجارة وترقية الصادرات — الرقابة الاقتصادية وقمع الغش</div>
      <h2 style="margin:6px 0 2px; font-size:1.15rem;">بطاقة معاينة ميدانية أولية (A4)</h2>
      <div style="font-size:0.82rem;">رقم المعاينة: <strong>${escapeHtml(rec.inspectionNumber)}</strong> • التاريخ والتوقيت: <strong>${escapeHtml(formatDateTimeAr(rec.createdAt))}</strong></div>
    </div>

    <table class="print-meta-table">
      <tbody>
        <tr>
          <th>التاجر / التسمية التجارية</th>
          <td>${escapeHtml(rec.shopName || '—')}</td>
          <th>طبيعة النشاط</th>
          <td>${escapeHtml(rec.activity || '—')}</td>
        </tr>
        <tr>
          <th>رقم السجل التجاري (RC)</th>
          <td dir="ltr" style="text-align:right;">${escapeHtml(rec.rcNumber || '—')}</td>
          <th>الرقم الجبائي (NIF)</th>
          <td dir="ltr" style="text-align:right;">${escapeHtml(rec.nifNumber || '—')}</td>
        </tr>
        <tr>
          <th>المسيّر / الحاضر أثناء المعاينة</th>
          <td>${escapeHtml(rec.managerName || '—')}</td>
          <th>العنوان / البلدية / الولاية</th>
          <td>${escapeHtml(rec.address || '—')}</td>
        </tr>
        <tr>
          <th>أعوان الفرقة المعاينة</th>
          <td colspan="3">${escapeHtml(rec.teamMembers || '—')}</td>
        </tr>
      </tbody>
    </table>

    <h3 style="margin:12px 0 6px; font-size:0.95rem;">المخالفات المعايَنة والتكييف القانوني (${violations.length})</h3>
    ${
      violations.length === 0
        ? `<p style="font-size:0.84rem; color:#475569;">لم تُضف مخالفات بعد.</p>`
        : `<table class="print-violations-table">
            <thead>
              <tr>
                <th>#</th>
                <th>القانون</th>
                <th>المخالفة والتكييف الرسمي</th>
                <th>المواد والعقوبة</th>
                <th>الصلح</th>
              </tr>
            </thead>
            <tbody>
              ${violations
                .map(
                  (v, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeHtml(v.lawCode)}</strong></td>
                    <td><strong>${escapeHtml(v.title)}</strong><br/><span>${escapeHtml(v.officialWording)}</span></td>
                    <td>${escapeHtml((v.obligationArticles || []).join('، '))}<br/><strong>${escapeHtml(v.penaltyArticle)}</strong><br/>${escapeHtml(v.fineRange)}</td>
                    <td>${v.lawCode === '21-15' || !v.settlementEligible ? 'غير قابلة للصلح (قضاء)' : 'مؤهلة مبدئياً'}</td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>`
    }

    <div style="margin-top:10px; font-size:0.85rem;">
      <div><strong>وضعية المتابعة والصلح:</strong> ${
        hasAnyExclusion
          ? 'تُستبعد غرامة الصلح (لطبيعة المخالفة أو قيام مانع العود/التعدد/الضرر) — إحالة قضائية.'
          : 'يمكن تطبيق غرامة الصلح في حدود النصوص المنطبقة.'
      }</div>
      <div style="margin-top:4px;"><strong>التدبير التحفظي المتخذ:</strong> ${escapeHtml(rec.measureTaken || '—')}</div>
      <div style="margin-top:4px;"><strong>ملاحظات العون المعاين:</strong> ${escapeHtml(rec.inspectorNote || '—')}</div>
    </div>

    ${
      attachedPhotos.length
        ? `<div style="margin-top:10px;">
            <strong style="font-size:0.85rem;">الصور المرفقة بالمعاينة (${attachedPhotos.length}):</strong>
            <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(150px, 1fr)); gap:8px; margin-top:6px;">
              ${attachedPhotos.map((p) => `<img src="${p.dataUrl}" alt="صورة مرفقة" style="width:100%; border:1px solid #cbd5e1; border-radius:6px;" />`).join('')}
            </div>
          </div>`
        : ''
    }

    <div class="print-signatures">
      <div><strong>توقيع وختم أعوان الفرقة المعاينة:</strong><br/><br/></div>
      <div><strong>توقيع التاجر / المسيّر الحاضر:</strong><br/><br/></div>
    </div>
  `;
}

function buildInspectionPlainText() {
  const rec = getFormRecord();
  const violations = rec.violationIds.map((id) => getViolationById(state.legalDB, id)).filter(Boolean);
  return [
    `=== بطاقة معاينة ميدانية أولية (${rec.inspectionNumber}) ===`,
    `التاريخ: ${formatDateTimeAr(rec.createdAt)}`,
    `التاجر / المحل: ${rec.shopName || '—'}`,
    `النشاط: ${rec.activity || '—'}`,
    `السجل التجاري (RC): ${rec.rcNumber || '—'} | الرقم الجبائي (NIF): ${rec.nifNumber || '—'}`,
    `المسيّر / الحاضر: ${rec.managerName || '—'}`,
    `العنوان: ${rec.address || '—'}`,
    `الفرقة المعاينة: ${rec.teamMembers || '—'}`,
    '',
    `المخالفات (${violations.length}):`,
    ...violations.map(
      (v, i) =>
        `${i + 1}) [${v.lawCode}] ${v.title} — ${v.penaltyArticle} (${v.fineRange})`
    ),
    '',
    `التدبير التحفظي: ${rec.measureTaken || '—'}`,
    `الملاحظات: ${rec.inspectorNote || '—'}`
  ].join('\n');
}

function renderInspectionsArchive() {
  const listEl = $('inspectionsArchiveList');
  const lockedBanner = $('archiveLockedBanner');
  const lockNowBtn = $('lockArchiveNowBtn');

  if (state.pinEnabled && !state.archiveUnlocked) {
    lockedBanner.hidden = false;
    lockNowBtn.hidden = true;
    listEl.innerHTML = '';
    return;
  }

  lockedBanner.hidden = true;
  lockNowBtn.hidden = !state.pinEnabled;

  const items = state.inspectionsCache;
  if (items.length === 0) {
    listEl.innerHTML = `<p class="section-desc">لا توجد معاينات محفوظة في الأرشيف المحلي بعد.</p>`;
    return;
  }

  listEl.innerHTML = items
    .map(
      (item) => `
      <div class="archive-item">
        <div>
          <div style="font-weight:800; color:var(--slate);">
            ${escapeHtml(item.shopName || 'معاينة بدون اسم')}
            <span class="badge badge-neutral" style="margin-right:6px;">${escapeHtml(item.inspectionNumber || '')}</span>
          </div>
          <div class="section-desc">
            ${escapeHtml(item.activity || '—')} • ${escapeHtml(formatDateTimeAr(item.createdAt))} • ${(item.violationIds || []).length} مخالفة
          </div>
        </div>
        <div class="btn-row">
          <button class="btn btn-secondary btn-sm" type="button" data-load-insp="${escapeHtml(item.id)}">فتح</button>
          <button class="btn btn-danger btn-sm" type="button" data-del-insp="${escapeHtml(item.id)}">حذف</button>
        </div>
      </div>
    `
    )
    .join('');

  listEl.querySelectorAll('[data-load-insp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.inspectionsCache.find((x) => x.id === btn.dataset.loadInsp);
      if (!item) return;
      state.inspectionNumber = item.inspectionNumber || generateInspectionNumber();
      $('inspectionNumberInput').value = state.inspectionNumber;
      $('shopNameInput').value = item.shopName || '';
      $('activityInput').value = item.activity || '';
      $('activityInput').dataset.autofilled = 'false';
      $('rcNumberInput').value = item.rcNumber || '';
      $('nifNumberInput').value = item.nifNumber || '';
      $('managerNameInput').value = item.managerName || '';
      $('addressInput').value = item.address || '';
      $('teamMembersInput').value = item.teamMembers || state.defaultTeamMembers || '';
      $('measureTakenInput').value = item.measureTaken || '';
      $('inspectorNoteInput').value = item.inspectorNote || '';
      state.selectedViolationIds = Array.isArray(item.violationIds) ? [...item.violationIds] : [];
      state.attachedPhotoIds = Array.isArray(item.photoIds) ? [...item.photoIds] : [];
      updateNavBadge();
      renderSelectedViolationsBox();
      renderAttachedPhotosPreview();
      syncMultipleOffensesFlag();
      renderInspectionPreview();
      showToast('تم تحميل بطاقة المعاينة.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  listEl.querySelectorAll('[data-del-insp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await deleteInspection(btn.dataset.delInsp);
      state.inspectionsCache = state.inspectionsCache.filter((x) => x.id !== btn.dataset.delInsp);
      renderInspectionsArchive();
      showToast('تم حذف المعاينة من الأرشيف المحلي.');
    });
  });
}

function resetInspectionForm() {
  state.inspectionNumber = generateInspectionNumber();
  $('inspectionNumberInput').value = state.inspectionNumber;
  $('shopNameInput').value = '';
  $('activityInput').value = '';
  $('activityInput').dataset.autofilled = 'false';
  $('rcNumberInput').value = '';
  $('nifNumberInput').value = '';
  $('managerNameInput').value = '';
  $('addressInput').value = '';
  $('teamMembersInput').value = state.defaultTeamMembers || '';
  $('measureTakenInput').value = '';
  $('inspectorNoteInput').value = '';
  state.selectedViolationIds = [];
  state.attachedPhotoIds = [];
  updateNavBadge();
  renderSelectedViolationsBox();
  renderAttachedPhotosPreview();
  syncMultipleOffensesFlag();
  renderInspectionPreview();
}

function initInspectionsTab() {
  $('inspectionNumberInput').value = state.inspectionNumber;
  $('teamMembersInput').value = state.defaultTeamMembers || '';
  populateViolationDropdown();

  const liveFields = [
    'shopNameInput',
    'activityInput',
    'rcNumberInput',
    'nifNumberInput',
    'managerNameInput',
    'addressInput',
    'teamMembersInput',
    'measureTakenInput',
    'inspectorNoteInput'
  ];
  liveFields.forEach((id) => {
    $(id).addEventListener('input', () => {
      if (id === 'activityInput') $(id).dataset.autofilled = 'false';
      renderInspectionPreview();
    });
  });

  $('saveDefaultTeamBtn').addEventListener('click', async () => {
    const val = $('teamMembersInput').value.trim();
    state.defaultTeamMembers = val;
    await setSetting('defaultTeamMembers', val);
    showToast('تم حفظ أسماء ورتب الفرقة لتُملأ تلقائياً في كل معاينة.');
  });

  $('addViolationBtn').addEventListener('click', () => {
    const vid = $('addViolationSelect').value;
    if (vid) addViolationToInspection(vid, { switchAfter: false });
  });

  $('saveInspectionBtn').addEventListener('click', async () => {
    const rec = getFormRecord();
    if (!rec.shopName && rec.violationIds.length === 0) {
      showToast('يرجى إدخال اسم التاجر أو إضافة مخالفة واحدة على الأقل قبل الحفظ.');
      return;
    }
    const saved = await saveInspection(rec);
    state.inspectionsCache.unshift(saved);
    renderInspectionsArchive();
    showToast(`تم حفظ بطاقة المعاينة (${saved.inspectionNumber}) في الأرشيف المحلي.`);
  });

  $('copyInspectionBtn').addEventListener('click', () => {
    navigator.clipboard?.writeText(buildInspectionPlainText()).then(
      () => showToast('تم نسخ نص بطاقة المعاينة.'),
      () => showToast('تعذر النسخ التلقائي.')
    );
  });

  $('printInspectionBtn').addEventListener('click', () => {
    renderInspectionPreview();
    window.print();
  });

  $('clearFormBtn').addEventListener('click', () => {
    resetInspectionForm();
    showToast('تم فتح بطاقة معاينة جديدة.');
  });

  // JSON Backup Export
  $('exportBackupBtn').addEventListener('click', async () => {
    try {
      const includePhotos = $('backupIncludePhotos').checked;
      const data = await exportBackupJSON({ includePhotos });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `el-aoun-dz-backup-${todayIsoDate()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`تم تصدير النسخة الاحتياطية (${data.inspections.length} معاينة${includePhotos ? ` و${data.photos.length} صورة` : ''}).`);
    } catch (err) {
      showToast(err.message || 'تعذر تصدير النسخة الاحتياطية.');
    }
  });

  // JSON Backup Restore
  $('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const { importedInspections, importedPhotos } = await importBackupJSON(parsed);
      state.inspectionsCache = await getAllInspections();
      state.photosCache = await getAllPhotos();
      state.defaultTeamMembers = await getSetting('defaultTeamMembers', '');
      if (state.defaultTeamMembers && !$('teamMembersInput').value.trim()) {
        $('teamMembersInput').value = state.defaultTeamMembers;
      }
      renderInspectionsArchive();
      renderPhotosGrid();
      showToast(`تمت الاستعادة بنجاح: ${importedInspections} معاينة و${importedPhotos} صورة.`);
    } catch (err) {
      showToast(err.message || 'تعذر استعادة ملف النسخة الاحتياطية.');
    }
  });

  renderSelectedViolationsBox();
  renderAttachedPhotosPreview();
  renderInspectionPreview();
}

/* ==================== PIN Lock Modal (SHA-256 + Double-Confirm Wipe Reset) ==================== */

function updatePinButtonUi() {
  $('pinBtnIcon').textContent = state.pinEnabled ? '🔒' : '🔓';
}

function openPinModal(mode) {
  state.pinModalMode = mode;
  const modal = $('pinModal');
  const title = $('pinModalTitle');
  const desc = $('pinModalDesc');
  const input = $('pinInput');
  const errEl = $('pinErrorMsg');
  const disableBtn = $('pinDisableBtn');
  const resetWipeBtn = $('pinResetWipeBtn');

  input.value = '';
  errEl.hidden = true;

  if (mode === 'unlock') {
    title.textContent = 'فتح الأرشيف المحلي';
    desc.textContent = 'أدخل رمز الـ PIN المكون من 4 أرقام لعرض المعاينات المحفوظة.';
    disableBtn.hidden = true;
    resetWipeBtn.hidden = false;
  } else {
    title.textContent = state.pinEnabled ? 'تغيير أو إلغاء قفل الأرشيف (PIN)' : 'تفعيل قفل الأرشيف برمز PIN';
    desc.textContent = state.pinEnabled
      ? 'أدخل رمزاً جديداً من 4 أرقام لتغييره، أو اضغط «إلغاء القفل».'
      : 'أنشئ رمزاً من 4 أرقام لحماية عرض أرشيف المعاينات على جهازك.';
    disableBtn.hidden = !state.pinEnabled;
    resetWipeBtn.hidden = !state.pinEnabled;
  }

  modal.hidden = false;
  input.focus();
}

async function handleForgotPinWipeFlow() {
  const step1 = window.confirm(
    'تحذير أول: عند إعادة ضبط قفل الـ PIN سيتم مسح جميع المعاينات والصور المحفوظة محلياً نهائياً حفاظاً على خصوصية البيانات. هل تريد المتابعة؟'
  );
  if (!step1) return;
  const step2 = window.confirm(
    'تأكيد نهائي: هل أنت متأكد 100% من رغبتك في مسح الأرشيف المحلي بالكامل وإلغاء رمز الـ PIN؟ لا يمكن التراجع عن هذا الإجراء.'
  );
  if (!step2) return;

  await resetPinAndWipeArchive();
  state.pinEnabled = false;
  state.archiveUnlocked = true;
  state.inspectionsCache = [];
  state.photosCache = [];
  state.attachedPhotoIds = [];
  $('pinModal').hidden = true;
  updatePinButtonUi();
  renderInspectionsArchive();
  renderPhotosGrid();
  renderAttachedPhotosPreview();
  showToast('تمت إعادة ضبط القفل ومسح الأرشيف المحلي بنجاح.');
}

function initPinControls() {
  updatePinButtonUi();

  $('pinSettingsBtn').addEventListener('click', () => openPinModal('setup'));
  $('unlockArchiveBtn').addEventListener('click', () => openPinModal('unlock'));
  $('forgotPinBannerBtn').addEventListener('click', handleForgotPinWipeFlow);
  $('pinResetWipeBtn').addEventListener('click', handleForgotPinWipeFlow);

  $('lockArchiveNowBtn').addEventListener('click', () => {
    state.archiveUnlocked = false;
    renderInspectionsArchive();
    showToast('تم قفل الأرشيف.');
  });

  $('pinCancelBtn').addEventListener('click', () => {
    $('pinModal').hidden = true;
  });

  $('pinDisableBtn').addEventListener('click', async () => {
    await clearPinCode();
    state.pinEnabled = false;
    state.archiveUnlocked = true;
    updatePinButtonUi();
    renderInspectionsArchive();
    $('pinModal').hidden = true;
    showToast('تم إلغاء قفل الأرشيف.');
  });

  $('pinConfirmBtn').addEventListener('click', async () => {
    const val = $('pinInput').value.trim();
    const errEl = $('pinErrorMsg');
    if (!/^\d{4}$/.test(val)) {
      errEl.textContent = 'يرجى إدخال 4 أرقام صحيحة.';
      errEl.hidden = false;
      return;
    }

    try {
      if (state.pinModalMode === 'unlock') {
        const ok = await verifyPinCode(val);
        if (!ok) {
          errEl.textContent = 'الرمز السري غير صحيح.';
          errEl.hidden = false;
          return;
        }
        state.archiveUnlocked = true;
        $('pinModal').hidden = true;
        renderInspectionsArchive();
        showToast('تم فتح الأرشيف بنجاح.');
      } else {
        await setPinCode(val);
        state.pinEnabled = true;
        state.archiveUnlocked = true;
        updatePinButtonUi();
        renderInspectionsArchive();
        $('pinModal').hidden = true;
        showToast('تم حفظ رمز الـ PIN مشفّراً بـ SHA-256.');
      }
    } catch (err) {
      errEl.textContent = err.message || 'تعذر تنفيذ العملية.';
      errEl.hidden = false;
    }
  });
}

/* ==================== TAB 5: Legal Reference (5 Laws + Status Filters) ==================== */

function renderLawsReference() {
  const list = filterArticles(state.legalDB, {
    lawCode: state.lawCodeFilter,
    status: state.lawStatusFilter
  });

  const container = $('lawsReferenceList');
  if (list.length === 0) {
    container.innerHTML = `<div class="card"><p class="section-desc">لا توجد مواد مطابقة للتصفية المختارة.</p></div>`;
    return;
  }

  container.innerHTML = list
    .map((a) => {
      const isRepealed = a.status === 'repealed_2018';
      return `
        <div class="card ${isRepealed ? 'article-repealed' : ''}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              ${lawCodeBadgeHtml(a.lawCode)}
              <span class="badge ${isRepealed ? 'badge-danger' : 'badge-neutral'}">${escapeHtml(a.statusBadge || a.law)}</span>
            </div>
            <span style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(a.chapter || '')}</span>
          </div>
          <h3 style="margin:0 0 6px; font-size:1rem; color:var(--slate);">${escapeHtml(a.number)} — ${escapeHtml(a.title)}</h3>
          <p style="margin:0; font-size:0.88rem; line-height:1.7;">${escapeHtml(a.text)}</p>
        </div>
      `;
    })
    .join('');
}

function initLawsTab() {
  $('lawCodeFilterChips').querySelectorAll('[data-law]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lawCodeFilter = btn.dataset.law;
      $('lawCodeFilterChips').querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      renderLawsReference();
    });
  });

  $('lawStatusFilterChips').querySelectorAll('[data-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lawStatusFilter = btn.dataset.status;
      $('lawStatusFilterChips').querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      renderLawsReference();
    });
  });

  renderLawsReference();
}

/* ==================== Bootstrap ==================== */

async function bootstrap() {
  initTheme();
  initConnectivity();
  registerServiceWorker();
  initNavigation();

  try {
    state.legalDB = await loadAllLegalData();
  } catch (err) {
    showToast('تعذر تحميل قاعدة البيانات القانونية المحلية.');
    console.error(err);
    return;
  }

  $('wizardStatsDesc').textContent =
    `أوفلاين 100% • ${state.legalDB.sectors.length} قطاعات تجارية • ${state.legalDB.violations.length} حالة مخالفة • ${state.legalDB.articles.length} مادة قانونية (5 قوانين).`;

  // Load persisted IndexedDB data
  try {
    state.pinEnabled = await isPinEnabled();
    state.archiveUnlocked = !state.pinEnabled;
    state.customVisionEndpoint = (await getSetting('customVisionEndpoint', '')) || '';
    state.defaultTeamMembers = (await getSetting('defaultTeamMembers', '')) || '';
    state.photosCache = await getAllPhotos();
    state.inspectionsCache = await getAllInspections();
  } catch (err) {
    console.warn('IndexedDB init warning:', err);
  }

  // Init Wizard Dual Mode
  $('modeBySectorBtn').addEventListener('click', () => setWizardMode('sector'));
  $('modeByNatureBtn').addEventListener('click', () => setWizardMode('direct'));
  $('wizardBackToListBtn').addEventListener('click', () => setWizardMode(state.wizardMode));
  $('wizardResetBtn').addEventListener('click', () => setWizardMode(state.wizardMode));

  renderSectorsGrid();
  renderDirectCategoriesGrid();
  setWizardMode('sector');

  // Init Calculator & Date Inputs
  $('flagRecidivist').addEventListener('change', updateRecidivismCalculator);
  $('flagMultiple').addEventListener('change', updateRecidivismCalculator);
  $('flagHarm').addEventListener('change', updateRecidivismCalculator);
  $('prevPenaltyEndDateInput').addEventListener('change', updateDateCalculators);
  $('inspectionDateCalcInput').value = todayIsoDate();
  $('inspectionDateCalcInput').addEventListener('change', updateDateCalculators);
  updateRecidivismCalculator();
  updateDateCalculators();

  // Init Modals & Other Tabs
  initTemperatureModal();
  initSearchTab();
  runSearch();
  initCameraTab();
  renderPhotosGrid();
  initInspectionsTab();
  renderInspectionsArchive();
  initPinControls();
  initLawsTab();
}

bootstrap();
