/**
 * js/app.js
 * وحدة التحكم الرئيسية لتطبيق «العون الذكي» (Offline-First PWA)
 * جميع عناصر الواجهة مبنية بطريقة DOM آمنة (textContent) لمنع أي ثغرة XSS.
 */

import {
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
  verifyPinCode
} from './db.js';

import {
  getViolationById,
  getDeadlinesForViolation,
  searchLegalData,
  evaluateRecidivism,
  filterArticlesByStatus
} from './classifier.js';

import {
  CAMERA_DISCLAIMER,
  compressAndStampImage,
  runOnlineVisionAnalysis
} from './camera.js';

/* ==================== App State ==================== */

const state = {
  lawData: null,
  activeTab: 'wizard',
  wizard: {
    sector: null,
    history: [],
    currentNodeId: null,
    selectedViolationId: null
  },
  recidivismFlags: {
    isRecidivist: false,
    hasMultipleOffenses: false,
    hasHarm: false
  },
  draftInspection: {
    violationIds: [],
    photoIds: []
  },
  photos: [],
  inspections: [],
  pinEnabled: false,
  archiveUnlocked: false,
  pinModalMode: 'setup', // 'setup' | 'unlock' | 'manage'
  lawFilter: 'all',
  aiEndpoint: ''
};

/* ==================== DOM Helpers (Safe) ==================== */

const $ = (id) => document.getElementById(id);

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function clearNode(node) {
  while (node && node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

let toastTimer = null;
function showToast(message) {
  const box = $('toast');
  if (!box) return;
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.hidden = true;
  }, 3200);
}

function formatDateTimeAr(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString('ar-DZ', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso || '';
  }
}

/* ==================== Connectivity & Theme ==================== */

function updateConnectivityUI() {
  const pill = $('connectivityPill');
  const txt = $('connectivityText');
  if (!pill || !txt) return;
  if (navigator.onLine) {
    pill.classList.remove('is-offline');
    txt.textContent = 'متصل — التحليل الذكي متاح';
  } else {
    pill.classList.add('is-offline');
    txt.textContent = 'وضع أوفلاين جاهز';
  }
}

async function initTheme() {
  const saved = await getSetting('theme', null);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = $('themeToggleBtn');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
}

