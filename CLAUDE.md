# GraniteCut — довідка для Claude Code

Редактор розкрою гранітних плит: автоматичний розрахунок розкладки деталей на плиті,
ручне редагування, локальне збереження (IndexedDB), експорт PNG/PDF, PWA + Android (Capacitor).
Уся мова інтерфейсу, коментарів і повідомлень — українська.

## Стек і команди

- Vite 7 + React 19 + TypeScript (strict). Без тестів, без лінтера, без роутера, без стейт-бібліотек.
- Залежності мінімальні: `jspdf` (лише PDF, динамічний import), `@capacitor/core|android`.
- `npm run dev` — дев-сервер.
- `npm run build` — `tsc --noEmit && vite build --base ./ && node scripts/build-service-worker.mjs`.
  **Перевірка типів = `npx tsc --noEmit`** (єдина автоматична перевірка в проєкті).
- `npm run android:sync` — build + `cap sync android`. Папки `android/` і `dist/` згенеровані — руками не чіпати.
- Деплой: Vercel (статичний dist). PWA: сервіс-воркер генерується скриптом `scripts/build-service-worker.mjs`
  (precache усіх файлів dist, версія = hash вмісту).

## ⚠️ Одиниці вимірювання — головна конвенція

Три системи одиниць, плутанина між ними — типове джерело багів:

1. **UI** — сантиметри (поля вводу ширини/висоти). Пропил (kerf) — міліметри.
2. **Project / Part / Placement / ManualEditor / SVG** — **міліметри**. `Project.width/height/kerf`
   зберігаються як **рядки** в мм (`'3000'` = 300 см). `Part.width/height` — числа в мм.
   Координати в `CutResult` (placed/offcuts/cuts) — теж мм, можуть мати дробову частину 0.1 мм.
3. **Нутрощі алгоритму** (`cutting.ts`, `grouped-cutting.ts`, `manual-layout.ts`) — цілі
   **внутрішні одиниці**: `unitsPerMillimeter = 10` (1 одиниця = 0.1 мм). `cutSlab` множить на 10
   на вході і ділить (`toMillimeters`) на виході. `manual-layout.ts` конвертує через `units()` всередині.

Конвертація UI↔project: `toCmString` / `toMmString` у `main.tsx`.

## Файли (усе в src/, плоска структура)

| Файл | Роль |
|---|---|
| `main.tsx` (~400 р.) | Точка входу + весь головний компонент `SlabEditor`: форми плити/деталей, стани, запуск воркера (debounce 250 мс), автозбереження, автоісторія (debounce 1.5 с), SVG-схема автоматичного розкрою, статистика, реєстрація SW |
| `cutting.ts` | Типи (`Part`, `Rectangle`, `Placement`, `Cut`, `CutRequest`, `CutResult`) + алгоритм `cutSlab`: beam search (ширина 256, або 20 якщо >30 деталей) по кількох впорядкуваннях (за площею, за більшою/меншою стороною + 96 псевдовипадкових перестановок при 3–16 деталях), гільйотинні різи через `split`. `compareOffcuts`/`preferredOffcut` — вибір «найкращого залишку» (режим «Довгий залишок» з мінімальною шириною) |
| `grouped-cutting.ts` | `groupForOffcut`: точніший пошук для 3–12 деталей — DP по бітмасках (Парето-конверти груп) + рекурсивний `carve`, щоб максимізувати цілісний залишок. Викликається з `cutSlab` як покращення результату beam search |
| `cutting.worker.ts` | 5 рядків: Web Worker, який просто викликає `cutSlab` |
| `manual-layout.ts` | Для ручного режиму: `canPlace` (деталь у межах плити + зазор kerf від сусідів), `manualCutPlan` (рекурсивна перевірка, чи розкладку можна порізати наскрізними гільйотинними різами; повертає cuts+offcuts або `null`) |
| `ManualEditor.tsx` | Ручний режим: drag&drop по SVG (pointer events, снапінг до країв/сусідів), «Тимчасове полотно» (buffer-зона під плитою), поворот на 90°, undo/redo (власна локальна історія `history[step]`), zoom. Викликає `onChange(layout)` → зберігається в `project.manualLayout` |
| `project-storage.ts` | IndexedDB `granitecut` v2: store `projects` (ключ `current` — поточний проєкт; ключі `saved:<uuid>` — іменовані проєкти) і store `history` (autoIncrement, ліміт `historyLimit = 100`, найстаріші видаляються) |
| `ProjectTools.tsx` | Панель «Проєкти та резервні копії»: збереження/відкриття/видалення іменованих проєктів, експорт/імпорт JSON (`{version: 1, project}`). Тут же `isProject` — повна валідація імпортованих даних (включно з перевіркою manualLayout через `canPlace`) |
| `HistoryPanel.tsx` | Панель «Історія змін»: список знімків з `history`, відновлення, очищення (з підтвердженням) |
| `DrawingShare.tsx` | Кнопка «Поділитися»: готує PNG/PDF-файл, `navigator.share` або завантаження |
| `drawing-export.ts` | `rasterizeDrawing` (клон SVG + інлайн-стилі → canvas 1800px), `exportPng`, `pdfBlob` (jspdf; **текст малюється через canvas картинками**, бо у jspdf немає кирилиці у вбудованих шрифтах), `download` |
| `NumberField.tsx` | Числове поле з кнопками ±, та скрол-«барабаном» (dial) з поділками |
| `style.css` | Усі стилі, включно з print-стилями (`@media print`) і класами SVG (`.slab`, `.part`, `.offcut`, `.largest`, `.cut`) |

