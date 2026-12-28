// Emkay's skill store: browse, search and filter the skills in data/skills.json
// (tools/build.py), in the visitor's language, and hand one to Emkay to install.
//
// The front page is a shop window: featured skills as big cards (new and
// updated ones, then the skill of the week; tools/build.py picks them, only
// among skills that work in Emkay), then one shelf per category. A search or a category turns it
// into a grid of the skills that match.
//
// Install: the store is another site than Emkay (store.emkay.ai, app.emkay.ai),
// so it cannot reach the user's Emkay itself. "Get" opens
// app.emkay.ai/?install=<package> in this browser - where the user's Emkay
// lives - and Emkay shows one page with what the store says about it, where
// to install it (here or in its house) and Install; the control panel's
// installer does the rest (emkay#396). If Emkay already runs in another tab,
// that tab gets it (app.js asks its own tabs first). Shown inside Emkay
// (menu → Skill store: a frame with ?in=emkay), "Get" posts the package to
// that Emkay instead, and that Emkay tells the store what it has installed
// and whether it has a house (#21), so "Get" says Installed, and what belongs
// in the house can be got too.

const APP = "https://app.emkay.ai/";
const IN_EMKAY = window.parent !== window && new URLSearchParams(location.search).get("in") === "emkay";
// the Emkay around this frame: app.emkay.ai, or one served by a device itself (?app=<its origin>, a Mark II or a
// Raspberry Pi with Emkay's image) – only the package's name goes there, and that Emkay asks before it installs
const AROUND = (() => {
  try {
    const u = new URL(new URLSearchParams(location.search).get("app") || APP);
    return /^https?:$/.test(u.protocol) ? u.origin : new URL(APP).origin;
  } catch {
    return new URL(APP).origin;
  }
})();

// inside Emkay: "Get" goes to the Emkay around this frame, not a new tab
if (IN_EMKAY) {
  document.addEventListener("click", (e) => {
    const get = e.target.closest("[data-get]");
    if (!get) return;
    e.preventDefault();
    const pkg = new URL(get.href).searchParams.get("install");
    window.parent.postMessage({ emkayInstall: pkg }, AROUND);
  }, true);
  // the header's "Open Emkay" becomes "Back to Emkay": it closes the store
  // frame instead of opening a second Emkay
  const back = document.querySelector(".open-emkay");
  back.dataset.t = "back_to_emkay";
  back.addEventListener("click", (e) => {
    e.preventDefault();
    window.parent.postMessage({ emkayClose: true }, AROUND);
  });
  // in a page of Emkay's screen (?bare=1): the page's own title, ‹ and × lead back, and the language is
  // Emkay's (?lang), so the store's header – name, language and "Back to Emkay" – is left out
  if (new URLSearchParams(location.search).get("bare") === "1") document.querySelector("header.top").hidden = true;
}
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const [skills, texts, build] = await Promise.all(
  ["data/skills.json", "texts.json", "build.json"].map((u) => fetch(u, { cache: "no-cache" }).then((r) => r.json())));
const byPackage = Object.fromEntries(skills.map((s) => [s.package, s]));

// ------------------------------------------------------------ language
/** The visitor's language among the store's: saved choice, else the browser's. */
function pickLang() {
  const asked = new URLSearchParams(location.search).get("lang")?.toLowerCase();   // Emkay's language, from Emkay
  if (asked && texts[asked]) return asked;
  const saved = localStorage.getItem("emkay-store-lang");
  if (saved && texts[saved]) return saved;
  for (const want of navigator.languages || [navigator.language]) {
    const w = want.toLowerCase();
    const exact = build.langs.find((l) => l === w);
    const base = build.langs.find((l) => l.split("-")[0] === w.split("-")[0]);
    if (exact || base) return exact || base;
  }
  return "en-us";
}
let lang = pickLang();
const t = (key, vars = {}) => (texts[lang]?.[key] ?? texts["en-us"]?.[key] ?? key)
  .replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");