/* ==================== Tab Navigation ==================== */

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.hidden = panel.id !== `tab-${tabName}`;
  });
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  if (tabName === 'inspections') {
    renderInspectionPreview();
    renderArchiveSection();
  } else if (tabName === 'camera') {
    renderPhotosGrid();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ==================== MODULE 1: Smart Qualification Wizard ==================== */

function renderWizardSectors() {
  const container = $('wizardSectorsContainer');
  clearNode(container);
  const sectors = state.lawData?.decisionTree?.sectors || [];
  sectors.forEach((sec) => {
    const btn = el('button', 'sector-card');
    btn.type = 'button';
    btn.appendChild(el('span', 'sector-icon', sec.icon));
    btn.appendChild(el('span', 'sector-title', sec.title));
    btn.appendChild(el('span', 'sector-sub', sec.subtitle));
    btn.addEventListener('click', () => startSectorWizard(sec));
    container.appendChild(btn);
  });
}

function resetWizard() {
  state.wizard = { sector: null, history: [], currentNodeId: null, selectedViolationId: null };
  $('wizardSectorsContainer').hidden = false;
  $('wizardQuestionCard').hidden = true;
  $('wizardResultContainer').hidden = true;
  $('wizardResetBtn').hidden = true;
  renderRecidivismPanel();
}

function startSectorWizard(sector) {
  state.wizard.sector = sector;
  state.wizard.history = [];
  state.wizard.currentNodeId = sector.startNode;
  state.wizard.selectedViolationId = null;

  $('wizardSectorsContainer').hidden = true;
  $('wizardResultContainer').hidden = true;
  $('wizardResetBtn').hidden = false;
  renderWizardQuestion();
}

function renderWizardQuestion() {
  const node = state.lawData?.decisionTree?.nodes?.[state.wizard.currentNodeId];
  if (!node) return;
  $('wizardQuestionCard').hidden = false;
  $('wizardSectorLabel').textContent = `${state.wizard.sector?.icon || ''} ${state.wizard.sector?.title || ''}`;
  $('wizardQuestionText').textContent = node.question;
  $('wizardQuestionHint').textContent = node.hint || '';

  const list = $('wizardOptionsList');
  clearNode(list);

  (node.options || []).forEach((opt) => {
    const toneClass = opt.tone ? `tone-${opt.tone}` : 'tone-neutral';
    const btn = el('button', `option-btn ${toneClass}`);
    btn.type = 'button';
    btn.appendChild(el('span', '', opt.label));
    btn.appendChild(el('span', '', '←'));
    btn.addEventListener('click', () => {
      if (opt.next) {
        state.wizard.history.push(state.wizard.currentNodeId);
        state.wizard.currentNodeId = opt.next;
        renderWizardQuestion();
      } else if (opt.result) {
        state.wizard.history.push(state.wizard.currentNodeId);
        showViolationResult(opt.result);
      }
    });
    list.appendChild(btn);
  });
}

function stepBackWizard() {
  if (state.wizard.history.length === 0) {
    resetWizard();
    return;
  }
  const prevNode = state.wizard.history.pop();
  state.wizard.currentNodeId = prevNode;
  state.wizard.selectedViolationId = null;
  $('wizardResultContainer').hidden = true;
  renderWizardQuestion();
  renderRecidivismPanel();
}

function showViolationResult(violationId) {
  const v = getViolationById(state.lawData, violationId);
  if (!v) return;

  state.wizard.selectedViolationId = v.id;
  $('wizardSectorsContainer').hidden = true;
  $('wizardQuestionCard').hidden = true;
  $('wizardResetBtn').hidden = false;

  const container = $('wizardResultContainer');
  clearNode(container);
  container.hidden = false;

  const card = el('div', 'legal-card');
  const head = el('div', 'legal-card-head');
  head.appendChild(el('h3', '', v.title));
  const sevMap = { critical: '⚠️ خطورة قصوى', high: '🔶 خطورة مرتفعة', medium: '🔷 مخالفة تنظيمية' };
  head.appendChild(el('span', 'badge badge-original', sevMap[v.severity] || 'تكييف قانوني'));
  card.appendChild(head);

  const body = el('div', 'legal-card-body');

  const addRow = (label, value, extraClass = '') => {
    const row = el('div', 'legal-row');
    row.appendChild(el('div', 'legal-row-label', label));
    row.appendChild(el('div', `legal-row-val ${extraClass}`.trim(), value));
    body.appendChild(row);
  };

  addRow('صيغة المخالفة الرسمية المعتمدة:', v.officialWording, 'official-quote');
  addRow('مواد الإلزام القانوني:', (v.obligationArticles || []).join(' • '));
  addRow('مادة العقوبة ومبلغ الغرامة:', `${v.penaltyArticle} — ${v.fineRange}`);
  addRow('التدبير التحفظي الميداني:', v.precautionaryMeasure);
  addRow('أهلية غرامة الصلح (قبل فحص العود):', v.settlementAmount);

  const vDeadlines = getDeadlinesForViolation(state.lawData, v);
  if (vDeadlines.length > 0) {
    const dlText = vDeadlines.map((d) => `${d.title}: ${d.duration} (${d.article})`).join(' | ');
    addRow('الآجال القانونية المرتبطة:', dlText);
  }

  const actions = el('div', 'btn-row');
  actions.style.marginTop = '12px';

  const addBtn = el('button', 'btn btn-primary', '+ إضافة لبطاقة المعاينة');
  addBtn.type = 'button';
  addBtn.addEventListener('click', () => {
    addViolationToDraft(v.id);
    if (!$('measureTakenInput').value.trim()) {
      $('measureTakenInput').value = v.precautionaryMeasure;
    }
    showToast('تمت إضافة المخالفة إلى بطاقة المعاينة.');
    switchTab('inspections');
  });

  const copyBtn = el('button', 'btn btn-secondary', '📋 نسخ التكييف');
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', () => {
    const txt = [
      `المخالفة: ${v.officialWording}`,
      `مواد الإلزام: ${(v.obligationArticles || []).join('، ')}`,
      `العقوبة: ${v.penaltyArticle} — ${v.fineRange}`,
      `التدبير التحفظي: ${v.precautionaryMeasure}`,
      `غرامة الصلح: ${v.settlementAmount}`
    ].join('\n');
    copyText(txt, 'تم نسخ التكييف القانوني.');
  });

  const backBtn = el('button', 'btn btn-secondary', '→ رجوع');
  backBtn.type = 'button';
  backBtn.addEventListener('click', stepBackWizard);

  actions.appendChild(addBtn);
  actions.appendChild(copyBtn);
  actions.appendChild(backBtn);
  body.appendChild(actions);

  card.appendChild(body);
  container.appendChild(card);

  renderRecidivismPanel();
}

/* ==================== MODULE 4: Recidivism, Settlement & Deadlines ==================== */

function renderRecidivismPanel() {
  const currentViolation = state.wizard.selectedViolationId
    ? getViolationById(state.lawData, state.wizard.selectedViolationId)
    : null;

  const evalRes = evaluateRecidivism(currentViolation, state.recidivismFlags, state.lawData);
  const out = $('recidivismOutput');
  clearNode(out);

  const alertBox = el('div', `alert alert-${evalRes.summaryTone}`);
  alertBox.appendChild(el('strong', '', evalRes.summaryBadge));
  const p = el('p', '', evalRes.actionGuidance);
  p.style.margin = '6px 0 0';
  alertBox.appendChild(p);

  if (evalRes.reasons.length > 0) {
    const ul = el('ul');
    ul.style.margin = '8px 0 0';
    ul.style.paddingRight = '18px';
    evalRes.reasons.forEach((r) => ul.appendChild(el('li', '', r)));
    alertBox.appendChild(ul);
  }
  out.appendChild(alertBox);

  const dlGrid = $('deadlinesGrid');
  clearNode(dlGrid);
  evalRes.deadlines.forEach((d) => {
    const box = el('div', 'deadline-box');
    box.appendChild(el('strong', '', d.title));
    box.appendChild(el('span', '', d.duration));
    box.appendChild(el('small', '', `${d.article} — ${d.note}`));
    dlGrid.appendChild(box);
  });
}

