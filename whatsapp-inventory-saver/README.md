# WhatsApp Inventory Saver — حافظ صور المخزون من واتساب

Chrome extension (Manifest V3) for WhatsApp Web. It detects incoming image messages in the chats you monitor, extracts the product SKU from the image's caption, and saves the original image into a folder you choose, named with the SKU only:

```
رقم الصنف 179 العدد 26   →   179.jpg
```

Everything runs locally. There are no servers, no AI, no analytics and no user accounts.

---

## التثبيت (بالعربية)

1. فك ضغط الملف `whatsapp-inventory-saver-v1.3.3.zip` في مجلد دائم على جهازك (لا تحذفه بعد التثبيت).
2. افتح Chrome واذهب إلى `chrome://extensions`.
3. فعّل **وضع المطوّر (Developer mode)** من أعلى اليمين.
4. اضغط **تحميل إضافة غير مضغوطة (Load unpacked)** واختر المجلد الذي فككته (المجلد الذي يحتوي `manifest.json`).
5. تفتح لوحة التحكم تلقائيًا. اضغط **اختيار المجلد** واختر مجلد حفظ الصور، ثم وافق على إذن الكتابة. يُفضّل اختيار «السماح في كل زيارة» إن ظهر.
6. افتح `https://web.whatsapp.com` وسجّل الدخول.
7. في لوحة التحكم اضغط **بدء**.
   - **المحادثة المفتوحة حاليًا** (الوضع الافتراضي): تُراقَب المحادثة المفتوحة في واتساب.
   - **محادثات محددة**: من تبويب الإعدادات اضغط «تحميل المحادثات» واختر المحادثات المطلوبة.
8. لحفظ الصور القديمة اضغط **بدء المسح التاريخي**، أو **المتابعة من آخر موضع** لإكمال مسح سابق.

### ملاحظات مهمة

- يجب أن يبقى تبويب واتساب ويب مفتوحًا. عند إغلاق Chrome تتوقف المراقبة، وعند فتحه مجددًا تكمل الإضافة الرسائل الفائتة من آخر نقطة محفوظة.
- إذا طلب Chrome إعادة منح إذن المجلد (يحدث أحيانًا بعد إعادة تشغيل المتصفح)، يظهر شريط أصفر فيه زر **إعادة منح إذن المجلد**. يكفي ضغطه مرة واحدة، ولا داعي لاختيار المجلد من جديد. أثناء ذلك يتوقف الحفظ مؤقتًا، ولا يُحفظ أي شيء في مجلد التنزيلات بدلًا منه.
- الصور التي لا تحتوي تعليقاتها على رقم صنف واضح تظهر في تبويب **مراجعة يدوية**، ويمكنك هناك كتابة رقم الصنف وحفظها.
- إذا وصلت صورة مختلفة لرقم صنف محفوظ مسبقًا، تظهر في تبويب **التعارضات** وتختار أنت بين الإبقاء على الصورة الحالية أو الاستبدال. لا يحدث استبدال تلقائي أبدًا.

## ملف الجرد (Excel) — جديد في 1.1.0

1. من تبويب **جدول الجرد (Excel)** اضغط **استيراد ملف Excel** واختر ملف الجرد الخاص بك، أو اضغط **إنشاء ملف جديد**.
   - يتعرف البرنامج تلقائيًا على الأعمدة: التسلسل، الباركود، رقم الصنف، اسم الصنف، الوحدة، الجرد الفعلي، ملاحظات، الصور.
   - صفوف الفواصل مثل «أعمال اليوم» يتخطاها البرنامج ولا يكتب فيها.
