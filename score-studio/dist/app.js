import { GLYPHS, TUNINGS, createProject, emptyProject, validateProject, formatTime } from './project.js';
import { AudioEngine, frequencyFor } from './audio.js';

const $ = selector => document.querySelector(selector);
const STORAGE_KEY = 'niek1nut2.score.v1';
const SHORTCUTS = [

/* Astra wrote the Halberstadt keyboard layout:
 一 犬 二 猫 三 混 叮 四 男 五 米 六
 'a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j'

 But this is not applicable. We adopt the following layout: 
一 二 三: r f v
四 五 六: e d c

犬 猫 混: i k ,
叮 男 米: u j m

which gives:
*/

'r', 'i', 'f', 'k', 'v', ',', 'u', 'e', 'j', 'd', 'm', 'c'
];
const VOICE_NAMES = { plucked: 'Plucked strings', soft: 'Soft keys', sine: 'Pure tone' };
const engine = new AudioEngine();
let project = createProject();
let storageAvailable = true;
let loadMessage = '';
try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) project = validateProject(JSON.parse(saved));
} catch {
  storageAvailable = false;
  loadMessage = 'The saved session could not be opened. A demo is ready; use Save project to keep your work.';
}
let activeTrackId = project.tracks[0].id;
let pitch = 0;
let octave = 0;
let duration = 2;
let tool = 'draw';
let selectedStep = -1;
let playing = false;
let currentStep = 0;
let playRequest = 0;
let showUnicode = false;
let toastTimer;
let confirmation;
const undoStack = [];
const redoStack = [];
const track = () => project.tracks.find(item => item.id === activeTrackId) || project.tracks[0];
const prefix = value => (value < 0 ? '下' : '上').repeat(Math.abs(value));
const notation = note => `${prefix(note.octave)}${GLYPHS[note.pitch]}`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 5000);
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    storageAvailable = true;
  } catch { storageAvailable = false; }
  $('#save-status').textContent = storageAvailable ? '筆終於此機' : 'Use Save project to keep your work';
}

function stop(reset = false) {
  playRequest += 1;
  engine.stop();
  playing = false;
  if (reset) currentStep = 0;
  updateTransport();
}

function updateTransport() {
  const button = $('#play');
  button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  button.title = `${playing ? 'Pause' : 'Play'} · Space`;
  button.innerHTML = playing
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7Z"/></svg>';
  $('#elapsed').textContent = formatTime(currentStep * 30 / project.tempo);
  $('#position').textContent = `BAR ${String(Math.floor(currentStep / 8) + 1).padStart(2, '0')} · BEAT ${Math.floor(currentStep % 8 / 2) + 1}`;
  document.querySelectorAll('.note-cell.playing').forEach(cell => cell.classList.remove('playing'));
  if (playing) $(`[data-step="${currentStep}"]`)?.classList.add('playing');
}

async function togglePlayback() {
  if (playing) { stop(); return; }
  const request = ++playRequest;
  playing = true;
  updateTransport();
  try {
    await engine.start(project, {
      fromStep: currentStep,
      onStep(step) {
        if (request !== playRequest) return;
        currentStep = step;
        updateTransport();
        if (step % 8 === 0) revealStep(step);
      },
      onEnd() {
        if (request !== playRequest) return;
        playing = false;
        currentStep = 0;
        updateTransport();
      },
    });
  } catch (error) {
    if (request !== playRequest) return;
    playing = false;
    updateTransport();
    toast(`Audio could not start: ${error.message}`);
  }
}

function commit(change, { scrollToStart = false, stopPlayback = true } = {}) {
  const previous = JSON.stringify(project);
  const draft = JSON.parse(previous);
  change(draft);
  let next;
  try { next = validateProject(draft); }
  catch (error) { toast(error.message); render(); return; }
  if (JSON.stringify(next) === previous) return;
  if (stopPlayback) stop();
  undoStack.push(previous);
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
  project = next;
  reconcile();
  persist();
  render({ scrollToStart });
}

function reconcile() {
  if (!project.tracks.some(item => item.id === activeTrackId)) activeTrackId = project.tracks[0].id;
  currentStep = Math.min(currentStep, project.bars * 8 - 1);
  selectedStep = Math.min(selectedStep, project.bars * 8 - 1);
}