/* ==================== MODULE 2: Instant Offline Smart Search ==================== */

function runSearch(query) {
  const { violations, articles } = searchLegalData(state.lawData, query);
  const sum = $('searchSummary');
  sum.textContent = query.trim()
    ? `نتائج البحث عن «${query.trim()}»: ${violations.length} مخالفة ميدانية • ${articles.length} مادة قانونية`
    : `إجمالي قاعدة البيانات الموثّقة: ${violations.length} مخالفة ميدانية • ${articles.length} مادة قانونية`;

  const vList = $('searchViolationsList');
  clearNode(vList);

  if (violations.length > 0) {
    vList.appendChild(el('h3', 'section-title', 'المخالفات الميدانية المطابقة'));
    violations.forEach((v) => {
      const item = el('div', 'result-item');
      const head = el('div', 'result-item-head');
      head.appendChild(el('h4', 'result-item-title', v.title));
      head.appendChild(el('span', 'badge badge-law_18_08', (v.obligationArticles || []).join(' / ')));
      item.appendChild(head);

      const wording = el('p', '', v.officialWording);
      wording.style.margin = '0 0 6px';
      wording.style.fontSize = '0.9rem';
      item.appendChild(wording);

      const pen = el('p', '', `العقوبة: ${v.penaltyArticle} — ${v.fineRange}`);
      pen.style.margin = '0 0 10px';
      pen.style.fontSize = '0.84rem';
      pen.style.color = 'var(--text-muted)';
      item.appendChild(pen);

      const row = el('div', 'btn-row');
      const openBtn = el('button', 'btn btn-outline-emerald btn-sm', 'عرض التكييف الكامل');
      openBtn.type = 'button';
      openBtn.addEventListener('click', () => {
        switchTab('wizard');
        showViolationResult(v.id);
      });

      const addBtn = el('button', 'btn btn-secondary btn-sm', '+ أضف للمعاينة');
      addBtn.type = 'button';
      addBtn.addEventListener('click', () => {
        addViolationToDraft(v.id);
        showToast('أُضيفت المخالفة إلى بطاقة المعاينة.');
      });

      row.appendChild(openBtn);
      row.appendChild(addBtn);
      item.appendChild(row);
      vList.appendChild(item);
    });
  }

  const aList = $('searchArticlesList');
  clearNode(aList);
  if (articles.length > 0) {
    const h = el('h3', 'section-title', 'المواد القانونية المطابقة');
    h.style.marginTop = '14px';
    aList.appendChild(h);
    articles.forEach((a) => aList.appendChild(buildArticleCard(a)));
  }

  if (violations.length === 0 && articles.length === 0) {
    const empty = el('div', 'alert alert-warning', 'لا توجد نتائج مطابقة لهذا البحث. جرّب كلمات أبسط مثل: باتيسري، بايت، لادات، مقلد، وسم، تبريد، غلق، مداومة.');
    vList.appendChild(empty);
  }
}

/* ==================== MODULE 3: Hybrid Camera & Visual Queue ==================== */

async function handleImageFilePicked(file) {
  if (!file) return;
  try {
    showToast('جاري ضغط الصورة وختم التاريخ محلياً...');
    const compressed = await compressAndStampImage(file);
    const saved = await savePhoto({
      ...compressed,
      aiStatus: 'offline_queued',
      aiResult: null
    });
    state.photos.unshift(saved);
    if (!state.draftInspection.photoIds.includes(saved.id)) {
      state.draftInspection.photoIds.push(saved.id);
    }
    renderPhotosGrid();
    renderDraftPhotos();
    showToast(`تم حفظ الصورة محلياً (${saved.sizeKb} KB) وإرفاقها بالمعاينة.`);
  } catch (err) {
    showToast(err.message || 'تعذر معالجة الصورة.');
  }
}

