# GlassWidget (Windows 11, Tauri 2)

Виджет: трек + обложка + синхронный текст + погода + время, эффект Acrylic.

## Требования (один раз)
1. Node.js 18+  2. Rust (rustup, toolchain `stable-msvc`)  3. Visual Studio Build Tools с «Desktop development with C++»
4. WebView2 — уже есть в Windows 11.

## Запуск
    npm install
    npm run dev        # режим разработки
    npm run build      # установщик: src-tauri/target/release/bundle/nsis/

Иконка-заглушка уже лежит в src-tauri/icons/icon.ico; свою сделайте так: `npx tauri icon my.png`.

## Управление
- Перетаскивание — мышью за любое место; размер — за края окна.
- Правый клик по виджету — панель настроек (город, прозрачность, масштаб, шрифт, тема, сдвиг текста, скрытие блоков, «поверх всех окон», автозапуск, сброс).
- Позиция и размер запоминаются (tauri-plugin-window-state, в т.ч. на нескольких мониторах); остальные настройки — в localStorage.

## Структура
    src/index.html, style.css, main.js   интерфейс и логика (без сборщика)
    src-tauri/src/main.rs                SMTC, Acrylic, «позади окон», автозапуск
    src-tauri/tauri.conf.json, capabilities/default.json, Cargo.toml

## Получить .exe без установки Rust
Залейте проект в репозиторий GitHub → вкладка Actions → «build-exe» → Run workflow.
Через несколько минут в Artifacts будет `GlassWidget.zip`: portable `glass-widget.exe` и установщик `GlassWidget_0.1.0_x64-setup.exe`.