// ------------------------------------------------------------ sideways rows
/** A row that scrolls sideways (featured, categories) gets ‹ › buttons and a
 *  fade at each edge with more behind it: its scrollbar is hidden, and a mouse
 *  wheel does not scroll sideways, so without them a desktop visitor neither
 *  sees there is more nor can get to it. On touch screens the buttons hide and
 *  the row is swiped. Safe to call again after the row is re-rendered. */
function sideways(row) {
  let wrap = row.parentElement;
  if (!wrap.classList.contains("sideways")) {
    wrap = document.createElement("div");
    wrap.className = "sideways";
    row.before(wrap);
    wrap.append(row);
    for (const dir of [-1, 1]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `nudge ${dir < 0 ? "prev" : "next"}`;
      b.dataset.tAria = dir < 0 ? "scroll.prev" : "scroll.next";
      b.setAttribute("aria-label", t(b.dataset.tAria));
      b.textContent = dir < 0 ? "‹" : "›";
      // most of a row's width, so the next cards or chips come into view; the
      // featured row's scroll snap then lines a card up at the start
      b.onclick = () => row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: "smooth" });
      wrap.append(b);
    }
  }
  const update = () => {
    const max = row.scrollWidth - row.clientWidth;
    wrap.classList.toggle("more-left", row.scrollLeft > 2);
    wrap.classList.toggle("more-right", row.scrollLeft < max - 2);
  };
  row.onscroll = update;
  if (!row.dataset.sideways) {   // the categories row is the same element on every render
    row.dataset.sideways = "1";
    new ResizeObserver(update).observe(row);
  }
  update();
}

/** A skill's name, description and examples in the visitor's language, else English. */
const local = (s) => s.texts[lang] || s.texts["en-us"];
const speaksMine = (s) => s.languages.includes(lang) || !!s.texts[lang];

function applyTexts() {
  document.documentElement.lang = lang;
  document.title = t("title");
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll("[data-t-placeholder]")) el.placeholder = t(el.dataset.tPlaceholder);
  for (const el of document.querySelectorAll("[data-t-aria]")) el.setAttribute("aria-label", t(el.dataset.tAria));
  $("built").textContent = new Date(build.built).toLocaleDateString(lang);
}

const sel = $("lang");
sel.innerHTML = build.langs.map((l) => `<option value="${l}">${esc(texts[l]?.["lang.name"] || l)}</option>`).join("");
sel.value = lang;
sel.onchange = () => { lang = sel.value; localStorage.setItem("emkay-store-lang", lang); applyTexts(); render(); };

// ------------------------------------------------------------ around this frame
/** What the Emkay around this frame has (#21): the packages installed in it, and whether it has a house to install
 * in – told by that Emkay (its app.js storeTold), package names only. null outside Emkay, or until it says.
 * An Emkay Home shows the store too (its house page) and says what `fits` it: the packages that install there
 * without changing what the house has. Only those are shown then, and there is no other place to choose. */
let emkayHas = null;

// ------------------------------------------------------------ filters
const params = new URLSearchParams(location.search);
const state = { q: params.get("q") || "", cat: params.get("category") || "", mylang: false,
  // "" (all), "emkay" or "home": where it should run (data/where.json, the two tests)
  place: ["emkay", "home"].includes(params.get("place")) ? params.get("place") : "" };
$("q").value = state.q;
$("q").oninput = () => { state.q = $("q").value; render(); };
$("mylang").onchange = () => { state.mylang = $("mylang").checked; render(); };

/** A source for the radio or the television (Danmarks Radio, the Internet Archive ...): nothing on its own, so it is on their
 * pages (sourceList) and in a search, not between the skills. */
const isSource = (s) => /_source$/.test(s.kind || "");
const visible = () => skills.filter((s) => (!state.mylang || speaksMine(s))
  && (state.q || !isSource(s))
  && (!emkayHas?.fits || emkayHas.fits.has(pipName(s.package)) || installedHere(s))
  && (!state.place || (s.where || []).includes(state.place)));
/** The place chosen at the top: which test's verdict a skill shows. */
for (const b of document.querySelectorAll("#place [data-place]")) {
  b.onclick = () => { state.place = b.dataset.place; render(); };
}

