/**
 * js/camera.js — v2
 * وحدة الكاميرا والفحص البصري الهجين:
 * - التقاط وضغط محلي 100% أوفلاين (Canvas 1024px) مع ختم التاريخ والوقت.
 * - التحليل البصري الذكي (أونلاين فقط): يعتمد أساساً على نقطة النهاية الخاصة (Custom Endpoint مثل Cloudflare Worker / Gemini API)،
 *   مع إبقاء Puter.js كخيار احتياطي فقط ومعالجة أنيقة لأخطاء الرصيد (Low Balance) أو فشل الشبكة.
 */

export const CAMERA_DISCLAIMER =
  'تنبيه مهني: التحليل البصري مؤشر استرشادي أولي فقط، ولا يكشف الفساد الداخلي أو الميكروبيولوجي؛ التكييف القانوني النهائي يخضع للمعاينة المباشرة أو التحليل المخبري.';

const MAX_WIDTH = 1024;
const JPEG_QUALITY = 0.75;

function formatStampDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function compressAndStampImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('يرجى اختيار ملف صورة صالح.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('تعذر فك تشفير الصورة.'));
      img.onload = () => {
        const ratio = img.width > MAX_WIDTH ? MAX_WIDTH / img.width : 1;
        const targetW = Math.max(1, Math.round(img.width * ratio));
        const targetH = Math.max(1, Math.round(img.height * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const now = new Date();
        const stampText = `العون الذكي v2 | ${formatStampDate(now)}`;
        const fontSize = Math.max(14, Math.round(targetW * 0.022));
        ctx.font = `700 ${fontSize}px Tahoma, Arial, sans-serif`;
        const textW = ctx.measureText(stampText).width;
        const padX = 12;
        const padY = 8;
        const boxW = textW + padX * 2;
        const boxH = fontSize + padY * 2;

        ctx.fillStyle = 'rgba(15, 81, 50, 0.88)';
        ctx.fillRect(targetW - boxW - 10, targetH - boxH - 10, boxW, boxH);

        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'right';
        ctx.fillText(stampText, targetW - 10 - padX, targetH - 10 - boxH / 2);

        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        const sizeKb = Math.round((dataUrl.length * 3) / 4 / 1024);

        resolve({
          dataUrl,
          width: targetW,
          height: targetH,
          sizeKb,
          capturedAt: now.toISOString()
        });
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

let puterLoadPromise = null;

function loadPuterSdkLazy() {
  if (window.puter && window.puter.ai) {
    return Promise.resolve(window.puter);
  }
  if (puterLoadPromise) return puterLoadPromise;
  puterLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://js.puter.com/v2/';
    script.async = true;
    const timer = setTimeout(() => {
      puterLoadPromise = null;
      reject(new Error('انتهت مهلة الاتصال بالوضع الاحتياطي (Puter.js). يُنصح بإعداد نقطة نهاية خاصة (Cloudflare Worker / Gemini).'));
    }, 15000);
    script.onload = () => {
      clearTimeout(timer);
      if (window.puter && window.puter.ai) {
        resolve(window.puter);
      } else {
        puterLoadPromise = null;
        reject(new Error('تعذر تهيئة الوضع الاحتياطي (Puter.js).'));
      }
    };
    script.onerror = () => {
      clearTimeout(timer);
      puterLoadPromise = null;
      reject(new Error('تعذر تحميل الوضع الاحتياطي — تحقق من الاتصال بالإنترنت أو استخدم نقطة نهاية خاصة.'));
    };
    document.head.appendChild(script);
  });
  return puterLoadPromise;
}

function buildVisionPrompt(validViolationIds) {
  const today = new Date().toISOString().slice(0, 10);
  return [
    `أنت مساعد فحص بصري أولي لأعوان الرقابة وقمع الغش في الجزائر. تاريخ اليوم هو ${today}.`,
    'حلل الصورة بذكاء حسب نوعها: (1) تاريخ الصلاحية DLC/DLUO والوسم بالعربية، (2) لافتات إشهار الأسعار والتعريفات، (3) العيوب الظاهرة في التغليف أو العرض المكشوف أو التخزين تحت الشمس.',
    'أجب حصراً بصيغة JSON صالحة بدون أي نص إضافي أو علامات Markdown، وبالحقول التالية فقط:',
    '{',
    '  "scene_type": "product_label" | "price_board" | "display_hygiene" | "other",',
    '  "dlc_dluo": "التاريخ المستخرج إن وجد أو غير ظاهر",',
    '  "is_expired": true | false | null,',
    '  "has_arabic_label": "yes" | "no" | "unclear",',
    '  "price_display_status": "visible" | "missing" | "not_applicable",',
    '  "visible_defects": ["قائمة العيوب الظاهرة مثل: انتفاخ علبة، تمزق تغليف، غياب إشهار السعر، عرض مكشوف"],',
    `  "suggested_violation_id": "أقرب معرّف من هذه القائمة فقط أو null: ${validViolationIds.join(', ')}",`,
    '  "summary": "ملخص ملاحظة بصرية موجزة بالعربية (لا تخترع أرقام مواد قانونية أو غرامات)"',
    '}'
  ].join('\n');
}

function extractJsonObject(rawText) {
  if (!rawText) return null;
  const str = typeof rawText === 'string' ? rawText : JSON.stringify(rawText);
  const start = str.indexOf('{');
  const end = str.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(str.slice(start, end + 1));
  } catch {
    return null;
  }
}

function sanitizeVisionResult(parsed, validViolationIds, providerLabel = 'نقطة نهاية خاصة') {
  const safeIds = new Set(validViolationIds);
  const suggestedId =
    parsed && typeof parsed.suggested_violation_id === 'string' && safeIds.has(parsed.suggested_violation_id)
      ? parsed.suggested_violation_id
      : null;

  return {
    provider: providerLabel,
    scene_type:
      parsed && ['product_label', 'price_board', 'display_hygiene', 'other'].includes(parsed.scene_type)
        ? parsed.scene_type
        : 'other',
    dlc_dluo: parsed && parsed.dlc_dluo ? String(parsed.dlc_dluo) : 'غير ظاهر بوضوح',
    is_expired: parsed && typeof parsed.is_expired === 'boolean' ? parsed.is_expired : null,
    has_arabic_label:
      parsed && ['yes', 'no', 'unclear'].includes(parsed.has_arabic_label)
        ? parsed.has_arabic_label
        : 'unclear',
    price_display_status:
      parsed && ['visible', 'missing', 'not_applicable'].includes(parsed.price_display_status)
        ? parsed.price_display_status
        : 'not_applicable',
    visible_defects:
      parsed && Array.isArray(parsed.visible_defects)
        ? parsed.visible_defects.map((x) => String(x)).slice(0, 6)
        : [],
    suggested_violation_id: suggestedId,
    summary:
      parsed && parsed.summary
        ? String(parsed.summary)
        : 'تم إجراء فحص بصري أولي للصورة؛ يُرجى التحقق الميداني المباشر.',
    analyzedAt: new Date().toISOString()
  };
}

/**
 * تشغيل التحليل البصري الذكي (أونلاين فقط عند الطلب)
 * الخيار الأساسي الموصى به: Custom Endpoint (Cloudflare Worker / Gemini API)
 * الخيار الاحتياطي: Puter.js مع معالجة أخطاء الرصيد (Low Balance)
 */
export async function runOnlineVisionAnalysis(photoDataUrl, validViolationIds, customEndpoint = '') {
  if (!navigator.onLine) {
    throw new Error('أنت حالياً في وضع أوفلاين. تم حفظ الصورة في قائمة الانتظار ويمكن تحليلها فور عودة الإنترنت.');
  }

  const prompt = buildVisionPrompt(validViolationIds);
  const cleanEndpoint = String(customEndpoint || '').trim();

  // 1) الخيار الأساسي الموصى به: نقطة النهاية الخاصة
  if (cleanEndpoint && /^https?:\/\//i.test(cleanEndpoint)) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch(cleanEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: photoDataUrl, prompt }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!res.ok) {
        throw new Error(`فشل الاتصال بنقطة التحليل الخاصة (HTTP ${res.status}). تحقق من إعدادات الخادم.`);
      }
      const data = await res.json();
      const parsed = data.result ? extractJsonObject(data.result) || data.result : data;
      return sanitizeVisionResult(parsed, validViolationIds, 'نقطة نهاية خاصة (Custom Endpoint)');
    } catch (err) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('انتهت مهلة الاتصال بنقطة النهاية الخاصة. حاول مجدداً عند تحسن الشبكة.');
      }
      throw err;
    }
  }

  // 2) الخيار الاحتياطي: Puter.js مع معالجة أنيقة لأخطاء الرصيد (Low Balance)
  try {
    const puter = await loadPuterSdkLazy();
    const response = await puter.ai.chat(prompt, photoDataUrl);
    const textContent =
      typeof response === 'string'
        ? response
        : response?.message?.content || response?.text || JSON.stringify(response);

    if (/low\s*balance|insufficient|quota|rate\s*limit/i.test(textContent)) {
      throw new Error(
        'رصيد الوضع الاحتياطي (Puter.js) منخفض أو غير متاح حالياً. يُنصح بربط نقطة نهاية خاصة بك (Cloudflare Worker / Gemini API) من الإعدادات أعلاه.'
      );
    }

    const parsed = extractJsonObject(textContent);
    if (!parsed) {
      return sanitizeVisionResult(
        { summary: String(textContent || '').slice(0, 320) },
        validViolationIds,
        'الوضع الاحتياطي (Puter.js)'
      );
    }
    return sanitizeVisionResult(parsed, validViolationIds, 'الوضع الاحتياطي (Puter.js)');
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/low\s*balance|insufficient|payment|quota|402|429/i.test(msg)) {
      throw new Error(
        'تعذر التحليل عبر الوضع الاحتياطي (Puter.js) بسبب قيود الرصيد (Low Balance). أضف رابط نقطة نهاية خاصة (Cloudflare Worker / Gemini) في الإعدادات أعلاه.'
      );
    }
    throw new Error(msg || 'تعذر إتمام التحليل البصري الاحتياطي. يمكنك متابعة التكييف اليدوي أوفلاين.');
  }
}