2. يُحفظ الملف داخل مجلد الصور الذي اخترته، بنفس اسم ملفك. يتغير فيه فقط ما يلزم من خلايا وصور، ولا يُحذف أي شيء آخر.
3. **تُحفظ فقط الصور التي في رسالتها رقم الصنف والعدد معًا.** الصورة العشوائية بدون رقم صنف وعدد تُتجاهل ولا تُحفظ. والصورة التي فيها أحدهما فقط تذهب للمراجعة اليدوية حتى تُكمل الناقص.
   كل صورة فيها رقم صنف وعدد تُضاف إلى الجرد:
   - **صنف جديد:** يُضاف في صف جديد بعد آخر صف مستخدم، مع الصورة في عمود «الصور». النص الزائد في الرسالة يوضع في «ملاحظات».
   - **صنف موجود:** يُجمع العدد في نفس الصف ولا يُنشأ صف جديد. مثلًا رسالة فيها 5 ثم رسالة فيها 8 تعطي 13.
   - **عدم التكرار:** كل رسالة تُحسب مرة واحدة فقط، حتى بعد إعادة تشغيل المتصفح أو إعادة المراجعة.
   - **عدم التغيير:** إذا تغيّرت رسالة محسوبة سابقًا، أو كان القرار غير واضح، يظهر **تنبيه** ولا يتغير شيء حتى تقرر أنت. أمثلة على القرار غير الواضح: الصنف موجود في أكثر من صف، أو العدد في الملف يختلف عن العدد في الرسالة، أو نفس الصورة بنفس العدد في رسالة أخرى.
4. **اسم الصنف (بالعربي فقط):** يبحث عنه البرنامج بالترتيب التالي:
   - نفس رقم الصنف في الملف.
   - أصناف مشابهة في الرقم، مثل `186-1` و`186-2` إلى `186-3`.
   - **البحث بالصورة** محليًا. يستخدم MediaPipe Image Embedder من Google على جهازك بدون إنترنت، ويقارن الصورة بصور الأصناف الموجودة في ملفك وبالأصناف التي تسميها لاحقًا.
   - الاسم الذي يأتي من البحث بالصورة يُكتب ويظهر معه تنبيه «اسم مقترح» حتى تؤكده.
   - إذا لم يُعثر على اسم يبقى الحقل فارغًا، ويستمر العمل، ويظهر تنبيه لتكتب الاسم.
5. **المراجعة:** افتح المحادثة وارجع إلى أول رسالة تريدها حتى تظهر أعلى الشاشة، ثم اضغط **مراجعة**. يمر البرنامج رسالة رسالة حتى آخر المحادثة:
   - المسجّل يتخطاه.
   - غير المسجّل يضيفه.
   - أي اختلاف يظهر كتنبيه.
6. إذا عدّلت الملف بنفسك في Excel، لا يكتب البرنامج فوقه. يظهر لك تنبيه تختار فيه بين **استيراد الملف المعدّل** أو **الاستبدال**.
   - إذا كان الملف مفتوحًا في Excel، يعاد الحفظ تلقائيًا بعد إغلاقه.

### تكبير الصورة والبحث بالإنترنت (1.2.0)
- **اضغط على صورة أي صنف** في جدول الجرد أو في التنبيهات لتكبيرها. تُعرض الصورة الأصلية بكامل جودتها من مجلد الحفظ أو من ملف Excel.
- **🌐 بحث بالإنترنت** بجانب اسم الصنف وداخل نافذة التكبير:
  1. تُرسل صورة المنتج إلى **Google Lens** في تبويب بالخلفية، كما لو رفعتها بنفسك. لا يوجد API أو مفتاح أو خادم وسيط.
  2. تُقرأ أسماء المنتجات من صفحة النتائج.
  3. تُعرض الأسماء العربية أولًا بعد حذف أسماء المتاجر والأسعار ونصوص واجهة Google.
  4. تضغط على الاسم الصحيح فيُحفظ في «اسم الصنف» ويتحدث ملف Excel.
- عند أول استخدام يطلب Chrome إذنك للوصول إلى Google. لا تُرسل أي صورة إلا عند ضغطك على الزر.
- إذا تعذرت قراءة النتائج، مثلًا إذا غيّرت Google صفحتها أو ظهرت صفحة موافقة أو تحقق، تُفتح صفحة النتائج أمامك لتكتب الاسم بنفسك.
- الأسماء غير العربية تظهر كمساعدة فقط، والحفظ يقبل العربي فقط.
- لم يُختبر هذا الجزء على Google الحقيقية في بيئة البناء، لأن Google محجوبة فيها. اختُبر على صفحة نتائج محاكاة.