function matches(s) {
  if (state.cat && s.category !== state.cat) return false;
  if (!state.q) return true;
  const q = state.q.toLowerCase();
  const tx = local(s);
  return [tx.name, tx.description, s.package, s.author, ...(tx.examples || [])]
    .some((x) => (x || "").toLowerCase().includes(q));
}

function renderCats(list) {
  const counts = {};
  for (const s of list) counts[s.category] = (counts[s.category] || 0) + 1;
  const cats = build.categories.filter((c) => counts[c]);
  const btn = (c, label, n) => `<button type="button" data-cat="${c}" aria-pressed="${state.cat === c}">${esc(label)}<span class="n">${n}</span></button>`;
  $("cats").innerHTML = btn("", t("all"), list.length) + cats.map((c) => btn(c, t(`category.${c}`), counts[c])).join("");
  for (const b of $("cats").querySelectorAll("button")) b.onclick = () => showCategory(b.dataset.cat);
  sideways($("cats"));
}

function showCategory(cat) {
  state.cat = cat;
  render();
  scrollTo({ top: 0, behavior: "smooth" });
}

// ------------------------------------------------------------ pieces
/** Generic line icons for skills and plugins that have no icon of their own:
 * one per plugin kind (a voice, listening, a pipeline, a media provider ...),
 * one per skill category, and a plain skill/plugin icon for the rest - rather
 * than an initial, which is "O" for nearly every ovos-... package. */
const GLYPHS = {
  // plugin kinds
  tts: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 9a3.5 3.5 0 0 1 0 6M19 6.5a7 7 0 0 1 0 11"/>',
  stt: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>',
  translate: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  lang_detect: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  solver: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
  pipeline: '<circle cx="5" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="12" r="2"/><path d="M7 6h2a4 4 0 0 1 4 4v0a2 2 0 0 0 2 2h2M7 18h2a4 4 0 0 0 4-4v0a2 2 0 0 1 2-2"/>',
  media_provider: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z"/>',
  // skill categories
  reading: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  learning: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  productivity: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 9l2 2 4-4M8 15h8"/>',
  information: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  fun: '<circle cx="12" cy="12" r="9"/><path d="M8 14a5 5 0 0 0 8 0M9 9.5v.5M15 9.5v.5"/>',
  tools: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  // more plugin kinds, recognised by kind or package name (glyphKey)
  phal: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  control_panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 13h4M7 16h7M15 13h2"/>',
  wake_word: '<path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5.5 1.5"/><path d="M10 9a2 2 0 0 1 4 0c0 1.5-2 2-2 3.5"/>',
  vad: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2M21 12h0"/>',
  audio_transformer: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/><path d="M17 4l3 3-3 3"/>',
  transformer: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  media_output: '<rect x="6" y="3" width="12" height="18" rx="2"/><circle cx="12" cy="14" r="3.5"/><path d="M12 7v.5"/>',
  persona: '<path d="M4 5h16v11H9l-5 4V5z"/><path d="M8 9h8M8 12h5"/>',
  gui: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  stream_extractor: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  // the store's kind names for some of the above
  phal: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  panel_page: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 13h4M7 16h7M15 13h2"/>',
  chat: '<path d="M4 5h16v11H9l-5 4V5z"/><path d="M8 9h8M8 12h5"/>',
  radio_source: '<circle cx="12" cy="12" r="2"/><path d="M8 16a5.5 5.5 0 0 1 0-8M16 8a5.5 5.5 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14"/>',
  tv_source: '<rect x="3" y="7" width="18" height="12" rx="2"/><path d="M8 3l4 4 4-4"/>',
  adventure: '<path d="M4 5c3-1 5-1 8 1 3-2 5-2 8-1v14c-3-1-5-1-8 1-3-2-5-2-8-1z"/><path d="M12 6v14"/>',
  // anything else
  skill: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  plugin: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8zM12 17v4"/>',
};
/** Package-name patterns for plugin kinds the store has no kind for (yet):
 * PHAL, control-panel pages, wake words, transformers ... First match wins. */
