// Arabic first, English switch. All UI copy lives here.

export const STRINGS = {
  ar: {
    open: 'فتح ملف',
    measure: 'قياس',
    layers: 'الطبقات',
    count: 'العدّ',
    print: 'طباعة',
    fit: 'ملاءمة',
    emptyTitle: 'افتح رسم DXF',
    emptyBody: 'اختر ملف DWG أو DXF من تطبيق الملفات. يُقرأ الملف على الجهاز ويُعرض الرسم كاملًا مع الطبقات والبلوكات والوحدات.',
    emptyNote: 'يعمل على الآيفون من Safari. لا يُرسل ملفك إلى أي خادم.',
    sample: 'رسم تجريبي',
    ok: 'حسنًا',
    dwgReading: 'جارٍ قراءة DWG — {v}',
    progressWasm: 'تحميل قارئ DWG…',
    progressRead: 'قراءة ملف DWG ({mb} م.ب)… قد يستغرق هذا بعض الوقت',
    progressParse: 'تحليل الرسم…',
    progressRetry: 'قراءة الرسم على الجهاز…',
    errTooBig: 'هذا الملف كبير جدًا ({mb} م.ب) بحيث لا يستطيع هذا الجهاز فتحه في المتصفح. صدّر نسخة DXF من الملف، أو افتحه على حاسوب.',
    errTooBig: 'This file is too large ({mb} MB) for this device to open in a browser. Export a DXF copy, or open it on a computer.',
    errOOM: 'لا توجد ذاكرة كافية لفتح هذا الرسم على هذا الجهاز. جرّب نسخة DXF من الملف، أو افتحه على جهاز بذاكرة أكبر.',
    dwgFailed: 'تعذّر فتح ملف DWG',
    dwgEmpty: 'الرسم لا يحتوي عناصر في مساحة النموذج.',
    source: 'المصدر',
    dwgNote: 'يُقرأ DWG على الجهاز بواسطة GNU LibreDWG (WebAssembly). لا يُرسل الملف إلى أي خادم.',
    skippedNote: 'عناصر لم تُرسم:',

    measureTitle: 'القياس',
    layersTitle: 'الطبقات',
    countTitle: 'عدّ البلوكات',
    printTitle: 'الطباعة',

    modeDist: 'مسافة',
    modePath: 'مسار متصل',
    modeArea: 'مساحة',
    hintDist: 'انقر على نقطتين على الرسم',
    hintPath: 'انقر على نقاط المسار واحدة تلو الأخرى',
    hintArea: 'انقر على ثلاث نقاط أو أكثر',
    hintWindow: 'اسحب إصبعك على الرسم لتحديد النافذة',
    done: 'تم',
    clear: 'مسح',
    close: 'إغلاق',

    distance: 'المسافة',
    angle: 'الزاوية',
    delta: 'الفروق',
    total: 'الإجمالي',
    lastSeg: 'آخر ضلع',
    segments: 'الأضلاع',
    pointsN: 'النقاط',
    area: 'المساحة',
    perimeter: 'المحيط',
    snap: 'التقاط تلقائي',

    entities: 'عنصر',
    blocksWord: 'بلوك',
    linesWord: 'خط',
    polylinesWord: 'بوليلاين',
    circlesWord: 'دائرة',
    arcsWord: 'قوس',
    textsWord: 'نص',
    pointsWord: 'نقطة',
    showAll: 'إظهار كل الطبقات',
    layerFrozen: 'مجمّدة',
    layerLocked: 'مقفلة',

    countAll: 'عدّ الرسم كامل',
    countWindow: 'نافذة على الرسم',
    exportCsv: 'تصدير CSV',
    countTapBlock: 'المس أي بلوك في الرسم لعدّه',
    countView: 'ما يظهر الآن فقط',
    countLayer: 'نفس الطبقة فقط',
    countStacked: 'تجاهل المكرر في نفس النقطة',
    countNone: 'لا يوجد بلوك عند هذه النقطة',
    countPickAnother: 'اختر بلوكًا آخر',
    totalBlocks: 'إجمالي البلوكات',
    windowSize: 'حجم النافذة',
    clearWindow: 'مسح النافذة',
    tapRow: 'اضغط على صف لإبراز نسخه على الرسم',
    noBlocks: 'لا توجد بلوكات داخل هذا النطاق',
    countEmpty: 'اختر «عدّ الرسم كامل» أو ارسم نافذة على الرسم.',

    printNow: 'طباعة / AirPrint',
    printNote: 'يُرسل الرسم الحالي إلى طباعة الآيفون كـ PDF متجهي، ويمكن حفظه في الملفات.',
    paper: 'مقاس الورق',
    orientation: 'الاتجاه',
    auto: 'تلقائي',
    portrait: 'طولي',
    landscape: 'عرضي',
    colorMode: 'الألوان',
    mono: 'أبيض وأسود',
    color: 'ملون',
    scaleLabel: 'المقياس',
    fitPage: 'ملاءمة للصفحة',
    advanced: 'خيارات متقدمة',

    fileInfo: 'معلومات الرسم',
    formatLabel: 'الصيغة',
    unitsLabel: 'الوحدات',
    layersN: 'الطبقات',
    blocksN: 'البلوكات',
    exportDxf: 'تصدير DXF',
    skipped: 'عناصر غير مدعومة تم تجاهلها',

    errDwg: 'هذا ملف DWG تالف أو بإصدار أحدث من AC1032. صدّر نسخة DXF من AutoCAD ثم افتحها.',
    errParse: 'الملف ليس DXF صالحًا.',
    opened: 'تم فتح {name}',
    exported: 'تم تصدير {name}',
    noDoc: 'افتح رسمًا أولًا',
    emptyDoc: 'الرسم لا يحتوي عناصر.',
    zoom: 'تكبير',
  },
  en: {
    open: 'Open file',
    measure: 'Measure',
    layers: 'Layers',
    count: 'Count',
    print: 'Print',
    fit: 'Fit',
    emptyTitle: 'Open a DXF drawing',
    emptyBody: 'Pick a DWG or DXF file from Files. It is read on the device and opens with its layers, blocks and units.',
    emptyNote: 'Runs in Safari on iPhone. Your file never leaves the device.',
    sample: 'Sample drawing',
    ok: 'OK',
    dwgReading: 'Reading DWG — {v}',
    progressWasm: 'Loading the DWG reader…',
    progressRead: 'Reading the DWG ({mb} MB)… this can take a while',
    progressParse: 'Parsing the drawing…',
    progressRetry: 'Reading the drawing on the device…',
    errOOM: 'Not enough memory to open this drawing on this device. Try a DXF copy of the file, or a device with more memory.',
    dwgFailed: 'Could not open that DWG',
    dwgEmpty: 'The drawing has no entities in model space.',
    source: 'Source',
    dwgNote: 'DWG is read on the device by GNU LibreDWG (WebAssembly). The file is never uploaded.',
    skippedNote: 'Not drawn:',

    measureTitle: 'Measure',
    layersTitle: 'Layers',
    countTitle: 'Block count',
    printTitle: 'Print',

    modeDist: 'Distance',
    modePath: 'Path',
    modeArea: 'Area',
    hintDist: 'Tap two points on the drawing',
    hintPath: 'Tap the path points one by one',
    hintArea: 'Tap three or more points',
    hintWindow: 'Drag on the drawing to select a window',
    done: 'Done',
    clear: 'Clear',
    close: 'Close',

    distance: 'Distance',
    angle: 'Angle',
    delta: 'Delta',
    total: 'Total',
    lastSeg: 'Last leg',
    segments: 'Legs',
    pointsN: 'Points',
    area: 'Area',
    perimeter: 'Perimeter',
    snap: 'Snap',

    entities: 'entities',
    blocksWord: 'blocks',
    linesWord: 'lines',
    polylinesWord: 'polylines',
    circlesWord: 'circles',
    arcsWord: 'arcs',
    textsWord: 'text',
    pointsWord: 'points',
    showAll: 'Show all layers',
    layerFrozen: 'frozen',
    layerLocked: 'locked',

    countAll: 'Count whole drawing',
    countWindow: 'Window on drawing',
    exportCsv: 'Export CSV',
    countTapBlock: 'Tap any block in the drawing to count it',
    countView: 'Current view only',
    countLayer: 'Same layer only',
    countStacked: 'Ignore stacked at one point',
    countNone: 'No block at that point',
    countPickAnother: 'Pick another block',
    totalBlocks: 'Total blocks',
    windowSize: 'Window size',
    clearWindow: 'Clear window',
    tapRow: 'Tap a row to highlight its copies on the drawing',
    noBlocks: 'No blocks inside this window',
    countEmpty: 'Choose “Count whole drawing”, or drag a window on the drawing.',

    printNow: 'Print / AirPrint',
    printNote: 'Sends the current drawing to the iPhone print sheet as a vector PDF you can also save to Files.',
    paper: 'Paper',
    orientation: 'Orientation',
    auto: 'Auto',
    portrait: 'Portrait',
    landscape: 'Landscape',
    colorMode: 'Colour',
    mono: 'Monochrome',
    color: 'Colour',
    scaleLabel: 'Scale',
    fitPage: 'Fit to page',
    advanced: 'Advanced options',

    fileInfo: 'Drawing info',
    formatLabel: 'Format',
    unitsLabel: 'Units',
    layersN: 'Layers',
    blocksN: 'Blocks',
    exportDxf: 'Export DXF',
    skipped: 'Unsupported entities skipped',
    dwgNote: 'Binary DWG needs a commercial SDK (ODA). This app opens DXF.',

    errDwg: 'That DWG is damaged or newer than AC1032. Export a DXF copy from AutoCAD and open that.',
    errParse: 'That file is not valid DXF.',
    opened: 'Opened {name}',
    exported: 'Exported {name}',
    noDoc: 'Open a drawing first',
    emptyDoc: 'The drawing has no entities.',
    zoom: 'Zoom',
  },
};

let lang = 'ar';

export function getLang() {
  return lang;
}

export function t(key, vars) {
  let s = STRINGS[lang] && STRINGS[lang][key];
  if (s === undefined) s = STRINGS.en[key] !== undefined ? STRINGS.en[key] : key;
  if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(vars[k]);
  return s;
}

export function applyStatic(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
}

export function setLang(next) {
  lang = next === 'en' ? 'en' : 'ar';
  const html = document.documentElement;
  html.lang = lang;
  html.dir = lang === 'ar' ? 'rtl' : 'ltr';
  applyStatic();
  return lang;
}