function renderPhotosGrid() {
  const grid = $('photosGrid');
  const qStatus = $('photoQueueStatus');
  clearNode(grid);

  const pendingCount = state.photos.filter((p) => p.aiStatus === 'offline_queued').length;
  qStatus.textContent = `${state.photos.length} صورة محفوظة محلياً • ${pendingCount} في قائمة انتظار التحليل الذكي`;

  if (state.photos.length === 0) {
    const empty = el('div', 'card card-alt', 'لم يتم التقاط أو اختيار أي صور بعد. جميع الصور تُضغط وتُحفظ محلياً داخل جهازك دون الحاجة للإنترنت.');
    grid.appendChild(empty);
    return;
  }

  const validIds = (state.lawData?.violations || []).map((v) => v.id);

  state.photos.forEach((photo) => {
    const card = el('div', 'photo-card');
    const img = el('img');
    img.src = photo.dataUrl;
    img.alt = `صورة معاينة ${formatDateTimeAr(photo.capturedAt)}`;
    card.appendChild(img);

    const body = el('div', 'photo-card-body');
    const meta = el('div', 'result-item-head');
    meta.appendChild(el('small', '', `${formatDateTimeAr(photo.capturedAt)} • ${photo.sizeKb} KB`));

    const badgeText = photo.aiStatus === 'analyzed' ? 'تم التحليل الذكي' : 'في قائمة الانتظار (أوفلاين)';
    const badgeClass = photo.aiStatus === 'analyzed' ? 'badge badge-inserted_2018' : 'badge badge-amended_2015';
    meta.appendChild(el('span', badgeClass, badgeText));
    body.appendChild(meta);

    if (photo.aiResult) {
      const aiBox = el('div', 'ai-box');
      const r = photo.aiResult;
      aiBox.appendChild(el('strong', '', 'نتيجة الفحص البصري الأولي:'));
      const dlcStatus = r.is_expired === true ? '⚠️ منتهي الصلاحية!' : r.is_expired === false ? 'ساري الصلاحية ظاهرياً' : 'غير محدد';
      const arLabelMap = { yes: 'موجود', no: 'غير ظاهر (تحقق من المادة 18)', unclear: 'غير واضح' };

      const lines = [
        `• تاريخ الصلاحية (DLC/DLUO): ${r.dlc_dluo} (${dlcStatus})`,
        `• الوسم باللغة العربية: ${arLabelMap[r.has_arabic_label] || 'غير واضح'}`,
        `• العيوب الظاهرة: ${r.visible_defects.length ? r.visible_defects.join('، ') : 'لم يُرصد عيب بارز'}`,
        `• الملاحظة: ${r.summary}`
      ];
      lines.forEach((ln) => {
        const p = el('div', '', ln);
        p.style.marginTop = '3px';
        aiBox.appendChild(p);
      });

      if (r.suggested_violation_id) {
        const sugV = getViolationById(state.lawData, r.suggested_violation_id);
        if (sugV) {
          const jumpBtn = el('button', 'btn btn-outline-emerald btn-sm', `فتح المسار المقترح: ${sugV.title}`);
          jumpBtn.type = 'button';
          jumpBtn.style.marginTop = '8px';
          jumpBtn.addEventListener('click', () => {
            switchTab('wizard');
            showViolationResult(sugV.id);
          });
          aiBox.appendChild(jumpBtn);
        }
      }
      body.appendChild(aiBox);
      body.appendChild(el('div', 'disclaimer-fixed', CAMERA_DISCLAIMER));
    }

    const actions = el('div', 'btn-row');
    const analyzeBtn = el('button', 'btn btn-primary btn-sm', '✨ تحليل ذكي للصورة');
    analyzeBtn.type = 'button';
    analyzeBtn.addEventListener('click', async () => {
      if (!navigator.onLine) {
        showToast('أنت أوفلاين حالياً — الصورة محفوظة في قائمة الانتظار للتحليل عند عودة الإنترنت.');
        return;
      }
      analyzeBtn.disabled = true;
      analyzeBtn.textContent = 'جاري التحليل...';
      try {
        const aiRes = await runOnlineVisionAnalysis(photo.dataUrl, validIds, state.aiEndpoint);
        await updatePhotoAIResult(photo.id, 'analyzed', aiRes);
        photo.aiStatus = 'analyzed';
        photo.aiResult = aiRes;
        renderPhotosGrid();
        showToast('اكتمل التحليل البصري الأولي.');
      } catch (err) {
        showToast(err.message || 'تعذر تشغيل التحليل الذكي.');
        analyzeBtn.disabled = false;
        analyzeBtn.textContent = '✨ تحليل ذكي للصورة';
      }
    });

    const isAttached = state.draftInspection.photoIds.includes(photo.id);
    const attachBtn = el(
      'button',
      isAttached ? 'btn btn-outline-emerald btn-sm' : 'btn btn-secondary btn-sm',
      isAttached ? '✓ مرفقة بالمعاينة' : '+ إرفاق بالمعاينة'
    );
    attachBtn.type = 'button';
    attachBtn.addEventListener('click', () => {
      if (state.draftInspection.photoIds.includes(photo.id)) {
        state.draftInspection.photoIds = state.draftInspection.photoIds.filter((id) => id !== photo.id);
      } else {
        state.draftInspection.photoIds.push(photo.id);
      }
      renderPhotosGrid();
      renderDraftPhotos();
    });

    const delBtn = el('button', 'btn btn-danger btn-sm', 'حذف');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      await deletePhoto(photo.id);
      state.photos = state.photos.filter((p) => p.id !== photo.id);
      state.draftInspection.photoIds = state.draftInspection.photoIds.filter((id) => id !== photo.id);
      renderPhotosGrid();
      renderDraftPhotos();
      showToast('تم حذف الصورة محلياً.');
    });

    actions.appendChild(analyzeBtn);
    actions.appendChild(attachBtn);
    actions.appendChild(delBtn);
    body.appendChild(actions);

    card.appendChild(body);
    grid.appendChild(card);
  });
}