const NAME_GLYPHS = [
  [/control-?panel|controlpanel/, "control_panel"],
  [/phal/, "phal"],
  [/media-provider/, "media_provider"],
  [/media-output|audio-plugin|audio-backend|media-plugin/, "media_output"],
  [/audio-transformer/, "audio_transformer"],
  [/(dialog|utterance|metadata|intent)-transformer|transformer/, "transformer"],
  [/wake-?word|ww-plugin|hotword|precise|openwakeword|vosk-ww/, "wake_word"],
  [/vad/, "vad"],
  [/stream-extractor|ocp-.*-plugin/, "stream_extractor"],
  [/persona|chat-plugin|llm/, "persona"],
  [/solver|common-query/, "solver"],
  [/translate|lang-detect|detect-plugin/, "translate"],
  [/tts/, "tts"],
  [/stt|asr/, "stt"],
  [/pipeline/, "pipeline"],
  [/gui/, "gui"],
  [/calendar/, "calendar"],
  [/home-plugin|homeassistant|home-assistant/, "home"],
];
/** Which generic icon fits: the plugin's kind (or what its package name
 * says it is), else the skill's category. */
function glyphKey(s) {
  const kind = s.kind || "skill";
  if (kind !== "skill") {
    if (GLYPHS[kind]) return kind;
    const name = String(s.package || "").toLowerCase().replace(/_/g, "-");
    return NAME_GLYPHS.find(([re]) => re.test(name))?.[1] || "plugin";
  }
  return GLYPHS[s.category] ? s.category : "skill";
}
const glyph = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true">${GLYPHS[key] || GLYPHS.skill}</svg>`;

/** The skill's icon on a light tile (as an app icon), or a generic icon for
 * its kind/category on the category's colour when it has none. */
function icon(s, big = false) {
  const key = glyphKey(s);
  const cls = `icon cat-${s.category}${big ? " big" : ""}`;
  return s.icon
    ? `<div class="${cls} img"><img src="${esc(s.icon)}" alt="" loading="lazy" data-glyph="${key}"></div>`
    : `<div class="${cls}">${glyph(key)}</div>`;
}
/** A broken icon link turns into the generic icon (no inline handlers: CSP-friendly). */
addEventListener("error", (e) => {
  const img = e.target;
  if (img.tagName === "IMG" && img.dataset.glyph) {
    const tile = img.parentElement;
    tile.classList.remove("img");
    tile.innerHTML = glyph(img.dataset.glyph);
  }
}, true);

/** The verdict to show: the chosen place's, else the skill's own place's. */
const statusOf = (s) => (state.place && s.status_by_where?.[state.place]) || s.status;
/** "Comes with ..." for the place it comes with; short=true: the button's "Included". */
const builtinText = (s, short = false) => {
  const home = (state.place || only(s) || "emkay") === "home";
  return t(short ? (home ? "included_home" : "included") : (home ? "status.builtin_home" : "status.builtin"));
};
function badge(s) {
  const st = statusOf(s);
  // "works" and "broken" say where: the Home test's verdict is on Emkay Home
  const home = (state.place || only(s)) === "home" && st !== "untested";
  return `<span class="tag ${st}">${esc(st === "builtin" ? builtinText(s) : t(`status.${st}${home ? "_home" : ""}`))}</span>`;
}
/** The one place a skill fits, when it is not both (tools/build.py where_of):
 * "home" (Emkay Home), "emkay" (an Emkay on its own), or "". */
const only = (s) => (s.where || []).length === 1 ? s.where[0] : "";
/** Got from the house's control panel, not into this browser: what only fits
 * Emkay Home, and everything while Emkay Home is the place chosen. */
