// =====================================================================
// Cave — browser-based wine cellar manager
// Step 1: open / save .cave files.
// Step 2: list view — collapsed rows with key stats, expandable details.
// Step 3: add / edit / delete wines in a dialog; new empty cellar.
// Step 4: sort and filter (search, categories, numeric ranges, tags).
// Step 5: mark bottles drunk (separate entries), edit drunk notes, undrink.
// Step 6: welcome screen, reopen last file, sortable headers, tag chips,
//         discard warnings, grape picker.
//
// A .cave file is plain JSON:
//   { "format": "cave", "version": 1, "wines": [ ... ] }
// See cellar.cave for the full per-wine record.
// =====================================================================

// ----- Config --------------------------------------------------------
const verbose = false;   // set true to log general-interest info to the console
function log(...args) { if (verbose) console.log('[cave]', ...args); }

const CAVE_FORMAT = 'cave';
const CAVE_VERSION = 1;

// Format description written at the top of every saved file as "_readme".
// JSON has no comments, so this is an ordinary field; the app ignores it on
// load and rewrites it on save, so files always carry the current version.
// It's aimed at people asking an LLM (e.g. Claude) to add entries by hand.
// KEEP IN SYNC with the record shape whenever fields change.
const README_LINES = [
  "This is a .cave file: a wine cellar inventory for the Cave app. It is plain JSON (UTF-8).",
  "The app ignores and rewrites this _readme field on save. Do not change 'format' or 'version'.",
  "",
  "TO ADD A WINE: append one object to the 'wines' array with the fields below. Use null for unknown values; do not omit fields.",
  "",
  "WINE FIELDS",
  "  id              Unique string, e.g. 'w010'. Never reuse an existing id.",
  "  winery          Producer name with proper accents, e.g. 'Château Giscours'.",
  "  wineryUrl       Official producer website, or null. Verify it loads; never guess.",
  "  cuvee           Named wine/bottling if not the estate's main wine, else null.",
  "  vintage         Year as a number, e.g. 2019 (null for non-vintage).",
  "  color           'red', 'white', 'rosé', 'sparkling', 'sweet' or 'fortified'.",
  "  summary         One sentence: classification or style, appellation and region. E.g. 'A fifth growth (5ème Cru Classé) from Pauillac, Bordeaux.'",
  "  country         ISO 3166-1 alpha-2 code in capitals, e.g. 'FR', 'CL', 'US'. Flags exist for: FR IT ES PT DE AT CH GB GR HU RO BG MD GE SI HR LB IL US CA MX AR CL UY BR AU NZ ZA.",
  "  region          Wine region, e.g. 'Bordeaux', 'Burgundy'.",
  "  regionUrl       English Wikipedia article for the region, or null.",
  "  appellation     e.g. 'Margaux', 'Échezeaux Grand Cru'.",
  "  appellationUrl  English Wikipedia article for the appellation, or null.",
  "  varieties       Array of { name, pct, url }, largest share first. pct is a number (null if unknown); url is the grape's English Wikipedia article.",
  "  bottleSize      Millilitres as a number; 750 is standard.",
  "  count           Bottles currently in the cellar (number, at least 1).",
  "  price           Price paid per bottle in US dollars (number), or null. Use what the owner says they paid; if asked to estimate, use typical current US retail.",
  "  dateCellared    Date added to the cellar, 'YYYY-MM-DD'.",
  "  drinkFrom       First year of the drinking window (number). Where critics disagree, use the earliest start.",
  "  drinkTo         Last year of the drinking window (number). Where critics disagree, use the latest end.",
  "  tags            Short lowercase descriptors useful for food pairing, drawn from the tasting notes, e.g. 'black cherry', 'firm tannins', 'full body'. About 4-7.",
  "  tastingNotes    Array of critic or store notes; 2-3 reputable sources with ratings is ideal. Fields below.",
  "  notes           The owner's own free-text notes (e.g. 'slightly raised cork', 'gift from Sam'), or null. Leave as is unless asked to change it.",
  "  drunk           null for a bottle in the cellar. See DRUNK BOTTLES.",
  "",
  "TASTING NOTE FIELDS",
  "  critic          Person's name, or null (e.g. a store note).",
  "  publication     e.g. 'Wine Advocate', 'Vinous', 'JancisRobinson.com'.",
  "  date            Month of the review, 'YYYY-MM', or null.",
  "  score           STRING, as published: '93', '94-96' (barrel-sample range), '16+'. null if unrated.",
  "  scale           100 or 20 (Jancis Robinson uses 20).",
  "  drinkFrom       This critic's window start year, or null.",
  "  drinkTo         This critic's window end year, or null.",
  "  summary         One or two sentences paraphrasing the note (fruit, structure, body). Paraphrase; do not copy long passages.",
  "  url             Page where the score was actually read.",
  "  via             If url is a merchant page quoting the critic (e.g. 'Farr Vintners'), name it here; else null.",
  "",
  "DRUNK BOTTLES",
  "  Each bottle drunk is its own entry (a copy of the wine with a new id and count 1), so notes from different years stay separate.",
  "  Its 'drunk' field is { \"date\": \"YYYY-MM-DD\", \"rating\": number 0-100 or null, \"notes\": string or null }.",
  "  It also has 'sourceId': the id of the cellar entry it came from. The cellar entry's count goes down by 1 and it is removed at 0.",
  "  New cellar entries should NOT have a sourceId field.",
  "",
  "RULES",
  "  Never invent scores, notes, windows or URLs. If something cannot be verified, use null and tell the user."
];

// Used by both the open and save pickers (File System Access API).
const FILE_TYPES = [
  { description: 'Cave cellar file', accept: { 'application/json': ['.cave'] } }
];

// Chrome and Edge support the File System Access API, which lets us write
// back to the same file. Firefox and Safari don't, so we fall back to an
// <input type="file"> for opening and a download for saving.
const hasFSA = 'showOpenFilePicker' in window;

// ----- App state -----------------------------------------------------
const state = {
  cellar: null,       // parsed file contents
  fileHandle: null,   // FileSystemFileHandle (FSA only); null = no direct save target
  fileName: null,
  dirty: false,       // unsaved changes?
  openIds: new Set(), // ids of expanded rows, so they stay open across re-renders
  editingId: null,    // id of the wine in the edit dialog; null = adding a new wine
  drunkEdit: null,    // drunk dialog target: { mode: 'drink' | 'edit', id }
  editTags: [],       // tags being edited in the edit dialog (chip editor)
  editSnapshot: null, // edit-dialog contents when opened, to detect unsaved changes
  drunkSnapshot: null,// same for the drunk dialog
  lastHandle: null,   // remembered FileSystemFileHandle from a previous session
  view: null          // sort & filter settings; see defaultView()
};

// Sort & filter settings. Session-only: not written to the file.
function defaultView() {
  return {
    search: '',
    sortKey: 'drinkFrom',   // soonest-drinkable first
    sortDir: 1,             // 1 = ascending, -1 = descending
    status: 'cellar',       // 'cellar' | 'drunk' | 'all' — drunk bottles hidden by default
    readyNow: false,        // only wines whose window includes this year
    showPrices: false,      // price column, sort and filter; off on every load and on Reset
    cats: {},               // { country: 'FR', ... }; '' or missing = any
    ranges: {},             // { vintage: { min: 2018, max: null }, ... }
    tags: []                // wine must have every tag listed
  };
}
state.view = defaultView();

