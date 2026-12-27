/**
 * js/classifier.js — v2
 * محرك التكييف القانوني الشامل، تحميل القوانين المعيارية الخمسة، البحث الموحّد بالعربية،
 * حاسبة غرامة الصلح وحالة العود والتواريخ (7 أيام عمل / 15 يوماً / 5 سنوات)، وفاحص سلسلة التبريد (17-140).
 */

const DATA_FILES = {
  law_09_03: './data/law_09_03.json',
  law_04_02: './data/law_04_02.json',
  law_04_08: './data/law_04_08.json',
  law_21_15: './data/law_21_15.json',
  law_18_05: './data/law_18_05.json',
  sectors: './data/sectors.json'
};

export async function loadAllLegalData() {
  const entries = Object.entries(DATA_FILES);
  const responses = await Promise.all(
    entries.map(async ([key, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`تعذر تحميل ملف البيانات: ${url}`);
      return [key, await res.json()];
    })
  );

  const map = Object.fromEntries(responses);
  const lawList = [map.law_09_03, map.law_04_02, map.law_04_08, map.law_21_15, map.law_18_05];

  const articles = [];
  const violations = [];
  const lawsMeta = [];

  for (const lw of lawList) {
    lawsMeta.push({
      lawCode: lw.lawCode,
      title: lw.title,
      amendments: lw.amendments,
      articleCount: (lw.articles || []).length,
      violationCount: (lw.violations || []).length
    });
    for (const a of lw.articles || []) articles.push(a);
    for (const v of lw.violations || []) violations.push(v);
  }

  return {
    version: '2.0.0',
    lawsMeta,
    articles,
    violations,
    sectors: map.sectors.sectors || [],
    directCategories: map.sectors.directCategories || [],
    temperatureReference: map.sectors.temperatureReference || [],
    deadlines: map.sectors.deadlines || [],
    decrees: map.sectors.decrees || {}
  };
}

export function normalizeArabic(text) {
  if (!text) return '';
  return String(text)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // إزالة التشكيل والتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\u0621-\u064A0-9a-z\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getViolationById(legalDB, id) {
  if (!legalDB || !Array.isArray(legalDB.violations)) return null;
  return legalDB.violations.find((v) => v.id === id) || null;
}

export function getDeadlinesForViolation(legalDB, violation) {
  if (!legalDB || !Array.isArray(legalDB.deadlines)) return [];
  const ids = Array.isArray(violation?.deadlines) ? violation.deadlines : [];
  return legalDB.deadlines.filter((d) => ids.includes(d.id));
}