const forHome = (s) => only(s) === "home" || state.place === "home";
/** Where it belongs, when not on both: Emkay Home, or Emkay only. */
function whereTag(s) {
  return only(s) ? `<span class="tag where-${only(s)}">${esc(t(`where.${only(s)}`))}</span>` : "";
}
function tags(s, onCard = false) {
  // "works in Emkay" is the browser test's verdict: not shown for what belongs on Emkay Home
  // "works in Emkay" is the browser test's verdict: shown for what belongs on
  // Emkay Home only once that place is chosen (then it is the Home test's)
  const out = [s.hardware ? `<span class="tag hardware">${esc(t("needs_hardware", { hw: s.hardware }))}</span>`
    : only(s) === "home" && state.place !== "home" ? "" : badge(s),
    onCard && only(s) === "home" ? "" : whereTag(s)];   // on a card its button already says it
  // texts for children that people who work with children haven't read yet
  // (data/categories.json "notes"): said on the card too, not only on its page
  if (s.note && s.note.startsWith("not_reviewed")) out.unshift(`<span class="tag heavy">${esc(t("not_reviewed"))}</span>`);
  if (s.heavy) out.push(`<span class="tag heavy">${esc(t("heavy"))}</span>`);
  if (!speaksMine(s)) out.push(`<span class="tag lang-miss">${esc(t("not_in_lang"))}</span>`);
  if (s.api_key) out.push(`<span class="tag">${esc(t("api_key"))}</span>`);
  return out.join("");
}

const pipName = (p) => String(p || "").toLowerCase().replace(/[-_.]+/g, "-");
const installedHere = (s) => !!emkayHas?.installed.includes(pipName(s.package));
/** Emkay installs it in its house itself (it asks here or in the house): what belongs in the house gets Get too. */
const intoHouse = (s) => !!emkayHas?.house && (s.where || []).includes("home");

/** The "Get" button as in an app store: a pill; included skills say so. */
function getButton(s) {
  // a house says itself what it has: one set up a while ago doesn't have everything that comes with a new one
  if (statusOf(s) === "builtin" && !emkayHas?.fits) return `<span class="pill done">${esc(builtinText(s, true))}</span>`;
  if (installedHere(s)) return `<span class="pill done">${esc(t("installed"))}</span>`;
  // installed from the house's control panel, not into this browser: the
  // pill opens the skill's page, which says how
  if (forHome(s) && !intoHouse(s)) return `<span class="pill home">${esc(t("where.home"))}</span>`;
  return `<a class="pill" href="${APP}?install=${encodeURIComponent(s.package)}" data-get>${esc(t("get"))}</a>`;
}

function card(s) {
  const tx = local(s);
  const say = (tx.examples || [])[0];
  return `<article class="card" data-p="${esc(s.package)}" tabindex="0">
    <div class="head">${icon(s)}<div class="title"><h3>${esc(tx.name)}</h3>
      <div class="by">${esc(t(`category.${s.category}`))}</div></div>${getButton(s)}</div>
    <p>${esc(tx.description)}</p>
    ${say ? `<div class="say">“${esc(say)}”</div>` : ""}
    <div class="tags">${tags(s, true)}</div></article>`;
}

/** A small row entry for a shelf (icon, name, one line, Get). */
function tile(s) {
  const tx = local(s);
  return `<article class="tile" data-p="${esc(s.package)}" tabindex="0">${icon(s)}
    <div class="title"><h3>${esc(tx.name)}</h3><div class="by">${esc(tx.description || "")}</div></div>
    ${getButton(s)}</article>`;
}

function hero(f) {
  const s = byPackage[f.package];
  const tx = local(s);
  const say = (tx.examples || [])[0];
  return `<article class="hero" data-p="${esc(s.package)}" tabindex="0"
      style="background:linear-gradient(135deg, ${esc(f.colors[0])}, ${esc(f.colors[1])})">
    <div class="kicker">${esc(f.kind === "pinned" ? t(`category.${s.category}`) : t(`featured.${f.kind}`))}</div>
    <h2>${esc(tx.name)}</h2>
    <p>${esc(tx.description)}</p>
    ${say ? `<div class="say">“${esc(say)}”</div>` : ""}
    <div class="hero-foot">${icon(s, true)}${getButton(s)}</div></article>`;
}

/** The Emkay Dev box: folded away, for those who want to look at or change
 * the skill – Open in Emkay Blocks (the skill as blocks, emkay-voice/blocks#8),
 * Open in Emkay Code (code.emkay.ai: your own copy in VS Code for the Web,
 * no account – emkay-voice/code#5), and View on GitHub – how newcomers learn from real
 * skills (emkay-voice/store#2, emkay-voice/dev#4). Blocks opens in the Blocks
 * tab you have (target emkay-blocks, #open=: not loaded again, its Emkay kept
 * – emkay-voice/blocks#21). Blocks only for skills, not
 * plugins. Only for skills whose
 * source is on GitHub, and hidden on small screens (store.css): editing code
 * makes no sense on a phone. */