/* ==================== MODULE 5: Inspection Card, A4 Print & Local Archive ==================== */

function populateViolationDropdown() {
  const select = $('addViolationSelect');
  clearNode(select);
  (state.lawData?.violations || []).forEach((v) => {
    const opt = el('option', '', `${v.title} (${(v.obligationArticles || []).join('، ')})`);
    opt.value = v.id;
    select.appendChild(opt);
  });
}

function addViolationToDraft(violationId) {
  if (!violationId) return;
  if (!state.draftInspection.violationIds.includes(violationId)) {
    state.draftInspection.violationIds.push(violationId);
  }
  renderDraftViolations();
  renderInspectionPreview();
}

function renderDraftViolations() {
  const box = $('selectedViolationsBox');
  clearNode(box);
  if (state.draftInspection.violationIds.length === 0) {
    box.appendChild(el('small', 'section-desc', 'لم تُضف أي مخالفة بعد. اختر مخالفة من القائمة أعلاه أو من معالج التكييف.'));
    return;
  }

  state.draftInspection.violationIds.forEach((id) => {
    const v = getViolationById(state.lawData, id);
    if (!v) return;
    const pill = el('div', 'selected-pill');
    pill.appendChild(el('span', '', `${v.title} — ${v.penaltyArticle}`));
    const rm = el('button', 'btn btn-danger btn-sm', '×');
    rm.type = 'button';
    rm.addEventListener('click', () => {
      state.draftInspection.violationIds = state.draftInspection.violationIds.filter((x) => x !== id);
      renderDraftViolations();
      renderInspectionPreview();
    });
    pill.appendChild(rm);
    box.appendChild(pill);
  });
}

function renderDraftPhotos() {
  const box = $('attachedPhotosPreview');
  clearNode(box);
  const count = state.draftInspection.photoIds.length;
  if (count === 0) {
    box.appendChild(el('small', 'section-desc', 'لا توجد صور مرفقة حالياً (يمكن إرفاق صور من تبويب الكاميرا).'));
    return;
  }
  box.appendChild(el('span', 'badge badge-law_18_08', `📷 ${count} صورة مرفقة ستظهر في بطاقة الطباعة A4`));
}

function collectDraftData() {
  return {
    shopName: $('shopNameInput').value.trim() || 'غير محدد',
    activity: $('activityInput').value.trim() || 'غير محدد',
    address: $('addressInput').value.trim() || 'غير محدد',
    measureTaken: $('measureTakenInput').value.trim() || 'لم يُحدد بعد',
    inspectorNote: $('inspectorNoteInput').value.trim(),
    violationIds: [...state.draftInspection.violationIds],
    photoIds: [...state.draftInspection.photoIds],
    recidivismFlags: { ...state.recidivismFlags },
    createdAt: new Date().toISOString()
  };
}