## Потік даних

1. Стан `project` живе в `SlabEditor` (`main.tsx`). Будь-яка зміна → `updateProject()`.
2. **`updateProject` скидає `manualLayout: undefined`** (зміна плити/деталей анулює ручну розкладку).
   Налаштування залишку («Довгий залишок», мінімальна ширина) змінюються через `setProject` напряму
   і `manualLayout` не чіпають, але вимикають ручний режим (`setManual(false)`).
3. Ефект з debounce 250 мс створює воркер → `cutSlab` → `setResult(CutResult)`.
4. Ефект автозбереження пише `project` у IndexedDB (ключ `current`) при кожній зміні.
5. Ефект автоісторії: через 1.5 с «тиші» пише знімок у store `history`.
6. Ручний режим: `manual === true` і є `result.placed` → рендериться `ManualEditor`
   з `project.manualLayout ?? result.placed`; зміни йдуть назад через `onChange` → `manualLayout`.

## Важливі нюанси / правила

- `Project.width/height/kerf` — рядки (стан полів вводу), валідність перевіряється в `main.tsx`
  (`positiveInteger`, `validKerf`). Порожній рядок = невалідно, але не ламає рендер.
- Усі перевірки точності робити в цілих внутрішніх одиницях (×10), НЕ порівнювати float-мм напряму.
- ID деталей (`D1`, `D2`…) видаються з `project.nextId` і ніколи не перевикористовуються.
- Кількість деталей при додаванні ≤ 99 за раз, всього ≤ 9999 (валідація імпорту).
- `kerf` може бути 0; крок 0.1 мм.
- У ручному редакторі undo/redo — локальні (тільки для сесії ручного редагування);
  глобальна «Історія змін» — окремий механізм (знімки всього проєкту).
- `drawing` ref (SVG) спільний для авто- і ручного режиму — його використовують експорт PNG/PDF і друк.
  У ManualEditor ref прокидається через `setSlabSvg` (RefCallback).
- Експортні стилі SVG захардкоджені в `drawing-export.ts` (рядок `style.textContent`) —
  якщо міняєш кольори в `style.css` для SVG-класів, продублюй у `drawing-export.ts`.
- PDF: будь-який текст додавати тільки через canvas-растеризацію (функція `text` у `pdfBlob`), інакше кирилиця зламається.
- Друк: кнопка «Друк / зберегти PDF» відкриває `cutsList` (details) перед `window.print()`; print-стилі в `style.css`.
- Сервіс-воркер реєструється лише в PROD і не на нативній платформі Capacitor.
- При зміні формату `Project` — оновити: `isProject` у `ProjectTools.tsx` (валідація імпорту),
  `describe` у `HistoryPanel.tsx`, і подумати про сумісність зі старими записами в IndexedDB
  (нові поля — тільки optional).

## Стиль коду

- TypeScript strict, functional React (хуки), без класів.
- Одинарні лапки, крапки з комою, 2 пробіли, довгі рядки допускаються (~100+ символів).
- Коментарі — українською, лише там, де код неочевидний.
- Повідомлення комітів — українською.
- Жодних нових залежностей без потреби; важкі бібліотеки — через динамічний `import()`.