function history(backward) {
  const source = backward ? undoStack : redoStack;
  const destination = backward ? redoStack : undoStack;
  if (!source.length) return;
  stop();
  destination.push(JSON.stringify(project));
  project = validateProject(JSON.parse(source.pop()));
  reconcile();
  persist();
  render();
}

function confirmAction(title, text, action, buttonText = 'Continue') {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#accept-confirm').textContent = buttonText;
  confirmation = action;
  $('#confirm-dialog').showModal();
}

function renderTracks() {
  const list = $('#track-list');
  list.replaceChildren();
  project.tracks.forEach(item => {
    const row = element('div', `track${item.id === activeTrackId ? ' selected' : ''}`);
    const main = element('button', 'track-main');
    main.setAttribute('aria-label', `Edit ${item.name}`);
    main.setAttribute('aria-pressed', String(item.id === activeTrackId));
    main.append(element('span', 'track-color'));
    const names = element('span');
    names.append(element('span', 'track-name', item.name), element('span', 'track-voice', VOICE_NAMES[item.voice]));
    main.append(names);
    main.addEventListener('click', () => { activeTrackId = item.id; selectedStep = -1; render(); });
    const controls = element('div', 'track-controls');
    for (const [property, label, name] of [['muted', 'M', 'Mute'], ['solo', 'S', 'Solo']]) {
      const button = element('button', item[property] ? 'active' : '', label);
      button.title = `${name} ${item.name}`;
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', String(item[property]));
      button.onclick = () => commit(draft => { const target = draft.tracks.find(t => t.id === item.id); target[property] = !target[property]; });
      controls.append(button);
    }
    if (project.tracks.length > 1) {
      const remove = element('button', 'delete-track', '×');
      remove.setAttribute('aria-label', `Remove ${item.name}`);
      remove.title = `Remove ${item.name}`;
      remove.onclick = () => confirmAction(`Remove ${item.name}?`, 'Its notes will be removed. You can restore the instrument with Undo.', () => commit(draft => { draft.tracks = draft.tracks.filter(t => t.id !== item.id); }), 'Remove');
      controls.append(remove);
    }
    row.append(main, controls);
    list.append(row);
  });
  $('#add-track').disabled = project.tracks.length >= 4;
}

function renderScore() {
  const score = $('#score');
  score.replaceChildren();
  for (let bar = 0; bar < project.bars; bar += 1) {
    const column = element('div', 'bar');
    column.append(element('div', 'bar-label', String(bar + 1).padStart(2, '0')));
    for (let offset = 0; offset < 8; offset += 1) {
      const step = bar * 8 + offset;
      const note = track().notes.find(n => n.step <= step && n.step + n.duration > step);
      const starts = note?.step === step;
      const cell = element('button', `note-cell${step === selectedStep ? ' selected' : ''}`);
      cell.dataset.step = step;
      cell.tabIndex = step === Math.max(0, selectedStep) ? 0 : -1;
      const beat = offset / 2 + 1;
      const label = `Bar ${bar + 1}, beat ${beat}: ${note ? `${starts ? '' : 'sustain '}${notation(note)}, ${note.duration / 2} beats, ${frequencyFor(note.pitch, note.octave, project.tuning).toFixed(2)} Hz` : 'empty'}`;
      cell.setAttribute('aria-label', label);
      cell.title = `${label}. ${tool === 'erase' ? 'Click to erase' : `Click to write ${notation({ pitch, octave })}`}.`;
      if (starts) {
        const symbol = element('span', `note-symbol${note.octave ? ' with-prefix' : ''}${Math.abs(note.octave) === 2 ? ' double-prefix' : ''}`);
        if (note.octave) symbol.append(element('span', 'glyph octave-prefix', prefix(note.octave)));
        symbol.append(element('span', 'glyph', GLYPHS[note.pitch]));
        cell.append(symbol);
        if (showUnicode) cell.append(element('span', 'unicode-label', notation(note)));
      } else if (note) cell.append(element('span', 'note-line'));
      else cell.append(element('span', 'rest-dot'));
      if (offset % 2 === 0) cell.append(element('span', 'beat-number', String(offset / 2 + 1)));
      cell.addEventListener('click', () => writeAt(step));
      cell.addEventListener('contextmenu', event => { event.preventDefault(); eraseAt(step); });
      cell.addEventListener('focus', () => { selectedStep = step; markSelection(); });
      column.append(cell);
    }
    score.append(column);
  }
  $('#note-count').textContent = `${track().notes.length} notes`;
  $('#bar-count').textContent = `${project.bars} ${project.bars === 1 ? 'bar' : 'bars'}`;
  $('#add-bar').disabled = project.bars >= 16;
  $('#remove-bar').disabled = project.bars <= 1;
}