function renderInspectionPreview(customRecord = null) {
  const rec = customRecord || collectDraftData();
  const sheet = $('printPreviewSheet');
  clearNode(sheet);

  const header = el('div', 'print-sheet-header');
  header.appendChild(el('div', '', 'الجمهورية الجزائرية الديمقراطية الشعبية'));
  header.appendChild(el('h3', '', 'بطاقة معاينة ميدانية وتكييف قانوني أولي'));
  header.appendChild(el('small', '', `تطبيق العون الذكي • القانون 09-03 وتعديلاته (2015 / 2018) • التاريخ: ${formatDateTimeAr(rec.createdAt)}`));
  sheet.appendChild(header);

  const table = el('table', 'print-meta-table');
  const addTr = (thTxt, tdTxt) => {
    const tr = el('tr');
    tr.appendChild(el('th', '', thTxt));
    tr.appendChild(el('td', '', tdTxt));
    table.appendChild(tr);
  };
  addTr('اسم المحل / المتدخل', rec.shopName);
  addTr('النشاط التجاري', rec.activity);
  addTr('العنوان', rec.address);
  addTr('التدبير التحفظي المتخذ', rec.measureTaken);

  const f = rec.recidivismFlags || {};
  const flagsTxt = [
    f.isRecidivist ? 'حالة عود (المادة 85)' : null,
    f.hasMultipleOffenses ? 'تعدد مخالفات' : null,
    f.hasHarm ? 'وجود ضرر للأشخاص/الأملاك' : null
  ]
    .filter(Boolean)
    .join(' • ');
  addTr('موانع غرامة الصلح (المادتان 85-86)', flagsTxt || 'لا توجد موانع مُفعّلة');
  sheet.appendChild(table);

  const vHead = el('h4', '', 'المخالفات المكيّفة قانونياً:');
  vHead.style.margin = '10px 0 8px';
  sheet.appendChild(vHead);

  if (!rec.violationIds || rec.violationIds.length === 0) {
    sheet.appendChild(el('p', '', 'لم تُدرج أي مخالفة في البطاقة بعد.'));
  } else {
    rec.violationIds.forEach((id, idx) => {
      const v = getViolationById(state.lawData, id);
      if (!v) return;
      const box = el('div');
      box.style.border = '1px solid #cbd5e1';
      box.style.borderRadius = '8px';
      box.style.padding = '10px';
      box.style.marginBottom = '8px';
      box.appendChild(el('strong', '', `${idx + 1}. ${v.officialWording}`));
      box.appendChild(el('div', '', `• مواد الإلزام: ${(v.obligationArticles || []).join('، ')}`));
      box.appendChild(el('div', '', `• العقوبة: ${v.penaltyArticle} — ${v.fineRange}`));
      box.appendChild(el('div', '', `• التدبير المرجعي: ${v.precautionaryMeasure}`));
      sheet.appendChild(box);
    });
  }

  if (rec.inspectorNote) {
    const noteBox = el('div');
    noteBox.style.marginTop = '10px';
    noteBox.appendChild(el('strong', '', 'ملاحظات العون الميدانية: '));
    noteBox.appendChild(el('span', '', rec.inspectorNote));
    sheet.appendChild(noteBox);
  }

  const attachedPhotos = (rec.photoIds || [])
    .map((pid) => state.photos.find((p) => p.id === pid))
    .filter(Boolean);

  if (attachedPhotos.length > 0) {
    const phRow = el('div', 'print-photos-row');
    attachedPhotos.forEach((p) => {
      const img = el('img');
      img.src = p.dataUrl;
      img.alt = 'صورة معاينة مرفقة';
      phRow.appendChild(img);
    });
    sheet.appendChild(phRow);
  }
}

function buildPlainTextInspection(rec) {
  const lines = [
    '=== بطاقة معاينة ميدانية (العون الذكي) ===',
    `التاريخ: ${formatDateTimeAr(rec.createdAt)}`,
    `اسم المحل: ${rec.shopName}`,
    `النشاط: ${rec.activity}`,
    `العنوان: ${rec.address}`,
    `التدبير المتخذ: ${rec.measureTaken}`,
    '--- المخالفات المكيّفة ---'
  ];
  (rec.violationIds || []).forEach((id, i) => {
    const v = getViolationById(state.lawData, id);
    if (v) {
      lines.push(`${i + 1}) ${v.officialWording}`);
      lines.push(`   الإلزام: ${(v.obligationArticles || []).join('، ')} | العقوبة: ${v.penaltyArticle} (${v.fineRange})`);
    }
  });
  if (rec.inspectorNote) lines.push(`ملاحظات العون: ${rec.inspectorNote}`);
  return lines.join('\n');
}

function renderArchiveSection() {
  const list = $('inspectionsArchiveList');
  const lockedBanner = $('archiveLockedBanner');
  const lockNowBtn = $('lockArchiveNowBtn');
  clearNode(list);

  if (state.pinEnabled && !state.archiveUnlocked) {
    lockedBanner.hidden = false;
    lockNowBtn.hidden = true;
    return;
  }

  lockedBanner.hidden = true;
  lockNowBtn.hidden = !state.pinEnabled;

  if (state.inspections.length === 0) {
    list.appendChild(el('p', 'section-desc', 'الأرشيف فارغ حالياً. احفظ أي بطاقة معاينة لتظهر هنا محلياً.'));
    return;
  }

  state.inspections.forEach((rec) => {
    const item = el('div', 'result-item');
    const head = el('div', 'result-item-head');
    head.appendChild(el('h4', 'result-item-title', `${rec.shopName} — ${rec.activity}`));
    head.appendChild(el('small', '', formatDateTimeAr(rec.createdAt)));
    item.appendChild(head);

    const meta = el(
      'p',
      '',
      `العنوان: ${rec.address} • المخالفات: ${(rec.violationIds || []).length} • الصور: ${(rec.photoIds || []).length}`
    );
    meta.style.margin = '0 0 8px';
    meta.style.fontSize = '0.84rem';
    meta.style.color = 'var(--text-muted)';
    item.appendChild(meta);

    const row = el('div', 'btn-row');
    const loadBtn = el('button', 'btn btn-outline-emerald btn-sm', 'معاينة وطباعة A4');
    loadBtn.type = 'button';
    loadBtn.addEventListener('click', () => {
      renderInspectionPreview(rec);
      $('printPreviewSheet').scrollIntoView({ behavior: 'smooth' });
      showToast('تم تحميل البطاقة في معاينة الطباعة A4.');
    });

    const delBtn = el('button', 'btn btn-danger btn-sm', 'حذف');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      await deleteInspection(rec.id);
      state.inspections = state.inspections.filter((x) => x.id !== rec.id);
      renderArchiveSection();
      showToast('تم حذف المعاينة من الأرشيف المحلي.');
    });

    row.appendChild(loadBtn);
    row.appendChild(delBtn);
    item.appendChild(row);
    list.appendChild(item);
  });
}