### ملف Excel مطابق للجدول تمامًا (1.2.2)
- **الملف يُبنى في كل مرة من ملفك الأصلي + جدول الجرد.** ملف المجلد و«تنزيل نسخة» متطابقان مع ما تراه في الجدول: نفس الأرقام والأسماء والأعداد، وصورة كل صف هي صورته. لا تبقى قيم أو صور قديمة في صفوف تغيّرت.
- **الترتيب حسب واتساب:** الأصناف القادمة من الرسائل تُرتب حسب وقت الإرسال. الصور المرسلة في نفس الثانية تحافظ على ترتيبها. تُوضع بعد آخر صف في ملفك الأصلي، وتتخطى صفوف «أعمال اليوم». صفوف ملفك الأصلي لا تتحرك.
- **كل الصور في منتصف الخلية**، صورك الأصلية وصور الرسائل. إذا كان في الصف صورتان تُوضعان جنبًا إلى جنب.
- **رقم الصنف المكتوب بمسافات** مثل `7095 -1` أو `7095 - 1` يُقرأ `7095-1`. أما `179 - 180` فيبقى رقمين ويذهب للمراجعة.
- **الصف المدموج من عدة رسائل** يعرض تفصيل العدد تحت الخانة، مثل `5 + 8`، مع نصوص الرسائل عند الإشارة إليه.

### النسخ الاحتياطي (1.3.0)
- **تلقائي بعد كل عملية:** تُحفظ نسخة كاملة داخل مجلد الحفظ، في مجلد «نسخ احتياطية - حافظ المخزون»، وتشمل:
  - الرسائل المعالجة، لمنع إعادة التحميل أو التكرار.
  - جدول الجرد والصور والتنبيهات.
  - ملف Excel الأصلي.
  - الإعدادات والسجل.
- مع نسخة لكل يوم لآخر 7 أيام.
- **بعد حذف الإضافة وإعادة تثبيتها:** اختر نفس المجلد فيظهر شريط «وُجدت نسخة احتياطية». اضغط «استعادة كل شيء» فيرجع كل شيء من آخر عملية. التثبيت الفارغ لا يكتب فوق النسخة الاحتياطية أبدًا.
- **يدويًا من الإعدادات:** نسخة احتياطية الآن، أو تنزيل نسخة احتياطية (ملف `.wisbackup`)، أو استعادة من المجلد، أو استعادة من ملف.

### إضافة صورة من داخل الأداة (1.3.1)
- **إضافة صورة لصف بدون صورة:** اضغط «＋ صورة» في الصف، أو **اسحب صورة من جهازك وأفلتها** على خانة الصورة.
- **تغيير الصورة:** من نافذة التكبير بزر «تغيير الصورة».
- **أين تظهر:**
  - تُحفظ بجودتها الكاملة، وتظهر في Excel في منتصف خلية الصف، بدل صورة الصف القديمة إن وُجدت.
  - تُحفظ نسخة في المجلد باسم رقم الصنف إذا لم يوجد ملف بنفس الاسم. لا يُكتب فوق أي ملف موجود.
- **اقتراح الاسم:** إذا كان الصنف بدون اسم يُقترح له اسم من الصور السابقة، ويحتاج تأكيدك.

### حدود يجب معرفتها

- **البحث بالصورة** يتعرف فقط على المنتجات التي تشبه صورة موجودة ومسمّاة في ملفك. المنتج الجديد كليًا لا يمكن معرفة اسمه بدون إنترنت، فيظهر تنبيه لتكتبه. بعد ذلك يتعلمه البرنامج.
  - في اختبار على 133 صورة من ملف جرد حقيقي كانت 88% من الأسماء المقبولة صحيحة، لذلك يُطلب تأكيد كل اسم من هذا النوع.
- **المراجعة** تحتاج وضع الربط WA-JS، أي الوضع العادي، وتحتاج أن تكون المراقبة شغالة.

## Inventory workbook (Excel) — new in 1.1.0

The extension keeps an inventory ledger. It imports the user's workbook and detects its columns. It writes changes back into the workbook with **minimal OOXML edits** using JSZip and xmldom, so formatting, merged cells, existing pictures and shapes are preserved byte-for-byte.