// ----- DOM references ------------------------------------------------
const el = {
  btnOpen:    document.getElementById('btn-open'),
  btnSave:    document.getElementById('btn-save'),
  btnSaveAs:  document.getElementById('btn-save-as'),
  fileStatus: document.getElementById('file-status'),
  fileInput:  document.getElementById('file-input'),
  list:       document.getElementById('wine-list'),
  listHeader: document.getElementById('list-header'),
  emptyMsg:   document.getElementById('empty-message'),
  btnNew:     document.getElementById('btn-new'),
  btnAdd:     document.getElementById('btn-add'),
  // Edit dialog
  dialog:        document.getElementById('edit-dialog'),
  form:          document.getElementById('edit-form'),
  editTitle:     document.getElementById('edit-title'),
  countrySelect: document.getElementById('country-select'),
  varietyRows:   document.getElementById('variety-rows'),
  noteRows:      document.getElementById('note-rows'),
  btnAddVariety: document.getElementById('btn-add-variety'),
  btnAddNote:    document.getElementById('btn-add-note'),
  btnDelete:     document.getElementById('btn-delete'),
  btnCancel:     document.getElementById('btn-cancel'),
  // Filter bar
  filterBar:   document.getElementById('filter-bar'),
  fSearch:     document.getElementById('f-search'),
  fSort:       document.getElementById('f-sort'),
  fSortDir:    document.getElementById('f-sort-dir'),
  fStatus:     document.getElementById('f-status'),
  fReady:      document.getElementById('f-ready'),
  fPrices:     document.getElementById('f-prices'),
  fCollapse:   document.getElementById('f-collapse'),
  fTogglePanel:document.getElementById('f-toggle-panel'),
  fReset:      document.getElementById('f-reset'),
  fCount:      document.getElementById('f-count'),
  filterPanel: document.getElementById('filter-panel'),
  fCats:       document.getElementById('f-cats'),
  fRanges:     document.getElementById('f-ranges'),
  fTagAdd:     document.getElementById('f-tag-add'),
  fTagChips:   document.getElementById('f-tag-chips'),
  // Drunk dialog
  drunkDialog:   document.getElementById('drunk-dialog'),
  drunkForm:     document.getElementById('drunk-form'),
  drunkTitle:    document.getElementById('drunk-title'),
  drunkSubtitle: document.getElementById('drunk-subtitle'),
  drunkCancel:   document.getElementById('drunk-cancel'),
  // Welcome panel
  welcome:       document.getElementById('welcome'),
  wReopen:       document.getElementById('w-reopen'),
  wReopenName:   document.getElementById('w-reopen-name'),
  wOpen:         document.getElementById('w-open'),
  wNew:          document.getElementById('w-new'),
  // Tag chip editor and grape suggestions (edit dialog)
  tagEditChips:  document.getElementById('tag-edit-chips'),
  tagInput:      document.getElementById('tag-input'),
  tagOptions:    document.getElementById('tag-options'),
  grapeOptions:  document.getElementById('grape-options')
};

// ----- Grape list for the grape picker ---------------------------------
// Name → English Wikipedia article. Every URL here was checked (Dec 2026).
// Synonyms point to the same article. Grapes already in the open file are
// added to the suggestions too, with whatever URL the file has.
const GRAPES = {
  'Cabernet Sauvignon': 'https://en.wikipedia.org/wiki/Cabernet_Sauvignon',
  'Merlot':             'https://en.wikipedia.org/wiki/Merlot',
  'Cabernet Franc':     'https://en.wikipedia.org/wiki/Cabernet_Franc',
  'Petit Verdot':       'https://en.wikipedia.org/wiki/Petit_Verdot',
  'Malbec':             'https://en.wikipedia.org/wiki/Malbec',
  'Carmenère':          'https://en.wikipedia.org/wiki/Carm%C3%A9n%C3%A8re',
  'Pinot Noir':         'https://en.wikipedia.org/wiki/Pinot_noir',
  'Pinot Meunier':      'https://en.wikipedia.org/wiki/Pinot_Meunier',
  'Syrah':              'https://en.wikipedia.org/wiki/Syrah',
  'Shiraz':             'https://en.wikipedia.org/wiki/Syrah',
  'Grenache':           'https://en.wikipedia.org/wiki/Grenache',
  'Garnacha':           'https://en.wikipedia.org/wiki/Grenache',
  'Mourvèdre':          'https://en.wikipedia.org/wiki/Mourv%C3%A8dre',
  'Monastrell':         'https://en.wikipedia.org/wiki/Mourv%C3%A8dre',
  'Cinsault':           'https://en.wikipedia.org/wiki/Cinsaut',
  'Carignan':           'https://en.wikipedia.org/wiki/Carignan',
  'Tempranillo':        'https://en.wikipedia.org/wiki/Tempranillo',
  'Mencía':             'https://en.wikipedia.org/wiki/Menc%C3%ADa_(grape)',
  'Sangiovese':         'https://en.wikipedia.org/wiki/Sangiovese',
  'Nebbiolo':           'https://en.wikipedia.org/wiki/Nebbiolo',
  'Barbera':            'https://en.wikipedia.org/wiki/Barbera',
  'Dolcetto':           'https://en.wikipedia.org/wiki/Dolcetto',
  'Aglianico':          'https://en.wikipedia.org/wiki/Aglianico',
  "Nero d'Avola":       'https://en.wikipedia.org/wiki/Nero_d%27Avola',
  'Montepulciano':      'https://en.wikipedia.org/wiki/Montepulciano_(grape)',
  'Corvina':            'https://en.wikipedia.org/wiki/Corvina',
  'Zinfandel':          'https://en.wikipedia.org/wiki/Zinfandel',
  'Primitivo':          'https://en.wikipedia.org/wiki/Zinfandel',
  'Petite Sirah':       'https://en.wikipedia.org/wiki/Durif',
  'Durif':              'https://en.wikipedia.org/wiki/Durif',
  'Gamay':              'https://en.wikipedia.org/wiki/Gamay',
  'Tannat':             'https://en.wikipedia.org/wiki/Tannat',
  'Touriga Nacional':   'https://en.wikipedia.org/wiki/Touriga_Nacional',
  'Pinotage':           'https://en.wikipedia.org/wiki/Pinotage',
  'Blaufränkisch':      'https://en.wikipedia.org/wiki/Blaufr%C3%A4nkisch',
  'Chardonnay':         'https://en.wikipedia.org/wiki/Chardonnay',
  'Sauvignon Blanc':    'https://en.wikipedia.org/wiki/Sauvignon_blanc',
  'Riesling':           'https://en.wikipedia.org/wiki/Riesling',
  'Chenin Blanc':       'https://en.wikipedia.org/wiki/Chenin_blanc',
  'Sémillon':           'https://en.wikipedia.org/wiki/S%C3%A9millon',
  'Viognier':           'https://en.wikipedia.org/wiki/Viognier',
  'Pinot Gris':         'https://en.wikipedia.org/wiki/Pinot_gris',
  'Pinot Grigio':       'https://en.wikipedia.org/wiki/Pinot_gris',
  'Gewürztraminer':     'https://en.wikipedia.org/wiki/Gew%C3%BCrztraminer',
  'Grüner Veltliner':   'https://en.wikipedia.org/wiki/Gr%C3%BCner_Veltliner',
  'Albariño':           'https://en.wikipedia.org/wiki/Albari%C3%B1o',
  'Marsanne':           'https://en.wikipedia.org/wiki/Marsanne',
  'Roussanne':          'https://en.wikipedia.org/wiki/Roussanne',
  'Muscat':             'https://en.wikipedia.org/wiki/Muscat_(grape)'
};

// Country codes (ISO 3166-1 alpha-2, as stored in .cave files) → display names.
// Each code needs a matching flags/<code>.svg (lowercase).
const COUNTRIES = {
  FR: 'France', IT: 'Italy', ES: 'Spain', PT: 'Portugal', DE: 'Germany',
  AT: 'Austria', CH: 'Switzerland', GB: 'United Kingdom', GR: 'Greece',
  HU: 'Hungary', RO: 'Romania', BG: 'Bulgaria', MD: 'Moldova', GE: 'Georgia',
  SI: 'Slovenia', HR: 'Croatia', LB: 'Lebanon', IL: 'Israel',
  US: 'United States', CA: 'Canada', MX: 'Mexico', AR: 'Argentina',
  CL: 'Chile', UY: 'Uruguay', BR: 'Brazil', AU: 'Australia',
  NZ: 'New Zealand', ZA: 'South Africa'
};