/* ==================== MODULE 6: Legal Reference Browser ==================== */

function buildArticleCard(article) {
  const card = el('div', `result-item ${article.status === 'repealed_2018' ? 'is-repealed' : ''}`.trim());
  const head = el('div', 'result-item-head');
  head.appendChild(el('h4', 'result-item-title', `${article.number} — ${article.title}`));
  head.appendChild(el('span', `badge badge-${article.status}`, article.statusBadge));
  card.appendChild(head);

  const meta = el('div', '', `${article.law} • ${article.chapter}`);
  meta.style.fontSize = '0.78rem';
  meta.style.color = 'var(--text-muted)';
  meta.style.marginBottom = '6px';
  card.appendChild(meta);

  const txt = el('p', '', article.text);
  txt.style.margin = '0';
  txt.style.fontSize = '0.91rem';
  card.appendChild(txt);

  return card;
}

function renderLegalReference() {
  const list = $('lawsReferenceList');
  clearNode(list);
  const items = filterArticlesByStatus(state.lawData, state.lawFilter);
  if (items.length === 0) {
    list.appendChild(el('p', 'section-desc', 'لا توجد مواد ضمن هذا التصنيف.'));
    return;
  }
  items.forEach((a) => list.appendChild(buildArticleCard(a)));
}

/* ==================== PIN Modal Management ==================== */

function openPinModal(mode) {
  state.pinModalMode = mode;
  const modal = $('pinModal');
  const title = $('pinModalTitle');
  const desc = $('pinModalDesc');
  const disableBtn = $('pinDisableBtn');
  const errBox = $('pinErrorMsg');
  const input = $('pinInput');

  errBox.hidden = true;
  input.value = '';

  if (mode === 'unlock') {
    title.textContent = 'فتح أرشيف المعاينات';
    desc.textContent = 'أدخل الرمز السري (4 أرقام) لعرض المعاينات المحفوظة محلياً.';
    disableBtn.hidden = true;
  } else if (state.pinEnabled) {
    title.textContent = 'إدارة قفل الأرشيف (PIN)';
    desc.textContent = 'أدخل رمزاً جديداً من 4 أرقام لتغيير القفل، أو اضغط «إلغاء القفل» لتعطيله.';
    disableBtn.hidden = false;
  } else {
    title.textContent = 'تفعيل قفل الأرشيف (PIN)';
    desc.textContent = 'اختر رمزاً سرياً من 4 أرقام لحماية خصوصية بطاقات المعاينة على هاتفك.';
    disableBtn.hidden = true;
  }

  modal.hidden = false;
  input.focus();
}

function closePinModal() {
  $('pinModal').hidden = true;
}

function updatePinHeaderBadge() {
  const icon = $('pinBtnIcon');
  if (icon) icon.textContent = state.pinEnabled ? '🔒' : '🔓';
}

/* ==================== Utilities ==================== */

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(successMsg);
  }
}

/* ==================== Service Worker Registration ==================== */

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

/* ==================== Event Listeners & Bootstrap ==================== */