- **Merging:** counts for the same SKU are added into one row.
- **No double counting:** each message is counted at most once, tracked by message id.
- **No silent changes:** edits, ambiguities and possible duplicates become user alerts.
- **Product names** are Arabic only. They are resolved from the same SKU, then the SKU family, then on-device image search. Image search uses the MediaPipe Image Embedder with the bundled MobileNetV3 model on WebAssembly, so there is no network and no API. Names found by picture are flagged for confirmation.
- **The workbook is never overwritten after external edits.**
- **Audit:** walks the open chat forward from the first visible message.

Third-party components: WA-JS (Apache-2.0), MediaPipe Tasks Vision and its model (Apache-2.0), JSZip (MIT/GPLv3 dual, used under MIT), @xmldom/xmldom (MIT).

## النسخة الأساسية (حفظ الصور فقط)
`whatsapp-inventory-saver-basic-v1.3.3.zip`: الفكرة الأساسية فقط.
- تحفظ صور المنتجات باسم رقم الصنف، وفقط الصور التي في رسالتها رقم الصنف والعدد.
- لا تكرار، وتكمل من آخر نقطة بعد إعادة التشغيل.
- بدون جدول الجرد أو ملف Excel أو البحث بالصورة أو بالإنترنت.
- تُبنى بالأمر `npm run build:basic`.

ملاحظات:
- تستخدم نفس البيانات المحفوظة، فلا تُحمّل الصور المحفوظة سابقًا من جديد إذا ثبّتها في نفس مجلد الإضافة.
- لا تكتب على ملف Excel أبدًا.

---

## Install (English)

1. Unzip the release zip into a permanent folder.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (the one that contains `manifest.json`).
4. The dashboard opens. Click **Select folder** and grant write access.
5. Open WhatsApp Web, log in, and press **Start** in the dashboard or the popup.

## Build from source

```bash
npm install
npm test            # unit + integration tests (Vitest)
npm run build       # type-check + production build into dist/
npm run test:e2e    # real-Chromium end-to-end test of the built extension
npm run package     # release/whatsapp-inventory-saver-v<version>.zip
```

## Architecture

```
web.whatsapp.com tab                                   extension
┌──────────────────────────────────────────┐   ┌──────────────────────────────────────┐
│ MAIN world                               │   │ service worker (thin, stateless)      │
│  wpp-config.js  (WA-JS privacy hardening)│   │  keeps the offscreen engine alive,    │
│  wppconnect-wa.js (WA-JS)                │   │  serves chrome.storage settings        │
│  page-bridge.js                          │   ├──────────────────────────────────────┤
│   ├ WppAdapter  (primary)                │   │ offscreen document = ENGINE           │
│   ├ DomAdapter  (fallback)               │   │  SKU parser → queue → downloader →    │
│   ├ MessageObserver (privacy filter)     │   │  duplicate detector → folder writer → │
│   └ SmartScroller (DOM history loading)  │   │  verify → commit (IndexedDB)          │
│        ⇅ window.postMessage              │   │  resume engine / checkpoints          │
│ ISOLATED world: content.js  ⇄ Port ⇄─────┼──▶│                                        │
└──────────────────────────────────────────┘   ├──────────────────────────────────────┤
                                               │ popup + dashboard (React, AR/EN)      │
                                               └──────────────────────────────────────┘
```

| Folder | Responsibility |
|---|---|
| `src/whatsapp/` | Compatibility layer. `protocol.ts` defines the wire format. `adapters/` holds everything that knows about WhatsApp Web internals: WA-JS adapter, DOM adapter, selectors, normalisation. `page/` holds the MAIN-world scripts. When WhatsApp changes, only this folder needs updating. |
| `src/engines/sku-parser` | Rule-based Arabic and English SKU extraction, with Arabic-Indic and Persian digit normalisation. Captions that are ambiguous or have no label are rejected. |
| `src/engines/media-downloader` | Downloads the original media, validates the magic bytes, checks for truncation, hashes with SHA-256, and retries with backoff. |
| `src/engines/duplicate-detector` | De-duplicates by message id, WhatsApp media hash, and SHA-256 of the content on disk. Detects conflicts. |
| `src/engines/smart-scroll` | Adaptive scrolling of the virtualised message list. Detects stalls and the start of the chat, and restores the user's scroll position. |
| `src/engines/resume-engine` | Per-chat checkpoints and reconciliation of interrupted tasks. |
| `src/engines/message-observer` | Privacy filter, burst batching, in-memory de-duplication. |
| `src/storage/database` | IndexedDB schema and transactional repository. |
| `src/storage/filesystem` | File System Access API. Writes are verified by reading back size and hash, and existing files are never overwritten. |
| `src/storage/queue` | Bounded-concurrency queue with pause reasons and delayed retries. |
| `src/background/engine.ts` | The orchestrator. It does not depend on `chrome.*`, so it is fully tested in Node. |