// ----- Sortable / filterable fields ------------------------------------
// Each entry: key, label, get(wine) → value (or null), and type
// ('number' or 'date'; dates are 'YYYY-MM-DD' strings, which sort
// correctly as text). Every one is both a sort option and a range filter.
// priceOnly: shown in the sort menu and range filters only while
// "Show prices" is ticked (see the .price-only class in style.css).
const NUMERIC_FIELDS = [
  { key: 'vintage',     label: 'Vintage',             type: 'number', get: w => w.vintage },
  { key: 'drinkFrom',    label: 'Drink from',          type: 'number', get: w => w.drinkFrom },
  { key: 'drinkTo',      label: 'Drink to',            type: 'number', get: w => w.drinkTo },
  { key: 'score',        label: 'Critic score (avg)',  type: 'number', get: w => criticScore(w) },
  { key: 'rating',       label: 'My rating',           type: 'number', get: w => w.drunk?.rating ?? null },
  { key: 'count',        label: 'Bottles',             type: 'number', get: w => w.count },
  { key: 'price',        label: 'Price paid ($/btl)',  type: 'number', get: w => w.price ?? null, priceOnly: true },
  { key: 'bottleSize',   label: 'Bottle size (mL)',    type: 'number', get: w => w.bottleSize },
  { key: 'dateCellared', label: 'Date cellared',       type: 'date',   get: w => w.dateCellared },
  { key: 'dateDrunk',    label: 'Date drunk',          type: 'date',   get: w => w.drunk?.date ?? null }
];

// Extra sort-only options (text).
const TEXT_SORTS = [
  { key: 'winery',      label: 'Winery (A–Z)',      get: w => w.winery },
  { key: 'variety',     label: 'Grape (A–Z)',       get: w => varietyLabel(w) || null },
  { key: 'country',     label: 'Country (A–Z)',     get: w => w.country ? (COUNTRIES[w.country] || w.country) : null },
  { key: 'appellation', label: 'Appellation (A–Z)', get: w => w.appellation }
];

// Category filters: a dropdown of the values present in the file.
// get(wine) returns an array, so multi-valued fields (grapes) work too.
const CATEGORY_FIELDS = [
  { key: 'country',     label: 'Country',     get: w => [w.country], display: c => COUNTRIES[c] || c },
  { key: 'region',      label: 'Region',      get: w => [w.region] },
  { key: 'appellation', label: 'Appellation', get: w => [w.appellation] },
  { key: 'variety',     label: 'Grape',       get: w => (w.varieties || []).map(v => v.name) },
  { key: 'color',       label: 'Color',       get: w => [w.color] }
];

// =====================================================================
// Remembering the last file (Chrome / Edge only)
//
// A FileSystemFileHandle can't go in localStorage (strings only), but
// IndexedDB can store it. On the next visit the browser still has to ask
// for permission again before the file can be read.
// =====================================================================

// Run one request against a tiny key-value store and return its result.
function idbRequest(mode, makeRequest) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('cave', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');   // first run only
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode);
      const req = makeRequest(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}

async function rememberHandle(handle) {
  if (!handle) return;
  state.lastHandle = handle;
  try { await idbRequest('readwrite', s => s.put(handle, 'lastFile')); }
  catch (err) { log('Could not remember file:', err); }
}

async function recallHandle() {
  try { return await idbRequest('readonly', s => s.get('lastFile')) || null; }
  catch (err) { log('Could not recall file:', err); return null; }
}

async function forgetHandle() {
  state.lastHandle = null;
  try { await idbRequest('readwrite', s => s.delete('lastFile')); } catch (err) { /* ignore */ }
}

// Reopen the remembered file. Must run from a click: requestPermission()
// only works during a user gesture.
async function reopenLast() {
  const handle = state.lastHandle;
  if (!handle) return;
  try {
    const opts = { mode: 'readwrite' };   // ask for write now so Save doesn't ask again
    if (await handle.queryPermission(opts) !== 'granted' &&
        await handle.requestPermission(opts) !== 'granted') return;
    const file = await handle.getFile();
    loadText(await file.text(), file.name, handle);
  } catch (err) {
    if (err.name === 'NotFoundError') {
      alert(`${handle.name} can't be found. It may have been moved, renamed or deleted.`);
      await forgetHandle();
      render();
    } else {
      alert('Could not reopen file:\n' + err.message);
    }
  }
}

// =====================================================================
// Opening files
// =====================================================================

async function openFile() {
  if (state.dirty && !confirm('You have unsaved changes. Open another file anyway?')) return;

  if (!hasFSA) {
    el.fileInput.click();   // continues in the 'change' handler below
    return;
  }
  try {
    // showOpenFilePicker returns an array of handles; we take the first.
    const [handle] = await window.showOpenFilePicker({ types: FILE_TYPES });
    const file = await handle.getFile();
    loadText(await file.text(), file.name, handle);
  } catch (err) {
    // AbortError = the user cancelled the picker; not a real error.
    if (err.name !== 'AbortError') alert('Could not open file:\n' + err.message);
  }
}

// Fallback path (no FSA): the hidden <input type="file">.
el.fileInput.addEventListener('change', async () => {
  const file = el.fileInput.files[0];
  if (!file) return;
  loadText(await file.text(), file.name, null);
  el.fileInput.value = '';   // reset so choosing the same file again still fires 'change'
});

// Parse and validate file text, then make it the current cellar.
function loadText(text, name, handle) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    alert('This file is not valid JSON:\n' + err.message);
    return;
  }
  if (data.format !== CAVE_FORMAT || !Array.isArray(data.wines)) {
    alert('This does not look like a .cave file.');
    return;
  }
  if (data.version > CAVE_VERSION) {
    alert(`This file is version ${data.version}; this app reads up to version ${CAVE_VERSION}.`);
    return;
  }
  delete data._readme;   // regenerated on save; not part of the app's data
  state.cellar = data;
  state.fileHandle = handle;
  state.fileName = name;
  state.dirty = false;
  state.openIds.clear();
  rememberHandle(handle);   // no-op without a handle (fallback browsers)
  log(`Loaded ${data.wines.length} wines from ${name}`);
  render();
}

// =====================================================================
// Saving files
// =====================================================================

function serialize() {
  // JSON.stringify writes keys in insertion order, so building a fresh object
  // puts _readme first, then format/version, then everything else.
  const out = {
    _readme: README_LINES,
    format: CAVE_FORMAT,
    version: CAVE_VERSION,
    ...state.cellar
  };
  // 2-space indentation keeps .cave files readable and diff-friendly.
  return JSON.stringify(out, null, 2) + '\n';
}

async function saveFile() {
  if (!state.cellar) return;
  if (!state.fileHandle) return saveFileAs();   // nothing to write back to
  try {
    await writeToHandle(state.fileHandle);
    state.dirty = false;
    render();
  } catch (err) {
    alert('Could not save file:\n' + err.message);
  }
}

async function saveFileAs() {
  if (!state.cellar) return;

  if (!hasFSA) {
    downloadCopy();
    state.dirty = false;
    render();
    return;
  }
  try {
    const handle = await window.showSaveFilePicker({
      suggestedName: state.fileName || 'cellar.cave',
      types: FILE_TYPES
    });
    await writeToHandle(handle);
    state.fileHandle = handle;
    state.fileName = handle.name;
    state.dirty = false;
    rememberHandle(handle);
    render();
  } catch (err) {
    if (err.name !== 'AbortError') alert('Could not save file:\n' + err.message);
  }
}

// Write the current cellar to a file handle. The browser may ask the user
// for write permission the first time.
async function writeToHandle(handle) {
  const writable = await handle.createWritable();
  await writable.write(serialize());
  await writable.close();   // the file isn't actually updated until close()
  log(`Saved ${state.cellar.wines.length} wines to ${handle.name}`);
}