function devBox(s) {
  const m = (s.source || "").match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  if (!m) return "";
  const repo = `${esc(m[1])}/${esc(m[2])}`;
  // Blocks makes skills: a plugin (pipeline, voice, media provider …) is Emkay Code's
  const blocks = (s.kind || "skill") === "skill" ? `
    <p><a class="code-btn" href="https://blocks.emkay.ai/#open=${repo}&amp;lang=${encodeURIComponent(lang)}" target="emkay-blocks">${esc(t("code.blocks"))}</a></p>
    <p class="hint">${esc(t("code.blocks.hint"))}</p>` : "";
  return `<details class="dev"><summary>${esc(t("dev.title"))}</summary>${blocks}
    <p><a class="code-btn" href="https://code.emkay.ai/?skill=github:${repo}&amp;lang=${encodeURIComponent(lang)}" target="_blank" rel="noopener">${esc(t("code.own"))}</a>
      <a class="code-btn" href="https://github.com/${repo}" target="_blank" rel="noopener">${esc(t("code.github"))}</a></p>
    <p class="hint">${esc(t("code.own.hint"))}</p>
    <p class="hint"><a href="https://dev.emkay.ai/" target="_blank" rel="noopener">${esc(t("dev.more"))}</a></p></details>`;
}

/** Where to ask about a skill (#19): the discussion category that fits it –
 * the same mapping as emkay-voice/design's tools/questions.py, keep the two
 * alike – and the skill's own issues for what doesn't work. A skill that isn't
 * emkay-voice's own gets only its issues: the discussions are ours. */
const DISCUSSIONS = "https://github.com/orgs/emkay-voice/discussions";
const ASK_CATEGORIES = [
  [/teacher|patient-listening/i, "teachers", "Teachers"],
  [/^ovos-home-plugin-|PHAL-plugin-home$|^ovos-skill-home$|media-output|calendar|network-scanner/i, "smart-home", "Smart home"],
  [/^emkay-home/i, "emkay-home-help", "Emkay Home Help"],
  [/stt-plugin|tts-plugin|audio-plugin|audio-transformer|wakeword|stt-models/i, "plugins-voices", "Plugins & Voices"],
  [/^ovos-skill-|^ovos-adventure-plugin-/i, "store-skills", "Store & Skills"],
];
function askLine(s) {
  const m = (s.source || "").match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  if (!m) return "";
  const issues = `<a href="https://github.com/${esc(m[1])}/${esc(m[2])}/issues" target="_blank" rel="noopener">${esc(t("ask.issues"))}</a>`;
  if (m[1].toLowerCase() !== "emkay-voice") return `<p class="hint ask">${issues}</p>`;
  const [, slug, name] = ASK_CATEGORIES.find(([re]) => re.test(m[2])) || [null, "", ""];
  const where = slug ? `${DISCUSSIONS}/categories/${slug}` : DISCUSSIONS;
  return `<p class="hint ask">${esc(t("ask.questions"))}: <a href="${where}" target="_blank" rel="noopener">${esc(name || t("ask.discussions"))}</a>
    · ${issues} – ${esc(t("ask.hint"))}</p>`;
}

/** Get on a skill's page: one big button at the end, after you have read what
 * the skill does, with the line saying what it does right under it. */
function detailGet(s) {
  if (statusOf(s) === "builtin" && !emkayHas?.fits) return `<div class="dget"><span class="pill done">${esc(builtinText(s, true))}</span></div>`;
  if (installedHere(s)) return `<div class="dget"><span class="pill done">${esc(t("installed"))}</span></div>`;
  if (forHome(s) && !intoHouse(s)) return `<div class="dget"><p class="hint">${esc(t(only(s) === "home" ? "where.home.hint" : "where.home.get"))}</p>
    <a class="btn" href="https://emkay.ai/home" target="_blank" rel="noopener">${esc(t("where.home.more"))}</a></div>`;
  return `<div class="dget"><a class="btn primary" href="${APP}?install=${encodeURIComponent(s.package)}" data-get>${esc(t("get"))}</a>
    ${emkayHas?.fits ? "" : `<p class="hint">${esc(t("install.hint"))}</p>`}</div>`;
}

