const T = window.__TAURI__, inv = T.core.invoke, $ = id => document.getElementById(id), root = document.documentElement;
const DEF = { city:"Истра", lat:55.917, lon:36.86, opacity:.35, scale:1, font:"Segoe UI Variable", theme:"dark",
  offset:0, lyrics:true, weather:true, clock:true, viz:true, onTop:false, autostart:false };
let S = { ...DEF, ...JSON.parse(localStorage.getItem("gw") || "{}") };
const save = () => localStorage.setItem("gw", JSON.stringify(S));
let coverRgb = null;

function apply() {
  root.style.setProperty("--a", S.opacity);
  root.style.fontSize = 16 * S.scale + "px";
  root.style.setProperty("--font", `"${S.font}",system-ui,sans-serif`);
  root.dataset.theme = S.theme === "light" ? "light" : "dark";
  root.style.setProperty("--accent-rgb", S.theme === "cover" && coverRgb ? coverRgb : "124,196,255");
  for (const k of ["lyrics","weather","clock","viz"]) document.body.classList.toggle("no-" + k, !S[k]);
}
function syncInputs() {
  document.querySelectorAll("[data-k]").forEach(el => { const v = S[el.dataset.k]; el.type === "checkbox" ? el.checked = v : el.value = v; });
  $("city").value = S.city;
}

/* ---------- настройки ---------- */
document.querySelectorAll("[data-k]").forEach(el => el.addEventListener("input", () => {
  const k = el.dataset.k;
  S[k] = el.type === "checkbox" ? el.checked : (el.type === "range" || el.type === "number") ? +el.value : el.value;
  save(); apply();
  if (k === "onTop") inv("set_on_top", { on: S.onTop });
  if (k === "autostart") (S.autostart ? T.autostart.enable() : T.autostart.disable()).catch(() => {});
  if (k === "lyrics" && S.lyrics && m) loadLyrics(m, key);
}));
$("card").addEventListener("contextmenu", e => { e.preventDefault(); $("settings").hidden = !$("settings").hidden; });
$("close").onclick = () => $("settings").hidden = true;
$("reset").onclick = () => { S = { ...DEF }; save(); syncInputs(); apply(); inv("set_on_top", { on: false }); loadWeather(); };
$("setcity").onclick = async () => {
  try {
    const r = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=ru&name=${encodeURIComponent($("city").value)}`)).json();
    const c = r.results?.[0]; if (!c) { $("city").value = "не найден"; return; }
    S.city = c.name; S.lat = c.latitude; S.lon = c.longitude; save(); $("city").value = S.city; loadWeather();
  } catch { $("city").value = "нет связи"; }
};

/* ---------- часы ---------- */
const tickClock = () => $("clock").textContent = new Date().toLocaleTimeString("ru-RU", { hour:"2-digit", minute:"2-digit" });
tickClock(); setInterval(tickClock, 1000);

/* ---------- погода (Open-Meteo, без ключа) ---------- */
function wdesc(c) {
  if (c === 0) return "Ясно"; if (c <= 2) return "Переменная облачность"; if (c === 3) return "Пасмурно";
  if (c <= 48) return "Туман"; if (c <= 57) return "Морось"; if (c <= 67) return "Дождь";
  if (c <= 77) return "Снег"; if (c <= 82) return "Ливень"; if (c <= 86) return "Снегопад"; return "Гроза";
}
async function loadWeather() {
  $("desc").textContent = "загрузка…";
  try {
    const r = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${S.lat}&longitude=${S.lon}&current=temperature_2m,weather_code&timezone=auto`)).json();
    const c = r.current;
    $("temp").textContent = Math.round(c.temperature_2m) + "°";
    $("desc").textContent = `${S.city} · ${wdesc(c.weather_code)}`;
    $("weather").classList.remove("stale");
  } catch {
    $("weather").classList.add("stale");
    $("desc").textContent = "нет связи";   // последнее значение температуры остаётся на экране
  }
}
loadWeather(); setInterval(loadWeather, 15 * 60 * 1000); addEventListener("online", loadWeather);

/* ---------- текст песни (LRCLIB, без ключа) ---------- */
let m = null, key = "", pos = 0, anchor = 0, lyr = [], idx = -2;
const cur = () => m ? pos + (m.playing ? performance.now() - anchor : 0) + S.offset : 0;