function markSelection() {
  document.querySelectorAll('.note-cell').forEach(cell => {
    const selected = Number(cell.dataset.step) === selectedStep;
    cell.classList.toggle('selected', selected);
    cell.tabIndex = selected ? 0 : -1;
  });
}

function renderPalette() {
  const palette = $('#palette');
  palette.replaceChildren();
  GLYPHS.forEach((glyph, index) => {
    const button = element('button', `tone-key${index === pitch ? ' selected' : ''}`);
    button.dataset.pitch = index;
    button.setAttribute('aria-label', `${glyph}, ${frequencyFor(index, octave, project.tuning).toFixed(2)} Hz, key ${SHORTCUTS[index].toUpperCase()}`);
    button.setAttribute('aria-pressed', String(index === pitch));
    button.title = `${prefix(octave)}${glyph} · ${frequencyFor(index, octave, project.tuning).toFixed(2)} Hz`;
    button.append(element('span', 'glyph', glyph), element('span', 'key-shortcut', SHORTCUTS[index].toUpperCase()), element('span', 'tone-unicode', glyph));
    button.addEventListener('click', () => selectPitch(index));
    palette.append(button);
  });
  $('#selected-frequency').textContent = `${frequencyFor(pitch, octave, project.tuning).toFixed(2)} Hz`;
}