// ------------------------------------------------------------ pages
function render() {
  const list = visible();
  for (const b of document.querySelectorAll("#place [data-place]")) b.setAttribute("aria-pressed", String(b.dataset.place === state.place));
  renderCats(list);
  const front = !state.q && !state.cat;
  $("front").hidden = !front;
  $("grid").hidden = front;
  $("count").textContent = front ? "" : t("count", { n: list.filter(matches).length });
  if (front) {
    const feat = (build.featured || []).filter((f) => byPackage[f.package] && list.includes(byPackage[f.package]));
    const shelves = build.categories.map((c) => [c, list.filter((s) => s.category === c)]).filter(([, l]) => l.length);
    $("front").innerHTML =
      (feat.length ? `<h2 class="shelf-title">${esc(t("featured"))}</h2><div class="heroes">${feat.map(hero).join("")}</div>` : "")
      + shelves.map(([c, l]) => `<div class="shelf">
          <div class="shelf-head"><h2 class="shelf-title">${esc(t(`category.${c}`))}</h2>
            <button class="link" data-cat="${c}">${esc(t("see_all"))}</button></div>
          <div class="tiles">${l.slice(0, 9).map(tile).join("")}</div></div>`).join("");
    for (const b of $("front").querySelectorAll("[data-cat]")) b.onclick = () => showCategory(b.dataset.cat);
    const heroes = $("front").querySelector(".heroes");
    if (heroes) sideways(heroes);
  } else {
    const shown = list.filter(matches);
    $("grid").innerHTML = shown.length ? shown.map(card).join("") : `<div class="empty">${esc(t("empty"))}</div>`;
  }
  for (const el of document.querySelectorAll("[data-p]")) {
    const open = (e) => { if (!e.target.closest("[data-get]")) openDetail(byPackage[el.dataset.p]); };
    el.onclick = open;
    el.onkeydown = (e) => { if (e.key === "Enter") open(e); };
  }
  const url = new URL(location);
  state.q ? url.searchParams.set("q", state.q) : url.searchParams.delete("q");
  state.cat ? url.searchParams.set("category", state.cat) : url.searchParams.delete("category");
  state.place ? url.searchParams.set("place", state.place) : url.searchParams.delete("place");
  history.replaceState(null, "", url);
}

/** What it offers besides its intents (#14): a control-panel page or
 * settings (klondike), and the screen – seen in a test, else read from the
 * code (klondike: its own GUI pages, or the shared ones). */
function hasList(s) {
  const rows = [];
  if (s.settings === "page") rows.push(["🧩", "has.page"]);
  else if (s.settings === "fields") rows.push(["⚙️", "has.fields"]);
  if (s.screen) rows.push(["🖼️", "has.screen"]);
  else if (s.gui === "own") rows.push(["🖼️", "has.gui_own"]);
  else if (s.gui === "basic") rows.push(["🖼️", "has.gui_basic"]);
  if (!rows.length) return "";
  return `<h4>${esc(t("has.title"))}</h4><ul class="has">${rows.map(([i, k]) =>
    `<li><span aria-hidden="true">${i}</span> ${esc(t(k))}</li>`).join("")}</ul>`;
}

/** On the radio's and the television's pages: where the stations, channels and programmes come from, each to get. On a source's
 * own page: what it is a source for. */
function sourceList(s) {
  if (isSource(s)) {
    const hub = skills.find((x) => x.sources === s.kind && x.kind === "skill") || skills.find((x) => x.sources === s.kind);
    return hub ? `<h4>${esc(t("source_for"))}</h4>${tile(hub)}` : "";
  }
  const all = s.sources ? skills.filter((x) => x.kind === s.sources && (!state.place || (x.where || []).includes(state.place))) : [];
  all.sort((a, b) => local(a).name.localeCompare(local(b).name, lang));
  return all.length ? `<h4>${esc(t("sources"))}</h4><p class="hint">${esc(t("sources.hint"))}</p>${all.map(tile).join("")}` : "";
}