function bindEvents() {
  window.addEventListener('online', updateConnectivityUI);
  window.addEventListener('offline', updateConnectivityUI);

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('themeToggleBtn').addEventListener('click', async () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    await setSetting('theme', next);
  });

  $('wizardResetBtn').addEventListener('click', resetWizard);
  $('wizardBackBtn').addEventListener('click', stepBackWizard);

  const onFlagChange = () => {
    state.recidivismFlags.isRecidivist = $('flagRecidivist').checked;
    state.recidivismFlags.hasMultipleOffenses = $('flagMultiple').checked;
    state.recidivismFlags.hasHarm = $('flagHarm').checked;
    renderRecidivismPanel();
    renderInspectionPreview();
  };
  $('flagRecidivist').addEventListener('change', onFlagChange);
  $('flagMultiple').addEventListener('change', onFlagChange);
  $('flagHarm').addEventListener('change', onFlagChange);

  $('searchInput').addEventListener('input', (e) => runSearch(e.target.value));
  $('quickSearchChips').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-query]');
    if (!btn) return;
    $('searchInput').value = btn.dataset.query;
    runSearch(btn.dataset.query);
  });

  $('cameraCaptureInput').addEventListener('change', (e) => {
    handleImageFilePicked(e.target.files?.[0]);
    e.target.value = '';
  });
  $('galleryPickInput').addEventListener('change', (e) => {
    handleImageFilePicked(e.target.files?.[0]);
    e.target.value = '';
  });

  $('saveEndpointBtn').addEventListener('click', async () => {
    const val = $('aiEndpointInput').value.trim();
    state.aiEndpoint = val;
    await setSetting('aiEndpoint', val);
    showToast(val ? 'تم حفظ نقطة التحليل البصري المخصصة.' : 'تمت العودة للوضع الافتراضي (Puter.js).');
  });

  $('addViolationBtn').addEventListener('click', () => {
    addViolationToDraft($('addViolationSelect').value);
    showToast('تمت إضافة المخالفة لبطاقة المعاينة.');
  });

  ['shopNameInput', 'activityInput', 'addressInput', 'measureTakenInput', 'inspectorNoteInput'].forEach((id) => {
    $(id).addEventListener('input', () => renderInspectionPreview());
  });

  $('saveInspectionBtn').addEventListener('click', async () => {
    const rec = collectDraftData();
    if (!rec.shopName || rec.shopName === 'غير محدد') {
      showToast('يرجى إدخال اسم المحل أو المتدخل التجاري أولاً.');
      $('shopNameInput').focus();
      return;
    }
    const saved = await saveInspection(rec);
    state.inspections.unshift(saved);
    renderArchiveSection();
    showToast('تم حفظ بطاقة المعاينة محلياً في الأرشيف.');
  });

  $('copyInspectionBtn').addEventListener('click', () => {
    copyText(buildPlainTextInspection(collectDraftData()), 'تم نسخ بطاقة المعاينة الميدانية.');
  });

  $('printInspectionBtn').addEventListener('click', () => {
    renderInspectionPreview();
    window.print();
  });

  $('clearFormBtn').addEventListener('click', () => {
    ['shopNameInput', 'activityInput', 'addressInput', 'measureTakenInput', 'inspectorNoteInput'].forEach((id) => {
      $(id).value = '';
    });
    state.draftInspection.violationIds = [];
    state.draftInspection.photoIds = [];
    renderDraftViolations();
    renderDraftPhotos();
    renderInspectionPreview();
    showToast('تم تفريغ نموذج المعاينة.');
  });

  $('lawFilterChips').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-filter]');
    if (!btn) return;
    state.lawFilter = btn.dataset.filter;
    document.querySelectorAll('#lawFilterChips .chip').forEach((c) => {
      c.classList.toggle('active', c === btn);
    });
    renderLegalReference();
  });

  // PIN Lock events
  $('pinSettingsBtn').addEventListener('click', () => openPinModal('manage'));
  $('unlockArchiveBtn').addEventListener('click', () => openPinModal('unlock'));
  $('lockArchiveNowBtn').addEventListener('click', () => {
    state.archiveUnlocked = false;
    renderArchiveSection();
    showToast('تم قفل أرشيف المعاينات.');
  });
  $('pinCancelBtn').addEventListener('click', closePinModal);
  $('pinDisableBtn').addEventListener('click', async () => {
    await clearPinCode();
    state.pinEnabled = false;
    state.archiveUnlocked = true;
    updatePinHeaderBadge();
    renderArchiveSection();
    closePinModal();
    showToast('تم تعطيل قفل الرمز السري.');
  });

  $('pinConfirmBtn').addEventListener('click', async () => {
    const val = $('pinInput').value.trim();
    const errBox = $('pinErrorMsg');
    if (!/^\d{4}$/.test(val)) {
      errBox.textContent = 'الرمز السري يجب أن يتكون من 4 أرقام بالضبط.';
      errBox.hidden = false;
      return;
    }

    if (state.pinModalMode === 'unlock') {
      const ok = await verifyPinCode(val);
      if (!ok) {
        errBox.textContent = 'الرمز السري غير صحيح.';
        errBox.hidden = false;
        return;
      }
      state.archiveUnlocked = true;
      renderArchiveSection();
      closePinModal();
      showToast('تم فتح الأرشيف بنجاح.');
    } else {
      await setPinCode(val);
      state.pinEnabled = true;
      state.archiveUnlocked = true;
      updatePinHeaderBadge();
      renderArchiveSection();
      closePinModal();
      showToast('تم تفعيل قفل الأرشيف برمز PIN.');
    }
  });
}

async function init() {
  registerServiceWorker();
  updateConnectivityUI();
  await initTheme();

  $('cameraMainDisclaimer').textContent = CAMERA_DISCLAIMER;

  try {
    const res = await fetch('./data/laws.json');
    if (!res.ok) throw new Error('تعذر تحميل قاعدة البيانات القانونية laws.json');
    state.lawData = await res.json();
  } catch (err) {
    showToast('خطأ في تحميل قاعدة البيانات القانونية.');
    console.error(err);
    return;
  }

  state.photos = await getAllPhotos();
  state.inspections = await getAllInspections();
  state.pinEnabled = await isPinEnabled();
  state.archiveUnlocked = !state.pinEnabled;
  state.aiEndpoint = (await getSetting('aiEndpoint', '')) || '';
  $('aiEndpointInput').value = state.aiEndpoint;

  updatePinHeaderBadge();
  renderWizardSectors();
  renderRecidivismPanel();
  runSearch('');
  populateViolationDropdown();
  renderDraftViolations();
  renderDraftPhotos();
  renderInspectionPreview();
  renderPhotosGrid();
  renderLegalReference();
  bindEvents();
}

init();