function render({ scrollToStart = false } = {}) {
  const scroll = $('#paper-viewport').scrollLeft;
  $('#project-title').value = project.title;
  $('#score-title').textContent = project.title;
  $('#active-track-name').textContent = track().name;
  $('#score-meta').textContent = `${project.bars} ${project.bars === 1 ? 'bar' : 'bars'} `;
  $('#tempo').value = project.tempo;
  $('#voice').value = track().voice;
  $('#track-volume').value = Math.round(track().volume * 100);
  $('#track-volume-label').textContent = `${Math.round(track().volume * 100)}%`;
  $('#master-volume').value = Math.round(project.masterVolume * 100);
  $('#loop').classList.toggle('active', project.loop);
  $('#loop').setAttribute('aria-pressed', String(project.loop));
  document.querySelectorAll('[data-tuning]').forEach(button => {
    const active = button.dataset.tuning === project.tuning;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $('#undo').disabled = undoStack.length === 0;
  $('#redo').disabled = redoStack.length === 0;
  renderTracks();
  renderScore();
  renderPalette();
  updateTransport();
  $('#paper-viewport').scrollLeft = scrollToStart ? $('#paper-viewport').scrollWidth : scroll;
}

function revealStep(step) {
  const cell = $(`[data-step="${step}"]`);
  if (!cell) return;
  const viewport = $('#paper-viewport');
  const bounds = viewport.getBoundingClientRect();
  const rect = cell.getBoundingClientRect();
  if (rect.left < bounds.left + 12) viewport.scrollLeft -= bounds.left + 12 - rect.left;
  else if (rect.right > bounds.right - 12) viewport.scrollLeft += rect.right - bounds.right + 12;
}

function audition(note) {
  engine.setVolume(project.masterVolume);
  engine.preview(note, { tuning: project.tuning, voice: track().voice, volume: track().volume }).catch(error => toast(`Audio could not start: ${error.message}`));
}

function selectPitch(index) {
  pitch = index;
  tool = 'draw';
  updateTool();
  renderPalette();
  audition({ pitch, octave });
}

function writeAt(step) {
  selectedStep = step;
  if (tool === 'erase') { eraseAt(step); return; }
  const note = { step, pitch, octave, duration: Math.min(duration, project.bars * 8 - step) };
  commit(draft => {
    const target = draft.tracks.find(t => t.id === activeTrackId);
    target.notes = target.notes.filter(n => n.step + n.duration <= step || n.step >= step + note.duration);
    target.notes.push(note);
  });
  markSelection();
  $(`[data-step="${step}"]`)?.focus({ preventScroll: true });
  audition(note);
}

function eraseAt(step) {
  selectedStep = step;
  commit(draft => {
    const target = draft.tracks.find(t => t.id === activeTrackId);
    target.notes = target.notes.filter(n => !(n.step <= step && n.step + n.duration > step));
  });
  markSelection();
  $(`[data-step="${step}"]`)?.focus({ preventScroll: true });
}

function updateTool() {
  for (const name of ['draw', 'erase']) {
    $(`#${name}-tool`).classList.toggle('active', tool === name);
    $(`#${name}-tool`).setAttribute('aria-pressed', String(tool === name));
  }
}

function download(blob, extension) {
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = `${project.title.replace(/[\\/:*?"<>|]/g, '-').trim() || 'score'}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$('#play').onclick = togglePlayback;
$('#stop').onclick = () => stop(true);
$('#rewind').onclick = () => { stop(true); revealStep(0); };
$('#loop').onclick = () => commit(draft => { draft.loop = !draft.loop; });
$('#tempo').onchange = event => {
  const value = Number(event.target.value);
  if (!Number.isFinite(value) || value < 40 || value > 220) { toast('Choose a tempo between 40 and 220 BPM.'); event.target.value = project.tempo; return; }
  commit(draft => { draft.tempo = value; });
};
$('#project-title').onchange = event => commit(draft => { draft.title = event.target.value.trim() || 'Untitled score'; });
$('#voice').onchange = event => commit(draft => { draft.tracks.find(t => t.id === activeTrackId).voice = event.target.value; });
$('#track-volume').oninput = event => { $('#track-volume-label').textContent = `${event.target.value}%`; };
$('#track-volume').onchange = event => commit(draft => { draft.tracks.find(t => t.id === activeTrackId).volume = Number(event.target.value) / 100; });
$('#master-volume').oninput = event => {
  engine.setVolume(Number(event.target.value) / 100);
};
$('#master-volume').onchange = event => commit(draft => { draft.masterVolume = Number(event.target.value) / 100; }, { stopPlayback: false });
document.querySelectorAll('[data-tuning]').forEach(button => { button.onclick = () => commit(draft => { draft.tuning = button.dataset.tuning; }); });
$('#octave').onchange = event => { octave = Number(event.target.value); renderPalette(); audition({ pitch, octave }); };
$('#duration').onchange = event => { duration = Number(event.target.value); };
$('#draw-tool').onclick = () => { tool = 'draw'; updateTool(); };
$('#erase-tool').onclick = () => { tool = 'erase'; updateTool(); };
$('#undo').onclick = () => history(true);
$('#redo').onclick = () => history(false);
$('#add-track').onclick = () => {
  if (project.tracks.length >= 4) return;
  const id = `track-${Date.now()}`;
  commit(draft => { draft.tracks.push({ id, name: `Instrument ${draft.tracks.length + 1}`, voice: 'plucked', volume: 0.6, muted: false, solo: false, notes: [] }); });
  activeTrackId = id;
  render();
};
$('#add-bar').onclick = () => commit(draft => { if (draft.bars < 16) draft.bars += 1; });
$('#remove-bar').onclick = () => {
  if (project.bars <= 1) return;
  const remove = () => commit(draft => {
    draft.bars -= 1;
    draft.tracks.forEach(item => { item.notes = item.notes.filter(n => n.step < draft.bars * 8).map(n => ({ ...n, duration: Math.min(n.duration, draft.bars * 8 - n.step) })); });
  });
  const hasNotes = project.tracks.some(item => item.notes.some(n => n.step + n.duration > (project.bars - 1) * 8));
  if (hasNotes) confirmAction('Remove the last bar?', 'Notes in the last bar will be removed or shortened. You can restore them with Undo.', remove, 'Remove bar');
  else remove();
};
$('#new-button').onclick = () => confirmAction('Start a new score?', 'The current session will be replaced with an empty score. Save it first if you want a file; Undo can restore it during this session.', () => {
  commit(draft => Object.assign(draft, emptyProject()), { scrollToStart: true });
  currentStep = 0;
  selectedStep = -1;
  render({ scrollToStart: true });
}, 'New score');
$('#save-button').onclick = () => {
  download(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }), 'json');
  toast('Project saved as an editable JSON file.');
};
$('#import-button').onclick = () => { $('#import-file').value = ''; $('#import-file').click(); };
$('#import-file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 1024 * 1024) throw new Error('Project files must be smaller than 1 MB.');
    const imported = validateProject(JSON.parse(await file.text()));
    confirmAction('Open this project?', `“${imported.title}” will replace the current session. You can restore this session with Undo.`, () => {
      commit(draft => Object.assign(draft, imported), { scrollToStart: true });
      currentStep = 0;
      selectedStep = -1;
      render({ scrollToStart: true });
      toast('Project opened.');
    }, 'Open project');
  } catch (error) { toast(`Could not open project: ${error.message}`); }
};
$('#export-button').onclick = async () => {
  const button = $('#export-button');
  const originalLabel = button.innerHTML;
  button.disabled = true;
  button.textContent = 'Rendering…';
  try {
    const wav = await engine.exportWav(project);
    download(wav, 'wav');
    toast('WAV exported: one full pass with your selected tuning.');
  } catch (error) { toast(`Could not export audio: ${error.message}`); }
  finally { button.disabled = false; button.innerHTML = originalLabel; }
};
$('#show-unicode').onclick = () => {
  showUnicode = !showUnicode;
  document.body.classList.toggle('show-unicode', showUnicode);
  $('#show-unicode').setAttribute('aria-pressed', String(showUnicode));
  $('#show-unicode').textContent = showUnicode ? '無使中国字' : '目中国字';
  renderScore();
  updateTransport();
};
$('#guide-button').onclick = () => $('#guide').showModal();
$('#close-guide').onclick = () => $('#guide').close();
$('#cancel-confirm').onclick = () => { confirmation = undefined; $('#confirm-dialog').close(); };
$('#accept-confirm').onclick = () => { const action = confirmation; confirmation = undefined; $('#confirm-dialog').close(); action?.(); };
$('#confirm-dialog').addEventListener('cancel', () => { confirmation = undefined; });
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => {
  const rect = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
}));

document.addEventListener('keydown', event => {
  if (event.target.closest('input, select, textarea, [contenteditable="true"]') || $('dialog[open]')) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); history(!event.shiftKey); return; }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.code === 'Space') { event.preventDefault(); if (!event.repeat) togglePlayback(); return; }
  if (event.key === 'Backspace' || event.key === 'Delete') { if (selectedStep >= 0) { event.preventDefault(); eraseAt(selectedStep); } return; }
  const keyIndex = SHORTCUTS.indexOf(event.key.toLowerCase());
  if (keyIndex >= 0) { event.preventDefault(); if (!event.repeat) selectPitch(keyIndex); return; }
  const moves = { ArrowDown: 1, ArrowUp: -1, ArrowLeft: 8, ArrowRight: -8 };
  if (Object.hasOwn(moves, event.key)) {
    event.preventDefault();
    selectedStep = Math.max(0, Math.min(project.bars * 8 - 1, Math.max(0, selectedStep) + moves[event.key]));
    markSelection();
    revealStep(selectedStep);
    $(`[data-step="${selectedStep}"]`)?.focus({ preventScroll: true });
  }
});

document.addEventListener('visibilitychange', () => { if (document.hidden && playing) stop(); });
window.addEventListener('pagehide', () => engine.stop());
document.fonts.load('24px Linzklar', `${GLYPHS.join('')}下上`).then(faces => {
  $('#font-status').textContent = faces.length ? 'Linzklar Rounded · loaded' : 'Notation font unavailable';
  if (!faces.length) toast('The notation font could not load. Unicode characters are shown.');
}).catch(() => {
  $('#font-status').textContent = 'Unicode fallback font';
  toast('The notation font could not load. Unicode characters are shown.');
});
render({ scrollToStart: true });
if (!loadMessage) persist();
else toast(loadMessage);