### Data integrity rules

- A message id is recorded once and never processed twice, including across restarts.
- Before marking a task `completed`, the engine writes the file, reads it back, and compares size and SHA-256. The file record and task completion are then committed in one IndexedDB transaction.
- Before writing, the intent (`writing` plus expected hash) is persisted. After a crash, reconciliation confirms the file against the disk or re-queues the task.
- Chrome's `createWritable()` writes to a swap file and replaces the target atomically on `close()`. An empty placeholder left by a failed write is removed.
- The engine never overwrites a file automatically. It never creates `179 (1).jpg` and never adds timestamps or random characters to names. The same SKU with different content becomes a **conflict** that the user resolves.
- The checkpoint never moves past a message that is still pending, downloading or writing.
- If the selected folder is not accessible, the queue pauses and shows an error. The engine never falls back to Downloads.

### Privacy

- Permissions: `storage`, `unlimitedStorage`, `offscreen`, `alarms`, `scripting`, plus a content script on `https://web.whatsapp.com/*`. Google Lens / Google origins are *optional* permissions, requested only when the user first presses "Search the internet". No remote code.
- WA-JS ships with Google Analytics and a device-name feature. `wpp-config.js` runs before WA-JS and disables both, along with link-preview servers and status sync.
- Only monitored chats are forwarded from the page to the engine.
- The extension never sends, edits or deletes WhatsApp messages.

## Known limitations

- **WA-JS depends on WhatsApp Web internals.** WA-JS 4.8.5 is bundled. If a WhatsApp update breaks WA-JS, the page bridge switches to the **DOM fallback** after about 45 seconds and the dashboard shows a banner. Fallback mode has these limits:
  - It only monitors and scans the chat that is open in the WhatsApp UI.
  - Missed messages after a restart can't be fetched by id. Use the historical scan with the chat open instead.
  - Timestamps are approximate.
  - It saves the full-resolution blob that WhatsApp renders. It never saves blurred thumbnails: if only a thumbnail is present, it clicks WhatsApp's own download button and waits, and otherwise retries later.
  - To fix: update `@wppconnect/wa-js` and rebuild.
- **Folder permission persistence is controlled by Chrome.** The folder handle is stored in IndexedDB, so you never need to pick the folder again. Chrome may still ask for the permission again after a browser restart. That takes one click on **Reconnect folder permission**.
- **"Open folder":** browsers cannot open OS folders. The dashboard shows a gallery of the selected folder instead.
- **History:** the scan reads what WhatsApp Web has locally (WA-JS) and scrolls the open chat to make WhatsApp load more from the phone. Messages that WhatsApp Web cannot load are reported as unavailable.
- **Monitoring needs Chrome and a WhatsApp Web tab to be open.** Nothing runs while Chrome is closed. Missed messages are caught up after the next start.

## Verification status

- 155 unit and integration tests (including the inventory rules) cover all 15 required scenarios. They use a simulated WhatsApp, an in-memory File System Access implementation and fake-indexeddb.
- The end-to-end test (`npm run test:e2e`) loads the built extension in real Chromium. It drives a local page that reproduces WhatsApp Web's DOM, then verifies:
  - `179.jpg`, `180.jpg`, `181.jpg` and `182.jpg` are written through the real File System Access API.
  - The DOM-mode historical scan works.
  - After a browser restart, the extension resumes and does not re-download anything.
- **Not yet verified:** the acceptance tests against a real, authenticated WhatsApp Web session, which covers the WA-JS path. Run the acceptance checklist in a real session before relying on the extension in production.