function setLines(arr) {
  const box = $("lines"); box.replaceChildren(); idx = -2; box.style.setProperty("--i", 0);
  arr.forEach(t => { const d = document.createElement("div"); d.className = "l"; d.textContent = t; box.append(d); });
}
function note(t) { lyr = []; setLines([t]); $("lines").firstChild.classList.add("on"); }
function parseLrc(s) {
  const out = [];
  for (const line of s.split("\n")) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = line.replace(/\[[^\]]*\]/g, "").trim();
    stamps.forEach(x => out.push({ t: (+x[1] * 60 + +x[2]) * 1000, s: text }));
  }
  return out.sort((a, b) => a.t - b.t);
}
async function loadLyrics(r, k) {
  lyr = []; setLines([]);
  if (!S.lyrics) return;
  try {
    const q = new URLSearchParams({ artist_name: r.artist, track_name: r.title, album_name: r.album, duration: Math.round(r.durationMs / 1000) });
    const res = await fetch("https://lrclib.net/api/get?" + q);
    let d = res.ok ? await res.json() : null;
    if (!d?.syncedLyrics) {
      const list = await (await fetch("https://lrclib.net/api/search?" + new URLSearchParams({ track_name: r.title, artist_name: r.artist }))).json();
      d = list.find(x => x.syncedLyrics);
    }
    if (k !== key) return;
    lyr = parseLrc(d?.syncedLyrics || "");
    lyr.length ? setLines(lyr.map(x => x.s)) : note("Синхронизированного текста нет");
  } catch { if (k === key) note("Тексты недоступны (нет связи)"); }
}

/* ---------- плеер (Windows SMTC через Rust) ---------- */
function setCoverColor() {
  const c = document.createElement("canvas"); c.width = c.height = 8;
  const x = c.getContext("2d"); x.drawImage($("cover"), 0, 0, 8, 8);
  const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i+1]; b += d[i+2]; }
  const f = v => Math.min(255, Math.round(v / 64 * 1.25 + 30));
  coverRgb = `${f(r)},${f(g)},${f(b)}`; apply();
}
$("cover").onload = () => { try { setCoverColor(); } catch {} };

function showTrack(title, artist) {
  document.body.classList.add("swap");
  setTimeout(() => { $("title").textContent = title; $("artist").textContent = artist; document.body.classList.remove("swap"); }, 180);
}
function idle() {
  if (!m && !key) return;
  m = null; key = ""; lyr = []; setLines([]); coverRgb = null; apply();
  document.body.classList.remove("playing"); $("cover").removeAttribute("src");
  $("fill").style.width = "0"; showTrack("Ничего не играет", "");
}
async function newTrack(r, k) {
  showTrack(r.title, r.artist); loadLyrics(r, k);
  try { const t = await inv("get_thumb"); if (k === key) { t ? $("cover").src = t : $("cover").removeAttribute("src"); } } catch {}
}
async function poll() {
  try {
    const r = await inv("get_media");
    if (!r) return idle();
    const k = r.title + "|" + r.artist;
    m = r; pos = r.positionMs; anchor = performance.now();
    document.body.classList.toggle("playing", r.playing);
    if (k !== key) { key = k; newTrack(r, k); }
  } catch { idle(); }
}
(async function loop() { await poll(); setTimeout(loop, 1000); })();

setInterval(() => {
  if (!m || document.hidden) return;
  const c = cur();
  $("fill").style.width = (m.durationMs ? Math.min(100, c / m.durationMs * 100) : 0) + "%";
  if (!lyr.length) return;
  let lo = 0, hi = lyr.length - 1, i = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lyr[mid].t <= c) { i = mid; lo = mid + 1; } else hi = mid - 1; }
  if (i === idx) return;
  const L = $("lines").children; L[idx]?.classList.remove("on"); L[i]?.classList.add("on");
  $("lines").style.setProperty("--i", Math.max(i, 0)); idx = i;
}, 100);

/* ---------- старт ---------- */
syncInputs(); apply(); inv("set_on_top", { on: S.onTop });
T.autostart?.isEnabled().then(v => { S.autostart = v; syncInputs(); }).catch(() => {});