// Fallback save: trigger a download of the file.
function downloadCopy() {
  const blob = new Blob([serialize()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = state.fileName || 'cellar.cave';
  a.click();
  URL.revokeObjectURL(a.href);
}

// =====================================================================
// Formatting helpers
// =====================================================================

// Escape text before inserting it into HTML. File contents are data, so
// anything like "<script>" in a note must show as text, not run as markup.
function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// A link that opens in a new tab. rel="noopener" stops the new page from
// getting a handle back to this one.
function link(url, text) {
  return url
    ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`
    : esc(text);
}

// "2026-12-01" → "1 Dec 2026".
// Gotcha: new Date('2026-12-01') is parsed as midnight UTC, which displays as
// 30 Nov in US time zones. Building the date from its parts keeps it local.
function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d || 1).toLocaleDateString(undefined,
    d ? { day: 'numeric', month: 'short', year: 'numeric' } : { month: 'short', year: 'numeric' });
}

// "2024-04" → "Apr 2024" (tasting-note dates are month precision).
function formatMonth(ym) {
  return ym ? formatDate(ym) : '';
}

function formatWindow(from, to) {
  if (from && to) return `${from}–${to}`;
  if (from) return `from ${from}`;
  if (to) return `until ${to}`;
  return '';
}

// Where the current year falls relative to the drinking window.
function windowStatus(w) {
  const year = new Date().getFullYear();
  if (w.drinkFrom && year < w.drinkFrom) return 'wait';
  if (w.drinkTo && year > w.drinkTo) return 'past';
  return 'ready';
}
const WINDOW_LABELS = { wait: 'Not yet ready', ready: 'In its drinking window', past: 'Past its window' };

// Collapsed-row variety: the grape itself, or the lead grape + "blend".
function varietyLabel(w) {
  const v = w.varieties || [];
  if (v.length === 0) return '';
  if (v.length === 1) return v[0].name;
  return `${v[0].name} blend`;
}

// Average critic score on the 100-point scale, or null if there are none.
// Ranges like "94-96" count as their midpoint; "93+" counts as 93.
// 20-point scores (Jancis Robinson) are skipped: there's no clean conversion.
function criticScore(w) {
  const vals = [];
  for (const n of w.tastingNotes || []) {
    if (Number(n.scale) !== 100 || !n.score) continue;
    const nums = String(n.score).match(/\d+(\.\d+)?/g);
    if (nums) vals.push(nums.map(Number).reduce((a, b) => a + b, 0) / nums.length);
  }
  if (vals.length === 0) return null;
  return Math.round(10 * vals.reduce((a, b) => a + b, 0) / vals.length) / 10;
}

// Lowercase and strip accents so "chateau" matches "Château".
// normalize('NFD') splits "â" into "a" + a combining accent; the regex removes the accent.
function fold(s) {
  return String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function flagImg(code) {
  if (!code) return '';
  return `<img class="flag" src="flags/${esc(code.toLowerCase())}.svg" alt="">`;
}

// =====================================================================
// Rendering
// =====================================================================

function render() {
  // Toolbar status
  el.btnSave.disabled = !state.cellar;
  el.btnSaveAs.disabled = !state.cellar;
  el.btnAdd.disabled = !state.cellar;
  if (state.cellar) {
    // "Viewing" matches the case of the file name's first letter:
    // "viewing: cellar.cave" but "Viewing: Cellar.cave".
    // \p{Lu} = any uppercase letter, including accented ones like "É".
    const viewing = /^\p{Lu}/u.test(state.fileName) ? 'Viewing' : 'viewing';
    el.fileStatus.textContent = `${viewing}: ${state.fileName}` + (state.dirty ? ' • unsaved changes' : '');
  } else {
    el.fileStatus.textContent = 'No file open';
  }

  // Welcome panel (no cellar open)
  el.welcome.hidden = !!state.cellar;
  el.wReopen.hidden = !state.lastHandle;
  if (state.lastHandle) el.wReopenName.textContent = state.lastHandle.name;

  // Prices: one class on <body> shows or hides every .price-only element
  // (column, header, sort option, range filter) via style.css.
  document.body.classList.toggle('show-prices', state.view.showPrices);

  // Filter bar
  el.filterBar.hidden = !state.cellar;
  const all = state.cellar ? state.cellar.wines : [];
  refreshFilterOptions(all);

  // Wine list (rebuilt from scratch; expanded rows are restored from state.openIds)
  const wines = visibleWines(all);
  el.list.innerHTML = '';
  for (const w of wines) {
    el.list.appendChild(renderWine(w));
  }
  el.listHeader.hidden = wines.length === 0;
  updateHeaderSort();
  el.fCount.textContent = `Showing ${wines.length} of ${all.length}`;
  updateCollapseButton();

  el.emptyMsg.hidden = !state.cellar || wines.length > 0;
  el.emptyMsg.textContent = all.length === 0
    ? 'No wines yet. Use “+ Add Wine” to add one.'
    : 'No wines match the current filters.';
}

// =====================================================================
// Sorting & filtering
// =====================================================================

// Apply state.view to the full list. Returns a new array; the file's own
// order (state.cellar.wines) is never changed.
function visibleWines(all) {
  const v = state.view;
  const year = new Date().getFullYear();
  const terms = fold(v.search).split(/\s+/).filter(Boolean);

  const kept = all.filter(w => {
    // Status: drunk bottles are separate entries with a drunk record.
    if (v.status === 'cellar' && w.drunk) return false;
    if (v.status === 'drunk' && !w.drunk) return false;

    // Ready to drink: this year falls inside the window (open ends allowed).
    if (v.readyNow && ((w.drinkFrom && year < w.drinkFrom) || (w.drinkTo && year > w.drinkTo))) return false;

    // Search: every word must appear somewhere in the wine's text.
    if (terms.length) {
      const hay = searchText(w);
      if (!terms.every(t => hay.includes(t))) return false;
    }

    // Categories
    for (const f of CATEGORY_FIELDS) {
      const want = v.cats[f.key];
      if (want && !f.get(w).includes(want)) return false;
    }

    // Ranges. A wine with no value for a field fails any range set on it.
    for (const f of NUMERIC_FIELDS) {
      const r = v.ranges[f.key];
      if (!r || (r.min == null && r.max == null)) continue;
      const val = f.get(w);
      if (val == null) return false;
      if (r.min != null && val < r.min) return false;
      if (r.max != null && val > r.max) return false;
    }

    // Tags: must have all selected
    if (v.tags.length && !v.tags.every(t => (w.tags || []).includes(t))) return false;

    return true;
  });

  // Sort. Missing values always go last, whichever direction.
  const field = [...NUMERIC_FIELDS, ...TEXT_SORTS].find(f => f.key === v.sortKey);
  const tiebreak = (a, b) => String(a.winery).localeCompare(String(b.winery)) || (a.vintage ?? 0) - (b.vintage ?? 0);
  return kept.sort((a, b) => {
    const va = field.get(a), vb = field.get(b);
    if (va == null && vb == null) return tiebreak(a, b);
    if (va == null) return 1;
    if (vb == null) return -1;
    const c = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
    return (c * v.sortDir) || tiebreak(a, b);
  });
}

// All searchable text for one wine, accent-folded and lowercased.
function searchText(w) {
  const parts = [
    w.winery, w.cuvee, w.vintage, w.color, w.summary, w.region, w.appellation,
    w.country, COUNTRIES[w.country],
    ...(w.varieties || []).map(g => g.name),
    ...(w.tags || []),
    ...(w.tastingNotes || []).flatMap(n => [n.critic, n.publication, n.summary]),
    w.notes,
    w.drunk?.notes
  ];
  return fold(parts.filter(p => p != null).join(' '));
}

// --- Building the filter controls -------------------------------------

// Built once at startup: sort options and the range inputs.
function buildFilterControls() {
  // priceOnly fields get class="price-only" so CSS can hide them.
  const po = f => f.priceOnly ? ' class="price-only"' : '';
  el.fSort.innerHTML =
    NUMERIC_FIELDS.map(f => `<option value="${f.key}"${po(f)}>${esc(f.label)}</option>`).join('') +
    TEXT_SORTS.map(f => `<option value="${f.key}">${esc(f.label)}</option>`).join('');

  el.fRanges.innerHTML = NUMERIC_FIELDS.map(f => {
    const attrs = f.type === 'date' ? 'type="date"' : 'type="number" step="any"';
    const cls = f.priceOnly ? ' price-only' : '';
    return `
      <span class="range-label${cls}">${esc(f.label)}</span>
      <input ${attrs}${po(f)} data-range="${f.key}" data-end="min" placeholder="min">
      <span class="range-sep${cls}">to</span>
      <input ${attrs}${po(f)} data-range="${f.key}" data-end="max" placeholder="max">`;
  }).join('');

  syncFilterInputs();
}

// Category and tag dropdowns depend on the data, so they're rebuilt when
// the set of values changes. (Only then: rebuilding on every keystroke
// would be wasteful and can disturb an open dropdown.)
let lastOptionsKey = '';
function refreshFilterOptions(all) {
  const catValues = CATEGORY_FIELDS.map(f => {
    const vals = [...new Set(all.flatMap(f.get).filter(Boolean))];
    const disp = f.display || (x => x);
    vals.sort((a, b) => disp(a).localeCompare(disp(b)));
    return { f, vals, disp };
  });
  const allTags = [...new Set(all.flatMap(w => w.tags || []))].sort();

  const key = JSON.stringify([catValues.map(c => c.vals), allTags]);
  if (key !== lastOptionsKey) {
    lastOptionsKey = key;
    el.fCats.innerHTML = catValues.map(({ f, vals, disp }) => `
      <label>${esc(f.label)}
        <select data-cat="${f.key}">
          <option value="">Any</option>
          ${vals.map(x => `<option value="${esc(x)}">${esc(disp(x))}</option>`).join('')}
        </select>
      </label>`).join('');
    el.fTagAdd.innerHTML = '<option value="">Add a tag filter…</option>' +
      allTags.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    syncFilterInputs();
  }

  // Active tag chips (cheap; always redrawn)
  el.fTagChips.innerHTML = state.view.tags
    .map(t => `<span class="tag active" data-remove-tag="${esc(t)}" title="Remove filter">${esc(t)} ✕</span>`)
    .join('');

  // Show how many panel filters are active on the toggle button
  const n = activePanelFilterCount();
  el.fTogglePanel.textContent = (el.filterPanel.hidden ? 'More filters ▾' : 'Fewer filters ▴') + (n ? ` (${n})` : '');
}

function activePanelFilterCount() {
  const v = state.view;
  return Object.values(v.cats).filter(Boolean).length +
    Object.values(v.ranges).filter(r => r.min != null || r.max != null).length +
    v.tags.length;
}

// Push state.view into the inputs (after a reset or a rebuild).
function syncFilterInputs() {
  const v = state.view;
  el.fSearch.value = v.search;
  el.fSort.value = v.sortKey;
  el.fSortDir.textContent = v.sortDir === 1 ? '↑ Asc' : '↓ Desc';
  el.fStatus.value = v.status;
  el.fReady.checked = v.readyNow;
  el.fPrices.checked = v.showPrices;
  for (const s of el.fCats.querySelectorAll('[data-cat]')) s.value = v.cats[s.dataset.cat] || '';
  for (const i of el.fRanges.querySelectorAll('[data-range]')) {
    i.value = v.ranges[i.dataset.range]?.[i.dataset.end] ?? '';
  }
}

// --- Clickable column headers -------------------------------------------

// Clicking a header sorts by it; clicking the active header flips direction.
// "Drink" cycles: from ↑ → from ↓ → to ↑ → to ↓ → from ↑ …
function sortByHeader(key) {
  const v = state.view;
  if (key === 'drink') {
    const cycle = [['drinkFrom', 1], ['drinkFrom', -1], ['drinkTo', 1], ['drinkTo', -1]];
    const i = cycle.findIndex(([k, d]) => k === v.sortKey && d === v.sortDir);
    [v.sortKey, v.sortDir] = cycle[(i + 1) % cycle.length];   // i = -1 (not active) → first
  } else if (v.sortKey === key) {
    v.sortDir *= -1;
  } else {
    v.sortKey = key;
    v.sortDir = 1;
  }
  syncFilterInputs();
  render();
}

// Mark the active header with an arrow (and "from"/"to" for Drink).
function updateHeaderSort() {
  const v = state.view;
  const arrow = v.sortDir === 1 ? ' ↑' : ' ↓';
  for (const h of el.listHeader.querySelectorAll('[data-sort]')) {
    h.dataset.label ??= h.textContent;   // remember the plain label the first time
    const key = h.dataset.sort;
    let text = h.dataset.label;
    let active = v.sortKey === key;
    if (key === 'drink' && (v.sortKey === 'drinkFrom' || v.sortKey === 'drinkTo')) {
      active = true;
      text += v.sortKey === 'drinkFrom' ? ' from' : ' to';
    }
    h.textContent = text + (active ? arrow : '');
    h.classList.toggle('sorted', active);
  }
}

// "Collapse all" is enabled only while at least one wine on screen is
// expanded. Called from render() and whenever a single row is toggled
// (toggling doesn't re-render, so it has to be called there too).
function updateCollapseButton() {
  el.fCollapse.disabled = !el.list.querySelector('details[open]');
}

function toggleTagFilter(tag) {
  const tags = state.view.tags;
  state.view.tags = tags.includes(tag) ? tags.filter(t => t !== tag) : [...tags, tag];
  render();
}

// Mark the cellar as changed and redraw.
function changed() {
  state.dirty = true;
  render();
}

// One wine = a <details> element. The browser handles expand/collapse:
// clicking the <summary> toggles the rest of the element's content.
function renderWine(w) {
  const details = document.createElement('details');
  details.className = 'wine' + (w.drunk ? ' is-drunk' : '');
  details.dataset.id = w.id;

  const status = windowStatus(w);
  const name = esc(w.winery) + (w.cuvee ? ` <span class="cuvee">${esc(w.cuvee)}</span>` : '');

  // Drunk entries get a special pill at the start of the summary line.
  const drunkPill = w.drunk
    ? `<span class="drunk-pill">Drunk ${esc(formatDate(w.drunk.date))}${w.drunk.rating != null ? ` · ${esc(w.drunk.rating)}` : ''}</span> `
    : '';
  const summaryLine = (w.summary || w.drunk)
    ? `<div class="row-summary">${drunkPill}${esc(w.summary)}</div>`
    : '';

  // Buttons differ for cellar bottles and drunk bottles.
  const actions = w.drunk
    ? `<button type="button" data-action="edit">Edit details</button>
       <button type="button" data-action="edit-drunk">Edit my notes…</button>
       <button type="button" data-action="undrink">Undrink…</button>`
    : `<button type="button" data-action="edit">Edit</button>
       <button type="button" data-action="drink">Mark drunk…</button>`;

  details.innerHTML = `
    <summary>
      <div class="row-main">
        <span class="chevron" aria-hidden="true">▸</span>
        <span class="c-winery">${name}</span>
        <span class="c-vintage">${esc(w.vintage)}</span>
        <span class="c-variety">${esc(varietyLabel(w))}</span>
        <span class="c-appellation">${esc(w.appellation)}</span>
        <span class="c-country">${flagImg(w.country)}${esc(COUNTRIES[w.country] || w.country)}</span>
        <span class="c-cellared">${esc(formatDate(w.dateCellared))}</span>
        <span class="c-window ${status}" title="${WINDOW_LABELS[status]}">${esc(formatWindow(w.drinkFrom, w.drinkTo))}</span>
        <span class="c-count">${w.drunk ? '' : esc(w.count)}</span>
        <span class="c-price price-only">${esc(formatPrice(w.price))}</span>
      </div>
      ${summaryLine}
    </summary>
    <div class="wine-body">
      ${renderMyTasting(w)}
      ${renderWineNotes(w)}
      ${renderBlend(w)}
      ${renderTags(w)}
      ${renderNotes(w)}
      ${renderLinks(w)}
      <div class="wine-actions">${actions}</div>
    </div>`;

  // Restore / remember expanded state. Gotcha: the 'toggle' event doesn't
  // bubble, so it has to be attached to each <details> rather than the list.
  details.open = state.openIds.has(w.id);
  details.addEventListener('toggle', () => {
    if (details.open) state.openIds.add(w.id);
    else state.openIds.delete(w.id);
    updateCollapseButton();
  });
  return details;
}

// The user's own date / rating / notes for a drunk bottle.
function renderMyTasting(w) {
  if (!w.drunk) return '';
  const d = w.drunk;
  return `
    <div class="my-tasting">
      <div class="note-head">
        <strong>Tasting Notes</strong>
        <span class="muted">${esc(formatDate(d.date))}</span>
        ${d.rating != null ? `<span class="score">${esc(d.rating)}<small>/100</small></span>` : ''}
      </div>
      ${d.notes ? `<p class="my-notes">${esc(d.notes)}</p>` : '<p class="muted">No notes.</p>'}
    </div>`;
}

// Price per bottle as whole US dollars, e.g. 85 → "$85", 1250 → "$1,250".
function formatPrice(p) {
  if (p == null) return '';
  return p.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

// The owner's free-text notes about this wine/bottle (e.g. "damaged cork").
// Separate from drunk.notes above, which are about how the wine tasted.
function renderWineNotes(w) {
  if (!w.notes) return '';
  return `<p class="wine-notes"><span class="label">Notes</span> ${esc(w.notes)}</p>`;
}

// "Cabernet Sauvignon 71% · Merlot 23% · …", each grape linked to Wikipedia.
function renderBlend(w) {
  const v = w.varieties || [];
  if (v.length === 0) return '';
  const parts = v.map(g => link(g.url, g.name) + (g.pct != null ? ` ${esc(g.pct)}%` : ''));
  return `<p class="blend"><span class="label">Blend</span> ${parts.join(' · ')}</p>`;
}

function renderTags(w) {
  const tags = w.tags || [];
  if (tags.length === 0) return '';
  // Clicking a tag toggles it as a filter (handled in the list's click listener).
  return `<div class="tags">${tags.map(t => {
    const active = state.view.tags.includes(t) ? ' active' : '';
    return `<span class="tag${active}" data-tag="${esc(t)}" title="Filter by this tag">${esc(t)}</span>`;
  }).join('')}</div>`;
}

function renderNotes(w) {
  const notes = w.tastingNotes || [];
  if (notes.length === 0) return '';
  const avg = criticScore(w);
  const avgLine = avg != null
    ? `<p class="avg-score"><span class="label">Avg</span> ${avg} <span class="muted">(100-point scores; ranges at midpoint)</span></p>`
    : '';
  const items = notes.map(n => {
    const score = n.score ? `<span class="score">${esc(n.score)}<small>/${esc(n.scale)}</small></span>`
                          : `<span class="score none">—</span>`;
    const who = [n.critic, n.publication].filter(Boolean).map(esc).join(', ');
    const meta = [formatMonth(n.date), n.drinkFrom || n.drinkTo ? 'Drink ' + formatWindow(n.drinkFrom, n.drinkTo) : '']
      .filter(Boolean).map(esc).join(' · ');
    const src = n.url ? link(n.url, n.via ? `source (via ${n.via})` : 'source') : '';
    return `
      <li class="note">
        ${score}
        <div>
          <div class="note-head"><strong>${who}</strong>${meta ? ` <span class="muted">${meta}</span>` : ''}</div>
          <div class="note-text">${esc(n.summary)} ${src ? `<span class="src">${src}</span>` : ''}</div>
        </div>
      </li>`;
  });
  return `${avgLine}<ul class="notes">${items.join('')}</ul>`;
}

function renderLinks(w) {
  const links = [];
  if (w.wineryUrl) links.push(link(w.wineryUrl, 'Winery website'));
  if (w.regionUrl) links.push(link(w.regionUrl, `${w.region} (Wikipedia)`));
  if (w.appellationUrl) links.push(link(w.appellationUrl, `${w.appellation} (Wikipedia)`));
  if (links.length === 0) return '';
  return `<p class="links"><span class="label">Links</span> ${links.join(' · ')}</p>`;
}

// =====================================================================
// New cellar
// =====================================================================

function newCellar() {
  if (state.dirty && !confirm('You have unsaved changes. Start a new cellar anyway?')) return;
  state.cellar = { format: CAVE_FORMAT, version: CAVE_VERSION, wines: [] };
  state.fileHandle = null;      // first Save will ask where to put it
  state.fileName = 'cellar.cave';
  state.dirty = false;
  state.openIds.clear();
  render();
}

// =====================================================================
// Add / edit dialog
// =====================================================================

function findWine(id) {
  return state.cellar.wines.find(w => w.id === id);
}

// Next free id of the form "w001", "w002", …
function nextId() {
  let max = 0;
  for (const w of state.cellar.wines) {
    const n = parseInt(String(w.id).replace(/^\D+/, ''), 10);
    if (n > max) max = n;
  }
  return 'w' + String(max + 1).padStart(3, '0');
}

// Today as "YYYY-MM-DD" in local time (toISOString() would give UTC).
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Defaults for a new wine. Every field is present (null when unknown),
// matching the rule in the file's _readme.
function blankWine() {
  return {
    winery: null, wineryUrl: null, cuvee: null, vintage: null, color: 'red',
    summary: null, country: null, region: null, regionUrl: null,
    appellation: null, appellationUrl: null, varieties: [],
    bottleSize: 750, count: 1, price: null, dateCellared: todayISO(),
    drinkFrom: null, drinkTo: null, tags: [], tastingNotes: [], notes: null, drunk: null
  };
}

// Fill the country <select> once, sorted by name.
function populateCountries() {
  const opts = Object.entries(COUNTRIES)
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([code, name]) => `<option value="${code}">${esc(name)}</option>`);
  el.countrySelect.innerHTML = '<option value="">—</option>' + opts.join('');
}

// --- Repeating rows ---------------------------------------------------
// Inputs in these rows use data-field (not name) so they aren't confused
// with the wine's own scalar fields when the form is read.

function varietyRowHTML(v = {}) {
  return `
    <div class="variety-row">
      <input data-field="name" list="grape-options" placeholder="Grape" value="${esc(v.name)}">
      <input data-field="pct" type="number" step="any" min="0" max="100" placeholder="%" value="${esc(v.pct)}">
      <input data-field="url" type="url" placeholder="Wikipedia URL" value="${esc(v.url)}">
      <button type="button" class="remove-row" title="Remove">✕</button>
    </div>`;
}

function noteRowHTML(n = {}) {
  const scale = n.scale || 100;
  return `
    <div class="note-row">
      <div class="note-row-grid">
        <input data-field="critic" placeholder="Critic" value="${esc(n.critic)}">
        <input data-field="publication" placeholder="Publication" value="${esc(n.publication)}">
        <input data-field="date" placeholder="YYYY-MM" pattern="\\d{4}-\\d{2}" value="${esc(n.date)}">
        <input data-field="score" placeholder="Score, e.g. 94-96" value="${esc(n.score)}">
        <select data-field="scale">
          <option value="100" ${scale == 100 ? 'selected' : ''}>/100</option>
          <option value="20" ${scale == 20 ? 'selected' : ''}>/20</option>
        </select>
        <input data-field="drinkFrom" type="number" placeholder="Drink from" value="${esc(n.drinkFrom)}">
        <input data-field="drinkTo" type="number" placeholder="Drink to" value="${esc(n.drinkTo)}">
      </div>
      <textarea data-field="summary" rows="2" placeholder="Note summary">${esc(n.summary)}</textarea>
      <div class="note-row-grid">
        <input data-field="url" type="url" placeholder="Source URL" value="${esc(n.url)}">
        <input data-field="via" placeholder="Via (merchant), if any" value="${esc(n.via)}">
        <button type="button" class="remove-row" title="Remove note">✕</button>
      </div>
    </div>`;
}

// Read a repeating row's inputs into an object. Empty → null; number
// inputs → numbers. Returns null if every field is empty.
function readRow(row) {
  const obj = {};
  let any = false;
  for (const input of row.querySelectorAll('[data-field]')) {
    const raw = input.value.trim();
    let val = raw === '' ? null : raw;
    if (val !== null && input.type === 'number') val = Number(val);
    obj[input.dataset.field] = val;
    if (val !== null && input.tagName !== 'SELECT') any = true;   // a select always has a value
  }
  return any ? obj : null;
}

// --- Open / fill / read / save ----------------------------------------

function openEditor(id) {
  state.editingId = id;
  const w = id ? findWine(id) : blankWine();
  el.editTitle.textContent = id ? `Edit: ${w.winery} ${w.vintage ?? ''}` : 'Add wine';
  el.btnDelete.hidden = !id;

  // Scalar fields: every form control with a name attribute.
  for (const input of el.form.querySelectorAll('[name]')) {
    input.value = w[input.name] ?? '';
  }
  el.varietyRows.innerHTML = (w.varieties || []).map(varietyRowHTML).join('');
  el.noteRows.innerHTML = (w.tastingNotes || []).map(noteRowHTML).join('');
  el.tagInput.value = '';
  state.editTags = [...(w.tags || [])];
  drawEditTags();
  buildSuggestions();

  // Snapshot for the "discard changes?" check on Cancel / Esc.
  state.editSnapshot = JSON.stringify(readForm());

  el.dialog.showModal();   // modal: blocks the page behind; Esc closes it
  el.form.scrollTop = 0;
}

// Collect the form into a plain object of wine fields.
function readForm() {
  const out = {};
  for (const input of el.form.querySelectorAll('[name]')) {
    const raw = input.value.trim();
    if (raw === '') out[input.name] = null;
    else out[input.name] = input.hasAttribute('data-num') ? Number(raw) : raw;
  }
  out.varieties = [...el.varietyRows.children].map(readRow).filter(Boolean);
  // Tags: the chips, plus anything typed but not yet turned into a chip.
  out.tags = [...state.editTags];
  for (const t of splitTags(el.tagInput.value)) if (!out.tags.includes(t)) out.tags.push(t);
  out.tastingNotes = [...el.noteRows.children].map(readRow).filter(Boolean);
  for (const n of out.tastingNotes) n.scale = Number(n.scale);   // select values are strings
  return out;
}

// --- Unsaved-change guard ---------------------------------------------

function editorHasChanges() {
  return JSON.stringify(readForm()) !== state.editSnapshot;
}

// Cancel button: confirm before throwing away edits.
function cancelEditor() {
  if (editorHasChanges() && !confirm('Discard your changes to this wine?')) return;
  el.dialog.close();
}

// --- Tag chip editor -------------------------------------------------

// "Black Cherry, cedar" → ['black cherry', 'cedar']. Tags are kept lowercase
// so "Cassis" and "cassis" can't both exist.
function splitTags(text) {
  return text.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}

function addEditTags(text) {
  for (const t of splitTags(text)) {
    if (!state.editTags.includes(t)) state.editTags.push(t);
  }
  el.tagInput.value = '';
  drawEditTags();
}

function drawEditTags() {
  el.tagEditChips.innerHTML = state.editTags
    .map(t => `<span class="tag">${esc(t)} <button type="button" class="chip-x" data-remove-edit-tag="${esc(t)}" title="Remove tag">✕</button></span>`)
    .join('');
}

// --- Suggestions for tags and grapes ----------------------------------

// Fill the <datalist>s: tags used anywhere in the cellar, and grapes from
// GRAPES plus any others already in the file.
function buildSuggestions() {
  const wines = state.cellar.wines;
  const tags = [...new Set(wines.flatMap(w => w.tags || []))].sort();
  el.tagOptions.innerHTML = tags.map(t => `<option value="${esc(t)}">`).join('');

  const names = new Set(Object.keys(GRAPES));
  for (const w of wines) for (const g of w.varieties || []) if (g.name) names.add(g.name);
  el.grapeOptions.innerHTML = [...names].sort((a, b) => a.localeCompare(b))
    .map(n => `<option value="${esc(n)}">`).join('');
}

// Wikipedia URL for a grape name: the built-in list first, then the file.
// Matching ignores case and accents ("carmenere" finds "Carmenère").
function grapeUrl(name) {
  const key = fold(name.trim());
  if (!key) return null;
  for (const [n, url] of Object.entries(GRAPES)) if (fold(n) === key) return url;
  for (const w of state.cellar.wines) {
    for (const g of w.varieties || []) if (g.url && fold(g.name) === key) return g.url;
  }
  return null;
}

// When a grape name changes, fill in its link — but only if the URL box is
// empty or still holds a link we filled in automatically, so a hand-typed
// URL is never overwritten.
function onGrapeNameInput(input) {
  const urlInput = input.closest('.variety-row').querySelector('[data-field="url"]');
  const isAuto = urlInput.value === '' || urlInput.dataset.auto === urlInput.value;
  if (!isAuto) return;
  const url = grapeUrl(input.value) || '';
  urlInput.value = url;
  urlInput.dataset.auto = url;
}

function saveEditor(e) {
  e.preventDefault();   // stop the browser's normal form submission

  // Cross-field check the built-in validation can't express.
  const drinkTo = el.form.elements.drinkTo;
  const from = Number(el.form.elements.drinkFrom.value);
  const to = Number(drinkTo.value);
  drinkTo.setCustomValidity(from && to && to < from ? '"Drink to" is before "Drink from".' : '');
  if (!el.form.reportValidity()) return;   // shows the browser's own error bubbles

  const fields = readForm();
  if (state.editingId) {
    // Update in place: keeps id, drunk and any fields the form doesn't show.
    Object.assign(findWine(state.editingId), fields);
  } else {
    const w = { id: nextId(), ...blankWine(), ...fields, drunk: null };
    state.cellar.wines.push(w);
    state.openIds.add(w.id);   // show the new wine expanded
  }
  el.dialog.close();
  changed();
}

function deleteFromEditor() {
  const w = findWine(state.editingId);
  if (!confirm(`Delete ${w.winery} ${w.vintage ?? ''}?\n\nThis removes the entry and its notes. (Closing without saving the file would undo it.)`)) return;
  state.cellar.wines = state.cellar.wines.filter(x => x.id !== w.id);
  state.openIds.delete(w.id);
  el.dialog.close();
  changed();
}

// =====================================================================
// Drinking / undrinking
//
// Drinking a bottle copies the cellar entry into a new "drunk" entry
// (count 1, with a drunk record and a sourceId pointing back), then lowers
// the cellar entry's count, removing it at 0.
// Undrinking deletes the drunk record and returns the bottle: +1 on the
// matching cellar entry if it still exists, otherwise the drunk entry
// itself becomes the cellar entry again (reusing the original id if free).
// =====================================================================

// mode 'drink': id is a cellar entry. mode 'edit': id is a drunk entry.
function openDrunkDialog(mode, id) {
  const w = findWine(id);
  state.drunkEdit = { mode, id };
  const f = el.drunkForm.elements;
  const label = `${w.winery} ${w.vintage ?? ''}`;

  if (mode === 'drink') {
    el.drunkTitle.textContent = `Mark drunk: ${label}`;
    el.drunkSubtitle.textContent = w.count > 1
      ? `${w.count} bottles in the cellar; ${w.count - 1} will remain.`
      : 'This is the last bottle; the cellar entry will be removed (your drunk entry keeps all its details).';
    f.date.value = todayISO();
    f.rating.value = '';
    f.notes.value = '';
  } else {
    el.drunkTitle.textContent = `My notes: ${label}`;
    el.drunkSubtitle.textContent = '';
    f.date.value = w.drunk.date || '';
    f.rating.value = w.drunk.rating ?? '';
    f.notes.value = w.drunk.notes || '';
  }
  state.drunkSnapshot = drunkFormValues();
  el.drunkDialog.showModal();
}

function drunkFormValues() {
  const f = el.drunkForm.elements;
  return JSON.stringify([f.date.value, f.rating.value, f.notes.value]);
}

function cancelDrunkDialog() {
  if (drunkFormValues() !== state.drunkSnapshot && !confirm('Discard your rating and notes?')) return;
  el.drunkDialog.close();
}

function saveDrunkDialog(e) {
  e.preventDefault();
  if (!el.drunkForm.reportValidity()) return;
  const f = el.drunkForm.elements;
  const record = {
    date: f.date.value,
    rating: f.rating.value === '' ? null : Number(f.rating.value),
    notes: f.notes.value.trim() || null
  };

  const { mode, id } = state.drunkEdit;
  const w = findWine(id);
  if (mode === 'drink') {
    drinkBottle(w, record);
  } else {
    w.drunk = record;
  }
  el.drunkDialog.close();
  changed();
}

function drinkBottle(w, record) {
  // structuredClone makes a deep copy, so the drunk entry's arrays
  // (tags, notes, grapes) aren't shared with the cellar entry.
  const { id, ...rest } = structuredClone(w);
  // Gotcha: in an object literal, a repeated key keeps its first position
  // but takes the last value — so count and drunk stay in their usual places.
  const drunkEntry = { id: nextId(), sourceId: w.id, ...rest, count: 1, drunk: record };
  state.cellar.wines.push(drunkEntry);
  log(`Drank ${w.id} → ${drunkEntry.id}`);

  w.count -= 1;
  if (w.count <= 0) {
    state.cellar.wines = state.cellar.wines.filter(x => x !== w);
    state.openIds.delete(w.id);
  }
}

// Same wine, for matching a returned bottle when the original id is gone.
function sameWine(a, b) {
  return a.winery === b.winery && a.cuvee === b.cuvee &&
         a.vintage === b.vintage && a.bottleSize === b.bottleSize;
}

function undrink(id) {
  const d = findWine(id);
  const msg = `Return this bottle of ${d.winery} ${d.vintage ?? ''} to the cellar?\n\n` +
              `This will permanently delete your rating and notes from ${formatDate(d.drunk.date)}.`;
  if (!confirm(msg)) return;

  const wines = state.cellar.wines;
  const target = wines.find(x => !x.drunk && x.id === d.sourceId) ||
                 wines.find(x => !x.drunk && sameWine(x, d));
  if (target) {
    // Cellar entry still exists: add the bottle back and drop the drunk entry.
    target.count += 1;
    state.cellar.wines = wines.filter(x => x !== d);
    state.openIds.delete(d.id);
    log(`Undrank ${d.id} → ${target.id} now has ${target.count}`);
  } else {
    // Cellar entry was removed at 0: turn the drunk entry back into it.
    if (d.sourceId && !findWine(d.sourceId)) {
      state.openIds.delete(d.id);
      d.id = d.sourceId;
    }
    delete d.sourceId;
    d.count = 1;
    d.drunk = null;
    log(`Undrank: recreated ${d.id}`);
  }
  changed();
}

// =====================================================================
// Wiring
// =====================================================================

el.btnNew.addEventListener('click', newCellar);
el.btnAdd.addEventListener('click', () => openEditor(null));

// Edit buttons live inside each wine row; one listener on the list handles
// them all ("event delegation").
el.list.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (btn) {
    const id = btn.closest('.wine').dataset.id;
    switch (btn.dataset.action) {
      case 'edit':       openEditor(id); break;
      case 'drink':      openDrunkDialog('drink', id); break;
      case 'edit-drunk': openDrunkDialog('edit', id); break;
      case 'undrink':    undrink(id); break;
    }
    return;
  }
  const tag = e.target.closest('[data-tag]');
  if (tag) toggleTagFilter(tag.dataset.tag);
});

el.drunkForm.addEventListener('submit', saveDrunkDialog);
el.drunkCancel.addEventListener('click', cancelDrunkDialog);

// Esc fires a 'cancel' event on a modal dialog; preventDefault keeps it open.
// Gotcha: Chrome won't let a page block Esc twice in a row without some
// other click or keypress in between, so a second Esc closes regardless.
el.drunkDialog.addEventListener('cancel', (e) => {
  if (drunkFormValues() !== state.drunkSnapshot && !confirm('Discard your rating and notes?')) e.preventDefault();
});
el.dialog.addEventListener('cancel', (e) => {
  if (editorHasChanges() && !confirm('Discard your changes to this wine?')) e.preventDefault();
});

// --- Welcome panel and column headers ---
el.wReopen.addEventListener('click', reopenLast);
el.wOpen.addEventListener('click', openFile);
el.wNew.addEventListener('click', newCellar);
el.listHeader.addEventListener('click', (e) => {
  const h = e.target.closest('[data-sort]');
  if (h) sortByHeader(h.dataset.sort);
});

// --- Tag chip editor (edit dialog) ---
el.tagInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault();   // Enter would otherwise submit the whole form
    addEditTags(el.tagInput.value);
  } else if (e.key === 'Backspace' && el.tagInput.value === '' && state.editTags.length) {
    state.editTags.pop();   // Backspace in an empty box removes the last chip
    drawEditTags();
  }
});
// Picking a suggestion from the datalist fires 'input' without being a
// normal keystroke (no inputType, or 'insertReplacementText'); add it at once.
el.tagInput.addEventListener('input', (e) => {
  if (!e.inputType || e.inputType === 'insertReplacementText') addEditTags(el.tagInput.value);
});
el.tagEditChips.addEventListener('click', (e) => {
  const x = e.target.closest('[data-remove-edit-tag]');
  if (!x) return;
  state.editTags = state.editTags.filter(t => t !== x.dataset.removeEditTag);
  drawEditTags();
});

// --- Grape picker: fill in the Wikipedia link when a known grape is entered ---
el.varietyRows.addEventListener('input', (e) => {
  if (e.target.dataset.field === 'name') onGrapeNameInput(e.target);
});

// --- Filter bar ---
// Each control updates state.view, then re-renders.
el.fSearch.addEventListener('input', () => { state.view.search = el.fSearch.value; render(); });
el.fSort.addEventListener('change', () => { state.view.sortKey = el.fSort.value; render(); });
el.fSortDir.addEventListener('click', () => {
  state.view.sortDir *= -1;
  syncFilterInputs();
  render();
});
el.fStatus.addEventListener('change', () => { state.view.status = el.fStatus.value; render(); });
el.fReady.addEventListener('change', () => { state.view.readyNow = el.fReady.checked; render(); });
// Show prices. Turning it off also drops any price sort or price range,
// so nothing price-related keeps affecting (or hinting at) the list.
el.fPrices.addEventListener('change', () => {
  const v = state.view;
  v.showPrices = el.fPrices.checked;
  if (!v.showPrices) {
    if (v.sortKey === 'price') { const d = defaultView(); v.sortKey = d.sortKey; v.sortDir = d.sortDir; }
    delete v.ranges.price;
    syncFilterInputs();
  }
  render();
});
// Collapse all: forget every expanded row (including ones currently
// filtered out), then redraw with everything closed.
el.fCollapse.addEventListener('click', () => {
  state.openIds.clear();
  render();
});
el.fTogglePanel.addEventListener('click', () => {
  el.filterPanel.hidden = !el.filterPanel.hidden;
  render();   // updates the button label
});
el.fReset.addEventListener('click', () => {
  state.view = defaultView();
  syncFilterInputs();
  render();
});
// Category selects and range inputs are rebuilt dynamically, so listen on
// their containers ("event delegation").
el.fCats.addEventListener('change', (e) => {
  const s = e.target.closest('[data-cat]');
  if (s) { state.view.cats[s.dataset.cat] = s.value; render(); }
});
el.fRanges.addEventListener('input', (e) => {
  const i = e.target.closest('[data-range]');
  if (!i) return;
  const field = NUMERIC_FIELDS.find(f => f.key === i.dataset.range);
  const r = (state.view.ranges[field.key] ||= { min: null, max: null });
  // Number inputs give strings; empty means "no limit". Dates stay strings.
  r[i.dataset.end] = i.value === '' ? null : (field.type === 'number' ? Number(i.value) : i.value);
  render();
});
el.fTagAdd.addEventListener('change', () => {
  const t = el.fTagAdd.value;
  el.fTagAdd.value = '';
  if (t && !state.view.tags.includes(t)) toggleTagFilter(t);
});
el.fTagChips.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-remove-tag]');
  if (chip) toggleTagFilter(chip.dataset.removeTag);
});

buildFilterControls();

el.form.addEventListener('submit', saveEditor);
el.btnCancel.addEventListener('click', cancelEditor);
el.btnDelete.addEventListener('click', deleteFromEditor);
el.btnAddVariety.addEventListener('click', () => el.varietyRows.insertAdjacentHTML('beforeend', varietyRowHTML()));
el.btnAddNote.addEventListener('click', () => el.noteRows.insertAdjacentHTML('beforeend', noteRowHTML()));
// Remove buttons in repeating rows (delegated, since rows come and go).
el.form.addEventListener('click', (e) => {
  if (e.target.classList.contains('remove-row')) {
    e.target.closest('.variety-row, .note-row').remove();
  }
});

populateCountries();

el.btnOpen.addEventListener('click', openFile);
el.btnSave.addEventListener('click', saveFile);
el.btnSaveAs.addEventListener('click', saveFileAs);

// Ctrl+S / Cmd+S saves (and blocks the browser's own "save page" dialog).
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveFile();
  }
});

// Warn before closing the tab with unsaved changes.
window.addEventListener('beforeunload', (e) => {
  if (state.dirty) e.preventDefault();
});

// Scrollbar "inactive" state. When the list fits without scrolling, the
// browser draws no scrollbar thumb, so the empty track reads as a blank strip.
// Tag <main> with .no-scroll in that case; style.css then draws the whole
// track as a full-length thumb. A ResizeObserver fires whenever an observed
// element changes size: <main> itself (window resize, filter panel opening)
// and each of its children (wines added, expanded, filtered out, etc.).
const mainEl = document.querySelector('main');
function updateScrollState() {
  mainEl.classList.toggle('no-scroll', mainEl.scrollHeight <= mainEl.clientHeight);
}
const scrollObserver = new ResizeObserver(updateScrollState);
scrollObserver.observe(mainEl);
for (const child of mainEl.children) scrollObserver.observe(child);

render();

// Look up the file remembered from last time (async), then show the
// "Reopen" button on the welcome panel if there is one.
if (hasFSA) {
  recallHandle().then(handle => {
    if (handle && !state.cellar) {
      state.lastHandle = handle;
      render();
    }
  });
}