// ------------------------------------------------------------ detail
function openDetail(s) {
  const tx = local(s);
  const examples = (tx.examples || []).map((e) => `<li>${esc(e)}</li>`).join("");
  let names;   // language names in the visitor's language (Intl), else the code
  try { names = new Intl.DisplayNames([lang], { type: "language" }); } catch { names = null; }
  const langs = s.languages.map((l) => {
    try { return names?.of(l.replace(/-(\w+)$/, (_, r) => "-" + r.toUpperCase())) || l; } catch { return l; }
  }).join(", ");
  $("detail-body").innerHTML = `
    <div class="dhead">${icon(s, true)}
      <div><h2>${esc(tx.name)}</h2><div class="by">${esc(s.author || "")} · ${esc(t(`category.${s.category}`))}</div></div></div>
    <div class="tags">${tags(s)}${s.official ? `<span class="tag">${esc(t("official"))}</span>` : ""}</div>
    <p class="desc">${esc(tx.description)}</p>
    ${s.note ? `<p class="note">${esc(t(s.note))}</p>` : ""}
    ${s.hardware ? `<p class="note">${esc(t("needs_hardware.hint"))}</p>` : ""}
    ${only(s) === "emkay" ? `<p class="note">${esc(t("where.emkay.hint"))}</p>` : ""}
    ${examples ? `<h4>${esc(t("examples"))}</h4><ul class="say">${examples}</ul>` : ""}
    ${sourceList(s)}
    ${hasList(s)}
    ${langs ? `<h4>${esc(t("languages"))}</h4><p class="meta">${esc(langs)}</p>` : ""}
    <p class="meta">${esc(s.package)} ${esc(s.version || "")}${s.license ? ` · ${esc(s.license)}` : ""}${s.updated ? ` · ${esc(s.updated)}` : ""}
      ${s.source ? ` · <a href="${esc(s.source)}" target="_blank" rel="noopener">${esc(t("source"))}</a>` : ""}</p>
    ${detailGet(s)}
    ${devBox(s)}
    ${askLine(s)}`;
  for (const el of $("detail-body").querySelectorAll("[data-p]")) {
    const open = (e) => { if (!e.target.closest("[data-get]")) { openDetail(byPackage[el.dataset.p]); $("detail").scrollTop = 0; } };
    el.onclick = open;
    el.onkeydown = (e) => { if (e.key === "Enter") open(e); };
  }
  if (!$("detail").open) $("detail").showModal();
  const url = new URL(location);
  url.searchParams.set("skill", s.package);
  history.replaceState(null, "", url);
}
$("detail").addEventListener("click", (e) => { if (e.target === $("detail")) $("detail").close(); });
$("detail").addEventListener("close", () => {
  const url = new URL(location);
  url.searchParams.delete("skill");
  history.replaceState(null, "", url);
});

applyTexts();
render();
// inside Emkay: ask it what it has, and draw again when it says (after an install too)
if (IN_EMKAY) {
  addEventListener("message", (e) => {
    if (e.origin !== AROUND || !e.data?.emkayHas) return;
    const has = e.data.emkayHas;
    emkayHas = { installed: (Array.isArray(has.installed) ? has.installed : []).map(pipName), house: !!has.house,
      fits: Array.isArray(has.fits) ? new Set(has.fits.map(pipName)) : null };
    $("place").hidden = !!emkayHas.fits;
    document.querySelector(".tagline").hidden = !!emkayHas.fits;   // it speaks of the assistant in your browser
    if (emkayHas.fits) state.place = "home";
    render();
    const open = new URL(location).searchParams.get("skill");
    if ($("detail").open && byPackage[open]) openDetail(byPackage[open]);
  });
  window.parent.postMessage({ emkayAsk: true }, AROUND);
}
const deep = params.get("skill");   // store.emkay.ai/?skill=<package> opens one
if (deep && byPackage[deep]) openDetail(byPackage[deep]);