export function searchLegalData(legalDB, rawQuery, lawCodeFilter = 'all') {
  const q = normalizeArabic(rawQuery);
  const allViolations = (legalDB.violations || []).filter(
    (v) => lawCodeFilter === 'all' || v.lawCode === lawCodeFilter
  );
  const allArticles = (legalDB.articles || []).filter(
    (a) => lawCodeFilter === 'all' || a.lawCode === lawCodeFilter
  );

  if (!q) {
    return { violations: allViolations, articles: allArticles };
  }

  const tokens = q.split(' ').filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return { violations: allViolations, articles: allArticles };
  }

  const scoreText = (haystack, weight = 1) => {
    const norm = normalizeArabic(haystack);
    if (!norm) return 0;
    let score = 0;
    if (norm.includes(q)) score += 10 * weight;
    for (const tk of tokens) {
      if (norm.includes(tk)) score += 3 * weight;
    }
    return score;
  };

  const violations = allViolations
    .map((v) => {
      const score =
        scoreText(v.title, 3.2) +
        scoreText((v.tags || []).join(' '), 3.6) +
        scoreText(v.officialWording, 2) +
        scoreText((v.obligationArticles || []).join(' '), 2.2) +
        scoreText(v.penaltyArticle, 2.2) +
        scoreText(v.lawCode, 2.5) +
        scoreText(v.precautionaryMeasure, 1);
      return { item: v, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  const articles = allArticles
    .map((a) => {
      const score =
        scoreText(a.number, 4) +
        scoreText(a.title, 3) +
        scoreText((a.keywords || []).join(' '), 3) +
        scoreText(a.lawCode, 2.5) +
        scoreText(a.chapter, 1.5) +
        scoreText(a.text, 1);
      return { item: a, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  return { violations, articles };
}

export function filterArticles(legalDB, { lawCode = 'all', status = 'all' } = {}) {
  const list = Array.isArray(legalDB?.articles) ? legalDB.articles : [];
  return list.filter((a) => {
    const matchLaw = lawCode === 'all' || a.lawCode === lawCode;
    const matchStatus = status === 'all' || a.status === status;
    return matchLaw && matchStatus;
  });
}

/**
 * حاسبة أهلية غرامة الصلح وحالة العود المرتبطة تلقائياً بالمخالفة المختارة
 */
export function evaluateRecidivism(violation, flags, legalDB) {
  const isRecidivist = Boolean(flags?.isRecidivist);
  const hasMultipleOffenses = Boolean(flags?.hasMultipleOffenses);
  const hasHarm = Boolean(flags?.hasHarm);

  const reasons = [];
  if (isRecidivist) {
    reasons.push('توفر حالة العود (ارتكاب مخالفة جديدة خلال 5 سنوات تلي انقضاء العقوبة السابقة — المادة 85 المعدّلة 2018).');
  }
  if (hasMultipleOffenses) {
    reasons.push('تعدد المخالفات المعايَنة في نفس بطاقة المعاينة/المحضر (مانع قانوني لغرامة الصلح — المادة 86).');
  }
  if (hasHarm) {
    reasons.push('وجود ضرر لحق بالأشخاص أو الأملاك (مانع قطعي لغرامة الصلح ويستوجب المتابعة القضائية — المادة 86).');
  }

  const hasStatutoryBar = reasons.length > 0;
  const isSpeculation = violation?.lawCode === '21-15' || Boolean(violation?.speculationWarning);
  const baseEligible = violation ? Boolean(violation.settlementEligible) : true;
  const settlementAllowed = !hasStatutoryBar && baseEligible && !isSpeculation;

  let summaryBadge = 'مؤهلة لغرامة الصلح مبدئياً';
  let summaryTone = 'success';
  let actionGuidance = violation
    ? violation.settlementAmount
    : 'اختر مخالفة محددة من تبويب «التكييف» أو «البحث» للربط التلقائي مع أهليتها لغرامة الصلح، أو فعّل شروط العود والتعدد أدناه.';

  if (violation && (!baseEligible || isSpeculation)) {
    summaryBadge = isSpeculation
      ? '🚨 مضاربة غير مشروعة (ق 21-15) — متابعة قضائية وجوبية وغير قابلة للصلح إطلاقاً'
      : '⛔ مخالفة مستبعدة من غرامة الصلح بقوة القانون — تُحال وجوباً للمتابعة القضائية';
    summaryTone = 'danger';
    actionGuidance = violation.settlementAmount;
  } else if (hasStatutoryBar) {
    summaryBadge = '⛔ تُستبعد غرامة الصلح وجوباً — متابعة قضائية وتشديد العقوبة';
    summaryTone = 'danger';
    actionGuidance = isRecidivist
      ? 'تُضاعف العقوبات القانونية وجوباً لثبوت حالة العود (المادة 85)، ويُحال الملف مباشرة إلى الجهات القضائية دون اقتراح غرامة الصلح.'
      : 'يُمنع تطبيق غرامة الصلح لقيام مانع قانوني (تعدد المخالفات أو وجود ضرر — المادة 86)، ويتعين تحرير محضر وإحالة الملف للقضاء.';
  }

  return {
    hasStatutoryBar,
    isSpeculation,
    baseEligible,
    settlementAllowed,
    summaryBadge,
    summaryTone,
    actionGuidance,
    reasons,
    deadlines: Array.isArray(legalDB?.deadlines) ? legalDB.deadlines : []
  };
}

/* ==================== حاسبة التواريخ والآجال القانونية ==================== */

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

export function formatDateAr(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  const dayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  return `${dayNames[dateObj.getDay()]} ${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
}

/**
 * حساب حالة العود (مهلة 5 سنوات من تاريخ انقضاء العقوبة السابقة — المادة 85)
 */
export function calculateRecidivismWindow(prevEndDateStr, referenceDate = new Date()) {
  const start = parseLocalDate(prevEndDateStr);
  if (!start) return null;

  const ref = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const expiry = new Date(start.getFullYear() + 5, start.getMonth(), start.getDate());
  const diffMs = expiry.getTime() - ref.getTime();
  const remainingDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  return {
    inWindow: remainingDays >= 0,
    remainingDays: Math.max(0, remainingDays),
    expiredSinceDays: remainingDays < 0 ? Math.abs(remainingDays) : 0,
    windowEndFormatted: formatDateAr(expiry)
  };
}

/**
 * حساب نهاية أجل 7 أيام عمل (باستثناء الجمعة والسبت في الجزائر — المادة 59)
 */
export function addAlgerianBusinessDays(startDateStr, businessDays = 7) {
  const d = parseLocalDate(startDateStr);
  if (!d) return null;
  let added = 0;
  while (added < businessDays) {
    d.setDate(d.getDate() + 1);
    const dow = d.getDay(); // 5 = Friday, 6 = Saturday
    if (dow !== 5 && dow !== 6) {
      added++;
    }
  }
  return {
    date: d,
    formatted: formatDateAr(d)
  };
}

/**
 * حساب نهاية أجل بأيام تقويمية (15 يوماً للغلق الإداري م65، أو 30 يوماً ق04-02/04-08)
 */
export function addCalendarDays(startDateStr, days = 15) {
  const d = parseLocalDate(startDateStr);
  if (!d) return null;
  d.setDate(d.getDate() + days);
  return {
    date: d,
    formatted: formatDateAr(d)
  };
}

/* ==================== فاحص سلسلة التبريد (المرسوم 17-140) ==================== */

export function evaluateTemperature(rule, measuredCelsius) {
  const val = Number(measuredCelsius);
  if (!rule || Number.isNaN(val)) return null;

  if (rule.mode === 'min') {
    const compliant = val >= rule.minAllowed;
    const delta = compliant ? 0 : Number((rule.minAllowed - val).toFixed(1));
    return {
      compliant,
      measured: val,
      delta,
      message: compliant
        ? `✅ مطابقة للمرسوم 17-140 (القراءة ${val}°م تحقق الحد الأدنى ≥ ${rule.minAllowed}°م).`
        : `🚨 مخالفة حرارية! القراءة (${val}°م) أقل من الحد القانوني (${rule.minAllowed}°م) بفارق ${delta}°م — تقع ضمن المنطقة الحرارية الخطرة.`
    };
  }

  const compliant = val <= rule.maxAllowed;
  const delta = compliant ? 0 : Number((val - rule.maxAllowed).toFixed(1));
  return {
    compliant,
    measured: val,
    delta,
    message: compliant
      ? `✅ مطابقة للمرسوم 17-140 (القراءة ${val}°م ضمن الحد الأقصى المسموح ${rule.legalRange}).`
      : `🚨 تجاوز خطير لسلسلة التبريد! القراءة (${val}°م) تتجاوز الحد القانوني (${rule.maxAllowed}°م) بـ +${delta}°م.`
  };
}
