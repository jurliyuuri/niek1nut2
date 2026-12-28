import { GLYPHS, TUNINGS, INSTRUMENTS, instrumentForTrack, instrumentSettings, createProject, emptyProject, validateProject, formatTime, stepsPerBar, totalSteps, STEP_SUBDIVISIONS, MAX_BARS, MAX_TRACKS, MIN_OCTAVE, MAX_OCTAVE, TEMPO_OPTIONS, stepSeconds, cyclesPerCtu, resolveTrackNotes, tempoToBpm } from './project.js';
import { barLayout, barOverview, scoreGrid, toggleSplit, previewCellEdit, previewRows } from './score-grid.js';
import { bindScoreGestures, gestureFor, scoreUnit, span, destination } from './score-selection.js';
import { copyPhrase, planPaste, applyPaste } from './phrases.js';
import { AudioEngine, frequencyFor } from './audio.js';
import { importABC, exportABC, defaultVoiceName } from './abc.js';
import { MicrophoneTuner, pitchForFrequency } from './tuner.js';
import { MidiInput } from './midi.js';
import { toWritten, toSounding, recommendCapo } from './capo.js';
import { PALETTE_LAYOUTS, paletteNotes, noteForKey, shortcutForNote, octaveShiftForKey } from './palette.js';
import { formatInteger } from './numerals.js';

const $ = selector => document.querySelector(selector);
const STORAGE_KEY = 'niek1nut2.score.v3';
const LEGACY_STORAGE_KEY = 'niek1nut2.score.v1';
const PALETTE_STORAGE_KEY = 'niek1nut2.palette-layout';
const SHORTCUT_LABELS_STORAGE_KEY = 'niek1nut2.palette-shortcut-labels';
let paletteLayout = 'chromatic';
let showShortcutLabels = true;
try {
  const savedLayout = localStorage.getItem(PALETTE_STORAGE_KEY);
  if (PALETTE_LAYOUTS.some(layout => layout.id === savedLayout)) paletteLayout = savedLayout;
  showShortcutLabels = localStorage.getItem(SHORTCUT_LABELS_STORAGE_KEY) !== 'false';
} catch { /* The palette still works when browser storage is unavailable. */ }
const engine = new AudioEngine();
let project = createProject();
let storageAvailable = true;
let loadMessage = '';
try {
  const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('niek1nut2.score.v2') ?? localStorage.getItem(LEGACY_STORAGE_KEY);
  if (saved) project = validateProject(JSON.parse(saved));
} catch {
  storageAvailable = false;
  loadMessage = 'The saved session could not be opened. A demo is ready; use Export → Project JSON to keep your work.';
}
let activeTrackId = project.tracks[0].id;
let pitch = 0;
let octave = 0;
let octaveShift = 0;
let tool = 'draw';
let selectedStep = -1;
let selection = null;
let clipboard = null;
let pasting = false;
let editPreview;
let playing = false;
let audioLoading = false;
let currentStep = 0;
let elapsedSeconds = 0;
let playRequest = 0;
let showUnicode = false;
let toastTimer;
let confirmation;
let pageStart = 0;
let gridChoice = 1;
let grid;
let renderedCells = [];
let highlightedCell;
let barView;
const tuner = new MicrophoneTuner();
function cellAtStep(step) {
  if (step < pageStart * stepsPerBar(project) || step >= Math.min(project.bars, pageStart + grid.pageSize) * stepsPerBar(project)) return null;
  return renderedCells.findLast(cell => Number(cell.dataset.step) <= step + 1e-7);
}
const undoStack = [];
const redoStack = [];
const track = () => project.tracks.find(item => item.id === activeTrackId) || project.tracks[0];
const prefix = value => (value < 0 ? '下' : '上').repeat(Math.abs(value));
const notation = note => note.type === 'stop' || note.pitch === null ? '止' : `${prefix(note.octave)}${GLYPHS[note.pitch]}`;
const writtenNote = (note, instrument = track()) => instrument.percussion ? note : toWritten(note, project.capo);
const soundingNote = note => track().percussion ? note : toSounding(note, project.capo);
const writable = note => { const sounding = soundingNote(note); return sounding.octave >= MIN_OCTAVE && sounding.octave <= MAX_OCTAVE; };
const cyclesLabel = hertz => `${formatInteger(Math.round(cyclesPerCtu(hertz)))} dds`;
const frequencyLabel = (note, tuning = project.tuning) => cyclesLabel(frequencyFor(note.pitch, note.octave, tuning));
const countLabel = (count, noun) => `${formatInteger(count)} ${noun}${count === 1 ? '' : 's'}`;
const scoreSize = (bars, parts) => `${countLabel(bars, 'bar')} · ${countLabel(parts, 'part')}`;
const scoreSummary = score => `${score.title} · ${scoreSize(score.bars, score.tracks.length)}`;

// Older scores stored "Voice N" or "Instrument N". Keep their saved names intact.
function trackLabel(name) {
  return name.replace(/(^Voice |^Instrument | · )([1-9]\d?)(?= · |$)/g,
    (_, label, number) => label === ' · ' ? label + formatInteger(Number(number)) : defaultVoiceName(Number(number)));
}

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
  $('#save-status').textContent = storageAvailable ? '筆終於此機' : 'Use Export → Project JSON to keep your work';
}

function stop(reset = false) {
  playRequest += 1;
  if (playing && !audioLoading) elapsedSeconds = engine.positionSeconds;
  engine.stop();
  playing = false;
  audioLoading = false;
  if (reset) { currentStep = 0; elapsedSeconds = 0; }
  updateTransport();
}

function updateClock() {
  $('#elapsed').textContent = formatTime(elapsedSeconds);
}

function setPlayButton(button, active, loading, label = 'Play') {
  const action = loading ? 'Cancel loading' : active ? 'Pause' : label;
  button.setAttribute('aria-label', action);
  button.setAttribute('aria-busy', String(loading));
  button.title = `${action} · Space`;
  // Keep the pointer-down target attached between clock ticks so mouse clicks finish.
  const icon = button.querySelector('path');
  const shape = active ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'm9 5 11 7-11 7Z';
  if (icon.getAttribute('d') !== shape) icon.setAttribute('d', shape);
}

function updateTransport() {
  setPlayButton($('#play'), playing, audioLoading);
  updateClock();
  const barLength = stepsPerBar(project);
  const bar = Math.floor(currentStep / barLength) + 1;
  const beat = Math.floor(currentStep % barLength / (8 / project.meter.denominator)) + 1;
  $('#position').textContent = audioLoading ? 'Loading sounds…' : `[${formatInteger(bar)}位隊] [${formatInteger(beat)}位囲]`;
  const cell = playing ? cellAtStep(currentStep) : null;
  if (cell !== highlightedCell) { highlightedCell?.classList.remove('playing'); cell?.classList.add('playing'); highlightedCell = cell; if (cell) scrollCellIntoView(cell); }
}

async function togglePlayback() {
  if (playing) { stop(); return; }
  if (elapsedSeconds >= totalSteps(project) * stepSeconds(project.tempo)) { currentStep = 0; elapsedSeconds = 0; }
  tuner.stop();
  const request = ++playRequest;
  playing = true;
  updateTransport();
  try {
    await engine.start(project, {
      fromSeconds: elapsedSeconds,
      onLoading(loading) {
        if (request !== playRequest) return;
        audioLoading = loading;
        updateTransport();
      },
      onTime(seconds) {
        if (request !== playRequest) return;
        elapsedSeconds = seconds;
        currentStep = Math.min(seconds / stepSeconds(project.tempo), totalSteps(project) - 1 / STEP_SUBDIVISIONS);
        const bar = Math.floor(currentStep / stepsPerBar(project));
        if (bar < pageStart || bar >= pageStart + grid.pageSize) revealStep(currentStep);
        updateTransport();
      },
      onEnd() {
        if (request !== playRequest) return;
        playing = false;
        currentStep = grid.cellAt(totalSteps(project));
        elapsedSeconds = totalSteps(project) * stepSeconds(project.tempo);
        updateTransport();
      },
    });
    if (request === playRequest) { audioLoading = false; updateTransport(); }
  } catch (error) {
    if (request !== playRequest) return;
    playing = false;
    audioLoading = false;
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
  catch (error) { toast(error.message); render(); return false; }
  if (JSON.stringify(next) === previous) return true;
  if (stopPlayback) stop();
  const musicalPosition = elapsedSeconds / stepSeconds(project.tempo);
  undoStack.push(previous);
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
  project = next;
  reconcile(musicalPosition);
  persist();
  render({ scrollToStart });
  return true;
}

function reconcile(musicalPosition = currentStep) {
  if (!project.tracks.some(item => item.id === activeTrackId)) {
    activeTrackId = project.tracks[0].id;
    selection = null;
    selectedStep = -1;
  }
  const length = totalSteps(project);
  if (selection?.end > length) selection = null;
  const position = Math.min(musicalPosition, length);
  currentStep = Math.min(position, length - 1 / STEP_SUBDIVISIONS);
  elapsedSeconds = position * stepSeconds(project.tempo);
}

function history(backward) {
  const source = backward ? undoStack : redoStack;
  const destination = backward ? redoStack : undoStack;
  if (!source.length) return;
  stop();
  resetSelection();
  const musicalPosition = elapsedSeconds / stepSeconds(project.tempo);
  destination.push(JSON.stringify(project));
  project = validateProject(JSON.parse(source.pop()));
  reconcile(musicalPosition);
  persist();
  render();
}

function confirmAction(title, text, action, buttonText = 'Continue', warnings = []) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#accept-confirm').textContent = buttonText;
  $('#confirm-notes').hidden = !warnings.length;
  $('#confirm-notes').open = false;
  $('#confirm-notes-summary').textContent = `Conversion notes (${formatInteger(warnings.length)})`;
  $('#confirm-warnings').replaceChildren(...warnings.map(warning => element('li', '', warning)));
  confirmation = action;
  $('#confirm-dialog').showModal();
}

function confirmScoreEdit(title, text, action, buttonText) {
  const dialog = $('#confirm-dialog');
  const bounds = $('#paper-viewport').getBoundingClientRect();
  dialog.classList.add('score-confirm');
  dialog.classList.toggle('below-paper', bounds.top < window.innerHeight - bounds.bottom);
  confirmAction(title, text, action, buttonText);
}

function switchTrack(id) {
  // A different grid can have a different number of bars per page. Follow
  // musical time, without carrying an editing selection onto another part.
  const bounds = $('#paper-viewport').getBoundingClientRect();
  const visible = cell => {
    const rect = cell.getBoundingClientRect();
    return rect.left >= bounds.left && rect.right <= bounds.right;
  };
  const selected = cellAtStep(selectedStep);
  const anchor = playing ? currentStep
    : selected && visible(selected) ? selectedStep
    : Number(renderedCells.find(visible)?.dataset.step ?? pageStart * stepsPerBar(project));
  activeTrackId = id;
  selection = null;
  selectedStep = -1;
  pageStart = Math.floor(anchor / stepsPerBar(project));
  render();
  revealStep(anchor);
}

function renderTracks() {
  const list = $('#track-list');
  list.replaceChildren();
  project.tracks.forEach(item => {
    const label = trackLabel(item.name);
    const row = element('div', `track${item.id === activeTrackId ? ' selected' : ''}`);
    const main = element('button', 'track-main');
    main.setAttribute('aria-label', `Edit ${label}`);
    main.setAttribute('aria-pressed', String(item.id === activeTrackId));
    main.append(element('span', 'track-color'));
    const names = element('span');
    const preset = INSTRUMENTS[instrumentForTrack(item)];
    const voiceName = element('span', 'track-voice glyph', preset.name);
    voiceName.title = preset.englishName;
    names.append(element('span', 'track-name', label), voiceName);
    main.append(names);
    main.addEventListener('click', () => switchTrack(item.id));
    const controls = element('div', 'track-controls');
    for (const [property, symbol, name] of [['muted', '無言', 'Mute'], ['solo', '唯言', 'Solo']]) {
      const button = element('button', item[property] ? 'active' : '', symbol);
      button.title = `${name} ${label}`;
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', String(item[property]));
      button.onclick = () => commit(draft => { const target = draft.tracks.find(t => t.id === item.id); target[property] = !target[property]; });
      controls.append(button);
    }
    if (project.tracks.length > 1) {
      const remove = element('button', 'delete-track', '×');
      remove.title = `Remove ${label}`;
      remove.setAttribute('aria-label', remove.title);
      remove.onclick = () => confirmAction(`Remove ${label}?`, 'Its notes will be removed. You can restore the instrument with Undo.', () => commit(draft => { draft.tracks = draft.tracks.filter(t => t.id !== item.id); }), 'Remove');
      controls.append(remove);
    }
    row.append(main, controls);
    list.append(row);
  });
  $('#add-track').disabled = project.tracks.length >= MAX_TRACKS;
}

function fitPaper() {
  const score = $('#score');
  const { columns, rows, cellHeight, padding } = barLayout(grid.rowsPerBar, project.meter.numerator,
    window.innerWidth, window.innerHeight, score.classList.contains('deep-register'));
  score.style.setProperty('--bar-columns', columns);
  score.style.setProperty('--column-rows', rows);
  score.style.setProperty('--cell-height', `${cellHeight}px`);
  score.parentElement.style.paddingBlock = `${padding}px`;
}

function appendSymbol(cell, event, part = track()) {
  if (event?.type === 'stop') {
    cell.classList.add('stop-cell');
    cell.append(element('span', 'glyph', '止'));
    if (showUnicode) cell.append(element('span', 'unicode-label', '止'));
  } else if (event?.type === 'note') {
    const note = writtenNote(event, part);
    const symbol = element('span', `note-symbol${note.octave ? ' with-prefix' : ''}${Math.abs(note.octave) >= 2 ? ' double-prefix' : ''}`);
    if (note.octave) symbol.append(element('span', 'glyph octave-prefix', prefix(note.octave)));
    symbol.append(element('span', 'glyph', GLYPHS[note.pitch]));
    cell.append(symbol);
    if (showUnicode) cell.append(element('span', 'unicode-label', notation(note)));
    return note;
  }
  return event;
}

function renderScore() {
  const score = $('#score');
  gestures.cancel();
  const part = track();
  score.replaceChildren();
  score.classList.toggle('deep-register', part.events.some(event => event.type === 'note' && Math.abs(writtenNote(event, part).octave) > 2));
  const barLength = stepsPerBar(project);
  const previousSize = grid?.pageSize;
  grid = scoreGrid(project, part, gridChoice);
  fitPaper();
  pageStart = grid.pageFor(pageStart, previousSize, selectedStep);
  if (selectedStep >= 0) selectedStep = grid.cellAt(selectedStep);
  const pageEnd = Math.min(project.bars, pageStart + grid.pageSize);
  const focusStep = selectedStep >= pageStart * barLength && selectedStep < pageEnd * barLength ? selectedStep : pageStart * barLength;
  const events = new Map(part.events.map(event => [event.step, event]));
  // Walk in playback order, including the right and then left halves of a row.
  let latest = part.events.findLast(event => event.step < pageStart * barLength);
  function makeCell(step, bar, half = '') {
    const event = events.get(step);
    if (event) latest = event;
    const note = latest?.type === 'note' ? writtenNote(latest) : null;
    const cell = element('button', `note-cell${step === selectedStep ? ' selected' : ''}`);
    cell.dataset.step = step;
    cell.tabIndex = step === focusStep ? 0 : -1;
    const beat = Number(((step - bar * barLength) / (8 / project.meter.denominator) + 1).toFixed(3));
    const sound = event?.type === 'stop' ? '止, stop sound' : note ? `${event ? '' : 'continue '}${notation(note)}, ${frequencyLabel(latest)}` : 'silent';
    const label = `Bar ${formatInteger(bar + 1)}位隊, beat ${Number.isInteger(beat) ? formatInteger(beat) : beat}${half}: ${sound}`;
    cell.setAttribute('aria-label', label);
    cell.dataset.label = label;
    appendSymbol(cell, event);
    cell.addEventListener('contextmenu', event => { event.preventDefault(); eraseAt(step); });
    cell.addEventListener('focus', () => { selectedStep = step; markSelection(); });
    return cell;
  }
  for (let bar = pageStart; bar < pageEnd; bar += 1) {
    const column = element('div', 'bar');
    const label = element('button', 'bar-label');
    label.dataset.bar = bar;
    label.append(element('span', 'glyph', formatInteger(bar + 1) + '位隊'));
    column.append(label);
    for (let i = 0; i < grid.rowsPerBar; i += 1) {
      const row = grid.rowAt(bar * barLength + i / grid.divisor);
      if (row.split) {
        const pair = element('div', 'split-cell');
        pair.append(makeCell(row.start, bar, ', first half (right)'), makeCell(row.midpoint, bar, ', second half (left)'));
        column.append(pair);
      } else {
        column.append(makeCell(row.start, bar));
      }
    }
    score.append(column);
  }
  renderedCells = [...score.querySelectorAll('.note-cell')];
  highlightedCell = undefined;
  $('#previous-bars').disabled = pageStart === 0;
  $('#next-bars').disabled = pageEnd >= project.bars;
  $('#page-label').textContent = `始${formatInteger(pageStart + 1)}位隊 行${formatInteger(pageEnd)}位隊`;
  $('.page-controls').hidden = project.bars <= grid.pageSize;
  $('#grid-resolution').title = `${formatInteger(grid.divisor * 2)} cells per quarter note; imported rhythms remain visible.`;
  //$('#note-count').textContent = countLabel(part.events.filter(event => event.type === 'note').length, 'note');
  $('#bar-count').textContent = $('#score-bars').textContent = `${formatInteger(project.bars)} 隊`;
  $('#add-bar').disabled = project.bars >= MAX_BARS;
  $('#remove-bar').disabled = project.bars <= 1;
  updateTool();
}

// The preview shares the audio engine but has its own clock and playhead.
function highlightBarRow(view, seconds) {
  const at = view.bar * stepsPerBar(project) + seconds / stepSeconds(project.tempo);
  const index = view.rows.findLastIndex(row => row.step <= at + 1e-9);
  const row = view.body.rows[index];
  if (view.highlight === row) return;
  view.highlight?.classList.remove('playing');
  view.highlight = row;
  row.classList.add('playing');
  const viewport = $('#parts-viewport');
  if (viewport.scrollHeight <= viewport.clientHeight) return;
  if (index === 0) { viewport.scrollTop = 0; return; }
  // Only the header cells are sticky. Keep the current row below them.
  const top = $('#parts-table thead th').getBoundingClientRect().bottom;
  const bottom = viewport.getBoundingClientRect().top + viewport.clientTop + viewport.clientHeight;
  const bounds = row.getBoundingClientRect();
  if (bounds.top < top) viewport.scrollTop -= top - bounds.top;
  else if (bounds.bottom > bottom) viewport.scrollTop += bounds.bottom - bottom;
}

function pauseBar() {
  if (!barView?.playing) return;
  playRequest++;
  if (!barView.loading) barView.seconds = engine.positionSeconds;
  engine.stop();
  barView.playing = false;
  barView.highlight?.classList.remove('playing');
  barView.highlight = null;
  setPlayButton($('#play-bar'), false, false, 'Loop this bar');
}

async function toggleBar() {
  const view = barView;
  if (!view) return;
  if (view.playing) { pauseBar(); return; }
  const request = ++playRequest;
  view.playing = true;
  view.loading = true;
  $('#bar-error').hidden = true;
  setPlayButton($('#play-bar'), true, true);
  try {
    await engine.start(project, {
      loopBar: view.bar,
      fromSeconds: view.seconds,
      onTime(seconds) {
        if (request === playRequest) highlightBarRow(view, seconds);
      },
    });
    if (request !== playRequest) return;
    view.loading = false;
    setPlayButton($('#play-bar'), true, false);
  } catch (error) {
    if (request !== playRequest) return;
    pauseBar();
    $('#bar-error').textContent = `Audio could not start: ${error.message}`;
    $('#bar-error').hidden = false;
  }
}

// This view has its own bar position. Browsing never moves the editor's
// selection, changes the active part or touches the clipboard.
function showParts(bar) {
  const dialog = $('#parts-dialog');
  if (!dialog.open) stop();
  const keepPlaying = barView?.playing;
  pauseBar();
  $('#bar-error').hidden = true;
  const viewport = $('#parts-viewport');
  const table = $('#parts-table');
  const rows = barOverview(project, bar);
  $('#parts-bar').textContent = formatInteger(bar + 1) + '位隊';
  $('#previous-part-bar').disabled = bar === 0;
  $('#next-part-bar').disabled = bar === project.bars - 1;
  $('#previous-part-bar').onclick = () => showParts(bar - 1);
  $('#next-part-bar').onclick = () => showParts(bar + 1);
  dialog.style.setProperty('--parts', project.tracks.length);
  dialog.style.setProperty('--rows', rows.length);

  const head = element('thead');
  const labels = head.insertRow();
  const corner = element('th', 'glyph', '囲');
  corner.scope = 'col';
  labels.append(corner);
  for (const part of project.tracks) {
    const label = element('th', part.id === activeTrackId ? 'current-part' : '');
    label.scope = 'col';
    label.title = trackLabel(part.name);
    label.append(element('span', 'track-name', label.title));
    labels.append(label);
  }

  const body = element('tbody');
  let deep = false;
  for (const { beat, cells } of rows) {
    const row = body.insertRow();
    const whole = Number.isInteger(beat);
    const label = element('th', 'glyph', whole ? formatInteger(beat) : '');
    label.scope = 'row';
    label.setAttribute('aria-label', `Beat ${whole ? label.textContent : Number(beat.toFixed(3))}`);
    row.append(label);
    row.classList.toggle('beat-start', whole);
    cells.forEach(({ event, held }, index) => {
      const cell = row.insertCell();
      if (!event) return;
      const symbol = element('span', held ? 'part-symbol held' : 'part-symbol');
      const note = appendSymbol(symbol, event, project.tracks[index]);
      if (note.type === 'note' && Math.abs(note.octave) > 2) deep = true;
      cell.setAttribute('aria-label', (held ? 'Continue ' : '') + notation(note));
      cell.append(symbol);
    });
  }
  table.classList.toggle('deep-register', deep);
  table.replaceChildren(head, body);
  barView = { bar, rows, body, playing: false, seconds: 0 };
  viewport.scrollTop = 0;
  if (!dialog.open) {
    dialog.showModal();
    viewport.scrollLeft = 0;
    table.querySelector('.current-part')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  if (keepPlaying) toggleBar();
}

function markSelection() {
  for (const cell of renderedCells) {
    const selected = Number(cell.dataset.step) === selectedStep;
    cell.classList.toggle('selected', selected);
    cell.tabIndex = selected ? 0 : -1;
  }
}

// Selection and clipboard are editor state. Only the resulting music is saved.
function unitAt(step, kind = 'cell') {
  return scoreUnit(grid, stepsPerBar(project), step, kind);
}

function unitFor(button) {
  return button.dataset.bar !== undefined
    ? unitAt(Number(button.dataset.bar) * stepsPerBar(project), 'bar')
    : unitAt(Number(button.dataset.step));
}

function resetSelection() {
  gestures.cancel();
  selection = null;
  pasting = false;
  if (tool === 'select') tool = 'draw';
}

function chooseTool(name) {
  resetSelection();
  tool = name;
  updateTool();
}

function clearSelection() {
  selectedStep = -1;
  chooseTool(tool === 'select' ? 'select' : 'draw');
  markSelection();
  if (renderedCells.length) renderedCells[0].tabIndex = 0;
}

function previewLayer(groups) {
  const layer = element('span', 'paste-preview');
  layer.setAttribute('aria-hidden', 'true');
  // A normal cell has room for up to four full-size glyphs across. Read
  // subdivisions right to left, using short columns for denser imports.
  const rows = Math.min(3, Math.ceil(groups.length / 4));
  layer.style.setProperty('--preview-rows', rows);
  for (const group of groups) {
    const row = element('span', group.length === 2 ? 'preview-pair' : 'preview-single');
    for (const { event, target } of group) {
      const cell = element('span', target ? 'preview-cell paste-target' : 'preview-cell');
      appendSymbol(cell, event);
      row.append(cell);
    }
    layer.append(row);
  }
  return layer;
}

function clearEditPreview() {
  editPreview?.remove();
  editPreview = null;
}

function previewTool(button) {
  const step = Number(button.dataset.step);
  const brush = tool === 'draw' ? brushEvent(step) : null;
  const edit = previewCellEdit(track(), grid.rowAt(step), step, tool, brush);
  if (!edit) return;
  const host = edit.wholeRow ? button.closest('.split-cell') ?? button : button;
  editPreview = previewLayer([edit.events.map(event => ({ event, target: true }))]);
  host.append(editPreview);
}

function paintRange(range = selection, plan = null) {
  clearEditPreview();
  const inside = (step, area) => !!area && step >= area.start && step < area.end;
  if (pasting) {
    const hint = plan?.bars > project.bars
      ? `Paste and add ${countLabel(plan.bars - project.bars, 'bar')}`
      : 'Click a bar or cell to paste';
    if ($('#split-hint').textContent !== hint) $('#split-hint').textContent = hint;
  }
  for (const layer of $('#score').querySelectorAll('.paste-preview')) layer.remove();
  const projected = plan && previewRows(project, track(), grid, pageStart, plan);
  for (const cell of renderedCells) {
    const step = Number(cell.dataset.step);
    cell.classList.toggle('in-range', inside(step, range));
    const groups = projected?.get(step);
    if (groups) (cell.closest('.split-cell') ?? cell).append(previewLayer(groups));
  }
  const length = stepsPerBar(project);
  for (const label of $('#score').querySelectorAll('.bar-label')) {
    const start = Number(label.dataset.bar) * length;
    const active = range?.kind === 'bar' && inside(start, range);
    label.setAttribute('aria-pressed', String(active));
    label.classList.toggle('paste-target', !!plan && start < plan.end && start + length > plan.start);
  }
}

function previewPaste(step) {
  const { phrase } = clipboard;
  if (destination(step, phrase).end > MAX_BARS * stepsPerBar(project)) {
    paintRange();
    return;
  }
  paintRange(selection, planPaste(project, track(), step, phrase));
}

function selectRange(range, cursor = range.start) {
  selection = range;
  selectedStep = grid.cellAt(cursor);
  revealStep(cursor);
  markSelection();
  updateTool();
  const focus = range.kind === 'bar'
    ? $('#score').querySelector(`[data-bar="${Math.floor(cursor / stepsPerBar(project))}"]`)
    : cellAtStep(cursor);
  focus?.focus({ preventScroll: true });
}

function copySelection() {
  const { start, end, kind } = selection;
  clipboard = { phrase: copyPhrase(track(), start, end), kind };
  pasting = true;
  updateTool();
  gestures.refreshHover();
}

function pasteAt(step) {
  const { phrase, kind } = clipboard;
  let plan;
  try { plan = planPaste(project, track(), step, phrase); }
  catch (error) { toast(error.message); return; }
  const apply = () => {
    const success = commit(draft => applyPaste(draft, activeTrackId, plan));
    if (!success) return;
    const barLength = stepsPerBar(project);
    const wholeBars = kind === 'bar' && plan.start % barLength === 0 && plan.end % barLength === 0;
    const unit = unitAt(plan.start, wholeBars ? 'bar' : 'cell');
    selectRange({ ...span(unit), start: plan.start, end: plan.end });
  };
  if (plan.overwrite) {
    const first = Math.floor(plan.start / stepsPerBar(project)) + 1;
    const last = Math.ceil(plan.end / stepsPerBar(project));
    const bars = formatInteger(first) + '位隊' + (first === last ? '' : ' – ' + formatInteger(last) + '位隊');
    revealStep(plan.start);
    confirmScoreEdit('Replace this passage?', `${trackLabel(track().name)} · ${bars}. Undo restores the original passage.`, apply, 'Replace');
    paintRange(selection, plan);
  } else apply();
}

function pasteAtCursor() {
  if (selectedStep >= 0 && cellAtStep(selectedStep)) pasteAt(selectedStep);
  else { pasting = true; updateTool(); }
}

function beginGesture(button, event) {
  const source = unitFor(button);
  const cursor = selectedStep >= 0 ? unitAt(selectedStep, source.kind) : null;
  return gestureFor(source, event, { pasting, tool, selection, cursor });
}

function previewGesture({ action, anchor }, button) {
  if (!button) { paintRange(); return; }
  const target = unitFor(button);
  if (action === 'paste') previewPaste(target.start);
  else paintRange(anchor.kind === target.kind ? span(anchor, target) : selection);
}

function finishGesture({ action, anchor }, button) {
  const target = unitFor(button);
  if (action === 'paste') pasteAt(target.start);
  else if (target.kind === anchor.kind) selectRange(span(anchor, target), target.start);
}

const gestures = bindScoreGestures($('#score'), {
  begin: beginGesture,
  preview: previewGesture,
  finish: finishGesture,
  hover(button) {
    if ($('dialog[open]')) return;
    clearEditPreview();
    if (pasting) {
      if (button) previewPaste(unitFor(button).start);
      else paintRange();
    } else if (button?.matches('.note-cell')) previewTool(button);
  },
  write: writeAt,
});

// Keep the buttons in place across pen changes so keyboard focus stays put.
const miniPalette = $('#mini-palette');
const octaveButtons = document.querySelectorAll('[data-octave-shift]');
const miniKeys = [...GLYPHS, '止'].map((glyph, index) => {
  const keyPitch = index === GLYPHS.length ? null : index;
  const button = element('button', 'glyph', glyph);
  button.type = 'button';
  button.onclick = () => selectPitch(keyPitch);
  if (keyPitch === null) {
    button.id = 'mini-stop-note';
    miniPalette.append(button);
  } else {
    miniPalette.insertBefore(button, $('#mini-raise-octave'));
  }
  return { button, keyPitch };
});

function renderMiniPalette() {
  // MIDI and multi-octave palettes can put the pen in a different octave
  // from the keyboard's octave shift.
  const mark = prefix(octave);
  miniPalette.style.setProperty('--prefix-length', Math.max(1, mark.length));
  for (const { button, keyPitch } of miniKeys) {
    const note = { pitch: keyPitch, octave };
    button.disabled = keyPitch !== null && !writable(note);
    button.title = notation(note);
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(keyPitch === pitch));
    button.dataset.prefix = keyPitch === null ? '' : mark;
  }
}

function renderPalette({ revealSelection = false } = {}) {
  renderMiniPalette();
  const palette = $('#palette');
  const layoutChanged = palette.dataset.layout !== paletteLayout || !palette.childElementCount;
  const scrollLeft = palette.scrollLeft;
  const focusedPosition = document.activeElement?.closest('#palette .tone-key')?.dataset.position;
  palette.dataset.layout = paletteLayout;
  palette.classList.toggle('hide-shortcuts', !showShortcutLabels);
  $('#palette-layout').value = paletteLayout;
  $('#show-key-shortcuts').checked = showShortcutLabels;
  palette.replaceChildren();
  const groups = {};
  if (paletteLayout === 'split') {
    for (const side of ['left', 'right']) {
      groups[side] = element('div', `palette-half palette-${side}`);
      groups[side].setAttribute('role', 'group');
      groups[side].setAttribute('aria-label', side === 'left' ? 'Left tones' : 'Right tones');
      palette.append(groups[side]);
    }
  }
  for (const note of paletteNotes(paletteLayout, octaveShift)) {
    const selected = note.pitch === pitch && note.octave === octave;
    const button = element('button', `tone-key${selected ? ' selected' : ''}`);
    const label = notation(note);
    const frequency = frequencyLabel(soundingNote(note));
    const shortcut = shortcutForNote(note, octaveShift);
    button.type = 'button';
    button.dataset.pitch = note.pitch;
    button.dataset.octave = note.octave;
    button.dataset.position = `${note.group}-${note.row}-${note.column}`;
    button.disabled = !writable(note);
    button.setAttribute('aria-label', `${label}, ${frequency}${shortcut ? `, key ${shortcut}` : ''}`);
    button.setAttribute('aria-pressed', String(selected));
    button.title = `${label} · ${frequency}`;
    const symbol = element('span', 'palette-note');
    if (note.octave) {
      const mark = element('span', 'palette-prefix glyph', prefix(note.octave));
      mark.style.setProperty('--octave-scale', Math.min(1, 2 / Math.abs(note.octave)));
      symbol.append(mark);
    }
    symbol.append(element('span', 'palette-glyph glyph', GLYPHS[note.pitch]));
    button.append(symbol, element('span', 'key-shortcut', shortcut), element('span', 'tone-unicode', label));
    if (paletteLayout !== 'chromatic') {
      button.style.gridRow = note.row + 1;
      button.style.gridColumn = note.column + 1;
    }
    button.addEventListener('click', () => selectPitch(note.pitch, note.octave));
    (groups[note.group] || palette).append(button);
  }
  if (focusedPosition) [...palette.querySelectorAll('.tone-key')].find(button => button.dataset.position === focusedPosition)?.focus({ preventScroll: true });
  palette.scrollLeft = scrollLeft;
  if (paletteLayout === 'chromatic' && (layoutChanged || revealSelection)) {
    const target = palette.querySelector('.selected') || palette.querySelector(`[data-pitch="0"][data-octave="${octaveShift}"]`);
    if (target) {
      const bounds = palette.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      if (layoutChanged || rect.left < bounds.left || rect.right > bounds.right) {
        palette.scrollLeft += rect.left - bounds.left - (palette.clientWidth - rect.width) / 2;
      }
    }
  }
  $('#selected-frequency').textContent = pitch === null ? '止' : writable({ pitch, octave }) ? frequencyLabel(soundingNote({ pitch, octave })) : 'Outside the supported register';
  $('#midi-note').textContent = notation({ pitch, octave });
  $('#stop-note').classList.toggle('selected', pitch === null);
  $('#stop-note').setAttribute('aria-pressed', String(pitch === null));
  $('#palette-octave').textContent = `Octave ${octaveShift > 0 ? '+' : ''}${formatInteger(octaveShift)}`;
  for (const button of octaveButtons) {
    const next = octaveShift + Number(button.dataset.octaveShift);
    button.disabled = next < MIN_OCTAVE || next > MAX_OCTAVE;
  }
}

function renderCapo() {
  $('#capo-button').textContent = `capo ${formatInteger(project.capo)}`;
  $('#capo').value = project.capo;
  const hasNotes = project.tracks.some(instrument => !instrument.percussion && instrument.events.some(event => event.type === 'note'));
  $('#auto-capo').disabled = !hasNotes;
  $('#auto-capo').title = hasNotes ? 'Choose the most readable notation' : 'Add pitched notes to find a capo';
}

function positionCapoPopover() {
  const popover = $('#capo-popover');
  if (popover.hidden) return;
  const anchor = $('#capo-button').getBoundingClientRect();
  const gap = 10;
  const width = popover.offsetWidth;
  const height = popover.offsetHeight;
  const left = Math.max(gap, Math.min(anchor.left, document.documentElement.clientWidth - width - gap));
  const above = anchor.bottom + height + gap * 2 > window.innerHeight && anchor.top >= height + gap * 2;
  const top = above ? anchor.top - height - gap : anchor.bottom + gap;
  popover.style.left = `${left}px`;
  popover.style.top = `${Math.max(gap, Math.min(top, window.innerHeight - height - gap))}px`;
  popover.style.setProperty('--capo-arrow-left', `${Math.max(16, Math.min(anchor.left + anchor.width / 2 - left, width - 16))}px`);
  popover.classList.toggle('above', above);
}

function closeCapoPopover(restoreFocus = false) {
  $('#capo-popover').hidden = true;
  $('#capo-button').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#capo-button').focus({ preventScroll: true });
}

// The right edge starts at zero in the RTL viewport. Preserve the fraction
// scrolled to the left as each bar gains or loses continuation columns.
function paperPosition() {
  const viewport = $('#paper-viewport');
  const range = viewport.scrollWidth - viewport.clientWidth;
  return range > 0 ? -viewport.scrollLeft / range : 0;
}

function restorePaperPosition(position) {
  const viewport = $('#paper-viewport');
  viewport.scrollLeft = -position * (viewport.scrollWidth - viewport.clientWidth);
}

function tempoSymbol(tempo) {
  if (tempo >= 4) {
    return element('span', 'glyph', formatInteger(Math.floor(tempo)) + (tempo % 1 ? '加半' : ''));
  }
  const dots = element('span', 'tempo-dots');
  for (let i = 0; i < Math.floor(tempo); i++) dots.append(element('span'));
  const fraction = tempo % 1;
  if (fraction) {
    const sector = element('span', 'sector');
    sector.style.setProperty('--fill', fraction + 'turn');
    if (fraction <= .5) sector.classList.add('right-half');
    dots.append(sector);
  }
  return dots;
}

const tempoLabel = tempo => `${tempo} steps per ctu`;
const tempoTooltip = tempo => `${tempoLabel(tempo)} · ${tempoToBpm(tempo).toFixed(2)} BPM`;

function render({ scrollToStart = false } = {}) {
  const position = scrollToStart ? 0 : paperPosition();
  if (scrollToStart) pageStart = 0;
  $('#project-title').value = project.title;
  $('#score-title').textContent = project.title;
  $('#active-track-name').textContent = trackLabel(track().name);
  $('#tempo-value').replaceChildren(tempoSymbol(project.tempo));
  $('#tempo').setAttribute('aria-label', 'Tempo: ' + tempoLabel(project.tempo));
  $('#tempo').title = tempoTooltip(project.tempo);
  $('#voice').value = instrumentForTrack(track());
  $('#track-volume').value = Math.round(track().volume * 100);
  $('#track-volume-label').textContent = `${formatInteger(Math.round(track().volume * 100))}片`;
  $('#master-volume').value = Math.round(project.masterVolume * 100);
  $('#loop').classList.toggle('active', project.loop);
  $('#loop').setAttribute('aria-pressed', String(project.loop));
  document.querySelectorAll('[data-tuning]').forEach(button => {
    const active = button.dataset.tuning === project.tuning;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    const tuning = TUNINGS[button.dataset.tuning];
    button.title = `${tuning.name}: 一 = ${cyclesPerCtu(tuning.frequency).toFixed(6)} cycles/ctu (${tuning.frequency} Hz)`;
  });
  $('#undo').disabled = undoStack.length === 0;
  $('#redo').disabled = redoStack.length === 0;
  renderTracks();
  renderCapo();
  renderScore();
  renderPalette();
  restorePaperPosition(position);
  updateTransport();
  positionCapoPopover();
}

function revealStep(step) {
  const bar = Math.floor(step / stepsPerBar(project));
  if (bar < pageStart || bar >= pageStart + grid.pageSize) {
    pageStart = grid.pageFor(bar);
    renderScore();
    updateTransport();
  }
  const cell = cellAtStep(step);
  if (!cell) return;
  scrollCellIntoView(cell);
}

function scrollCellIntoView(cell) {
  const viewport = $('#paper-viewport');
  const bounds = viewport.getBoundingClientRect();
  // Both halves share one column. Playback only ever moves the paper sideways.
  const rect = (cell.closest('.split-cell') ?? cell).getBoundingClientRect();
  if (rect.left < bounds.left + 12) viewport.scrollLeft -= bounds.left + 12 - rect.left;
  else if (rect.right > bounds.right - 12) viewport.scrollLeft += rect.right - bounds.right + 12;
}

function audition(note) {
  if (!writable(note)) return;
  engine.setVolume(project.masterVolume);
  engine.preview(soundingNote(note), { tuning: project.tuning, voice: track().voice, volume: track().volume, percussion: track().percussion }).catch(error => toast(`Audio could not start: ${error.message}`));
}

function selectPitch(index, selectedOctave = octave) {
  if (index !== null && !writable({ pitch: index, octave: selectedOctave })) { toast('Choose a closer octave for this capo.'); return; }
  pitch = index;
  octave = selectedOctave;
  chooseTool('draw');
  gestures.refreshHover();
  renderPalette({ revealSelection: true });
  if (pitch !== null) audition({ pitch, octave });
  else stop();
}

const midiButton = $('#midi-input');
const midi = new MidiInput(note => {
  if (document.hidden || $('dialog[open]')) return;
  // MIDI keys identify sounding pitches, like ABC. The pen displays the
  // current capo's spelling and keeps the last press after key release.
  const written = writtenNote(note);
  selectPitch(written.pitch, written.octave);
}, names => {
  const enabled = Boolean(midi.access);
  midiButton.removeAttribute('aria-busy');
  midiButton.setAttribute('aria-pressed', String(enabled));
  midiButton.classList.toggle('waiting', enabled && !names.length);
  $('#midi-note').hidden = !names.length;
  const status = names.length ? `MIDI · ${names.join(', ')}` : 'Waiting for a MIDI keyboard…';
  midiButton.title = enabled ? `${status} · Disconnect` : 'Connect MIDI input';
  if (enabled) toast(status);
});
midiButton.onclick = async () => {
  if (midi.access || midiButton.hasAttribute('aria-busy')) {
    midi.disconnect();
    toast('MIDI input off.');
    return;
  }
  if (!navigator.requestMIDIAccess) {
    toast('MIDI input needs a Web MIDI browser and HTTPS or localhost.');
    return;
  }
  midiButton.setAttribute('aria-busy', 'true');
  midiButton.title = 'Cancel MIDI connection';
  toast('Allow MIDI access in your browser. Click MIDI again to cancel.');
  // Browser audio needs a user gesture. The later MIDI messages are not one.
  engine.unlock().catch(error => toast(`Audio could not start: ${error.message}`));
  try { await midi.connect(); }
  catch (error) {
    midi.disconnect();
    toast(error.name === 'NotAllowedError' || error.name === 'SecurityError'
      ? 'MIDI access blocked. Allow MIDI for this site and try again.'
      : `Could not connect MIDI: ${error.message}`);
  }
};

function shiftPaletteOctave(amount) {
  const next = Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, octaveShift + amount));
  if (next === octaveShift) return;
  octave += next - octaveShift;
  octaveShift = next;
  renderPalette({ revealSelection: true });
  updateTool();
  if (!pasting) gestures.refreshHover();
}

function splitAt(step) {
  const row = grid.rowAt(step);
  const second = row.split && track().events.find(event => event.step === row.midpoint);
  function apply() {
    selectedStep = row.start;
    tool = 'draw';
    commit(draft => toggleSplit(draft.tracks.find(t => t.id === activeTrackId), row, grid.divisor),
      { stopPlayback: Boolean(second) });
    $(`[data-step="${selectedStep}"]`)?.focus({ preventScroll: true });
  }
  if (second) {
    confirmScoreEdit('Join these halves?', 'Joining removes the symbol on the left and keeps the right half. Undo can restore both halves.', apply, 'Join');
    previewTool(cellAtStep(step));
  } else {
    apply();
  }
}

// A brush stroke changes one onset only, including in a split row. Hover
// and click must use the same register limits and capo-relative pitch.
function brushEvent(step) {
  if (pitch === null) return { step, type: 'stop' };
  if (!writable({ pitch, octave })) return null;
  return soundingNote({ step, type: 'note', pitch, octave });
}

function writeAt(step) {
  clearEditPreview();
  if (selection) { resetSelection(); updateTool(); }
  selectedStep = step;
  if (tool === 'split') { splitAt(step); return; }
  if (tool === 'erase') { eraseAt(step); return; }
  const event = brushEvent(step);
  if (!event) { toast('Choose a closer octave for this capo.'); return; }
  commit(draft => {
    const target = draft.tracks.find(t => t.id === activeTrackId);
    target.events = target.events.filter(item => item.step !== step);
    target.events.push(event);
  });
  markSelection();
  $(`[data-step="${selectedStep}"]`)?.focus({ preventScroll: true });
  if (event.type === 'note') audition({ pitch, octave });
}

function eraseAt(step) {
  clearEditPreview();
  if (selection || pasting || tool === 'select') { resetSelection(); updateTool(); }
  selectedStep = step;
  commit(draft => {
    const target = draft.tracks.find(t => t.id === activeTrackId);
    target.events = target.events.filter(event => event.step !== step);
  });
  markSelection();
  $(`[data-step="${selectedStep}"]`)?.focus({ preventScroll: true });
}

function updateTool() {
  miniPalette.inert = tool !== 'draw' || pasting;
  for (const name of ['draw', 'split', 'erase', 'select']) {
    $(`#${name}-tool`).classList.toggle('active', tool === name);
    $(`#${name}-tool`).setAttribute('aria-pressed', String(tool === name));
  }
  $('#score').classList.toggle('splitting', tool === 'split' && !pasting);
  $('#score').classList.toggle('selecting', tool === 'select');
  $('#score').classList.toggle('pasting', pasting);
  $('#selection-actions').hidden = !selection || pasting;
  $('#all-parts').hidden = selection?.kind !== 'bar' || selection.end - selection.start !== stepsPerBar(project);
  $('#finish-paste').hidden = !pasting;
  let hint = '';
  if (selection) {
    hint = selection.kind === 'bar'
      ? countLabel((selection.end - selection.start) / stepsPerBar(project), 'bar')
      : 'Phrase';
  } else if (tool === 'select') hint = 'Drag across cells or Shift-click to extend.';
  if (!pasting) $('#split-hint').textContent = hint;
  paintRange();
  for (const label of $('#score').querySelectorAll('.bar-label')) {
    label.title = pasting ? 'Click to paste' : 'Select this bar · Drag or Shift-click for a range';
  }
  for (const cell of renderedCells) {
    let action = tool === 'erase' ? 'Click to erase this symbol' : `Click to write ${notation({ pitch, octave })}`;
    if (tool === 'split') action = cell.closest('.split-cell') ? 'Join these halves' : 'Split into two equal halves';
    if (tool === 'select') action = 'Drag to select a phrase';
    cell.title = pasting ? 'Click to paste' : `${cell.dataset.label}. ${action}.`;
  }
}

function download(blob, extension, title = project.title) {
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = `${title.replace(/[\\/:*?"<>|]/g, '-').trim() || 'score'}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$('#capo').replaceChildren(...Array.from({ length: 12 }, (_, capo) => {
  const option = element('option', 'glyph', formatInteger(capo));
  option.value = capo;
  return option;
}));
$('#capo-button').onclick = () => {
  if (!$('#capo-popover').hidden) { closeCapoPopover(true); return; }
  $('#capo-popover').hidden = false;
  $('#capo-button').setAttribute('aria-expanded', 'true');
  positionCapoPopover();
  $('#capo').focus({ preventScroll: true });
};
$('#close-capo').onclick = () => closeCapoPopover(true);
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#capo-button, #capo-popover')) closeCapoPopover();
});
document.addEventListener('focusin', event => {
  if (!event.target.closest('#capo-button, #capo-popover')) closeCapoPopover();
});
window.addEventListener('resize', () => {
  const position = paperPosition();
  fitPaper();
  restorePaperPosition(position);
  const focus = highlightedCell ?? document.activeElement?.closest('.note-cell');
  if (focus) scrollCellIntoView(focus);
  positionCapoPopover();
});
document.addEventListener('scroll', positionCapoPopover, { capture: true, passive: true });
$('#capo').onchange = event => commit(draft => { draft.capo = Number(event.target.value); });
$('#auto-capo').onclick = () => {
  const best = recommendCapo(project);
  const unchanged = best === project.capo;
  commit(draft => { draft.capo = best; });
  toast(`Capo ${formatInteger(best)} ${unchanged ? 'is already a best fit.' : 'selected.'}`);
};
$('#play').onclick = togglePlayback;
$('#stop').onclick = () => stop(true);
$('#rewind').onclick = () => { stop(true); revealStep(0); };
$('#loop').onclick = () => commit(draft => { draft.loop = !draft.loop; });

// 四 belongs to both pages, with the same notation on each.
const tempoPages = [TEMPO_OPTIONS.filter(t => t <= 4), TEMPO_OPTIONS.filter(t => t >= 4)];
function showTempoPage(index) {
  for (const [i, button] of [...$('#tempo-pages').children].entries()) {
    button.classList.toggle('active', i === index);
    button.setAttribute('aria-pressed', String(i === index));
  }
  $('#tempo-options').replaceChildren(...tempoPages[index].map(tempo => {
    const button = element('button');
    button.setAttribute('aria-label', tempoLabel(tempo));
    button.setAttribute('aria-pressed', String(tempo === project.tempo));
    button.title = tempoTooltip(tempo);
    button.append(tempoSymbol(tempo));
    button.onclick = () => {
      $('#tempo-dialog').close();
      commit(draft => { draft.tempo = tempo; });
    };
    return button;
  }));
}
tempoPages.forEach((page, index) => {
  const button = element('button');
  button.setAttribute('aria-label', `${page[0]} to ${page.at(-1)}`);
  button.setAttribute('aria-controls', 'tempo-options');
  button.append(tempoSymbol(page[0]), '–', tempoSymbol(page.at(-1)));
  button.onclick = () => showTempoPage(index);
  $('#tempo-pages').append(button);
});
$('#tempo').onclick = () => {
  showTempoPage(project.tempo < 4 ? 0 : 1);
  $('#tempo-dialog').showModal();
};
$('#close-tempo').onclick = () => $('#tempo-dialog').close();

$('#project-title').onchange = event => commit(draft => { draft.title = event.target.value.trim() || '名無'; });
for (const [id, preset] of Object.entries(INSTRUMENTS)) {
  const option = element('option', 'glyph', preset.name);
  option.value = id;
  option.title = preset.englishName;
  $('#voice').append(option);
}
// Customizable pickers return focus from the option to the field, even
// when reselecting the same value. Release it for the note shortcuts.
for (const select of document.querySelectorAll('#grid-resolution, #palette-layout, #voice')) {
  select.addEventListener('focus', event => {
    if (event.relatedTarget instanceof HTMLOptionElement) select.blur();
  });
}
$('#grid-resolution').onchange = event => { gridChoice = Number(event.target.value); event.target.blur(); selectedStep = -1; selection = null; render(); };
$('#previous-bars').onclick = () => { pageStart = Math.max(0, pageStart - grid.pageSize); render(); restorePaperPosition(0); };
$('#next-bars').onclick = () => { pageStart += grid.pageSize; render(); restorePaperPosition(0); };
$('#voice').onchange = event => {
  const settings = instrumentSettings(event.target.value);
  event.target.blur();
  commit(draft => Object.assign(draft.tracks.find(t => t.id === activeTrackId), settings));
};
$('#track-volume').oninput = event => { $('#track-volume-label').textContent = `${formatInteger(event.target.valueAsNumber)}片`; };
$('#track-volume').onchange = event => commit(draft => { draft.tracks.find(t => t.id === activeTrackId).volume = Number(event.target.value) / 100; });
$('#master-volume').oninput = event => {
  engine.setVolume(Number(event.target.value) / 100);
};
$('#master-volume').onchange = event => commit(draft => { draft.masterVolume = Number(event.target.value) / 100; }, { stopPlayback: false });
$('#master-tuning-button').onclick = () => $('#master-tuning-dialog').showModal();
$('#close-master-tuning').onclick = () => $('#master-tuning-dialog').close();
document.querySelectorAll('[data-tuning]').forEach(button => { button.onclick = () => commit(draft => { draft.tuning = button.dataset.tuning; }); });
for (const button of octaveButtons) {
  button.onclick = () => shiftPaletteOctave(Number(button.dataset.octaveShift));
}
$('#palette-layout').onchange = event => {
  paletteLayout = event.target.value;
  event.target.blur();
  try { localStorage.setItem(PALETTE_STORAGE_KEY, paletteLayout); } catch { /* Keep the view for this session. */ }
  renderPalette();
};
$('#show-key-shortcuts').onchange = event => {
  showShortcutLabels = event.target.checked;
  $('#palette').classList.toggle('hide-shortcuts', !showShortcutLabels);
  try { localStorage.setItem(SHORTCUT_LABELS_STORAGE_KEY, String(showShortcutLabels)); } catch { /* Keep the choice for this session. */ }
};
$('#stop-note').onclick = () => selectPitch(null);
$('#draw-tool').onclick = () => chooseTool('draw');
$('#split-tool').onclick = () => chooseTool(tool === 'split' ? 'draw' : 'split');
$('#erase-tool').onclick = () => chooseTool('erase');
$('#select-tool').onclick = () => chooseTool(tool === 'select' ? 'draw' : 'select');
$('#copy').onclick = copySelection;
$('#all-parts').onclick = () => showParts(selection.start / stepsPerBar(project));
$('#close-parts').onclick = () => $('#parts-dialog').close();
$('#play-bar').onclick = toggleBar;
$('#parts-dialog').onclose = () => {
  pauseBar();
  barView = null;
  $('#parts-table').replaceChildren();
};
$('#clear-selection').onclick = clearSelection;
$('#finish-paste').onclick = () => { pasting = false; updateTool(); };
$('#undo').onclick = () => history(true);
$('#redo').onclick = () => history(false);
$('#add-track').onclick = () => {
  if (project.tracks.length >= MAX_TRACKS) return;
  const id = `track-${Date.now()}`;
  commit(draft => {
    const name = defaultVoiceName(draft.tracks.length + 1);
    draft.tracks.push({ id, name, voice: 'plucked', volume: 0.6, muted: false, solo: false, events: [] });
  });
  switchTrack(id);
};
$('#add-bar').onclick = () => commit(draft => { if (draft.bars < MAX_BARS) draft.bars += 1; });
$('#remove-bar').onclick = () => {
  if (project.bars <= 1) return;
  const remove = () => commit(draft => {
    draft.bars -= 1;
    const end = totalSteps(draft);
    for (const item of draft.tracks) {
      item.events = item.events.filter(event => event.step < end);
      if (item.splits) item.splits = item.splits.filter(split => split.step < end);
    }
  });
  const hasNotes = project.tracks.some(item => item.events.some(event => event.step >= (project.bars - 1) * stepsPerBar(project)) || resolveTrackNotes(item, totalSteps(project)).some(note => note.step + note.duration > (project.bars - 1) * stepsPerBar(project)));
  if (hasNotes) confirmAction('Remove the last bar?', 'Notes in the last bar will be removed or shortened. You can restore them with Undo.', remove, 'Remove bar');
  else remove();
};
$('#new-button').onclick = () => confirmAction('為生新歌?', 'The current session will be replaced with an empty score. Save it first if you want a file; Undo can restore it during this session.', () => {
  resetSelection();
  clipboard = null;
  commit(draft => Object.assign(draft, emptyProject()), { scrollToStart: true });
  currentStep = 0;
  elapsedSeconds = 0;
  selectedStep = -1;
  render({ scrollToStart: true });
}, 'New score');
function openProject(imported, dialog, message) {
  resetSelection();
  clipboard = null;
  // A finer view left over from the previous score can hide the new dividers.
  if (imported.tracks.some(part => part.splits?.length)) {
    gridChoice = 1;
    $('#grid-resolution').value = String(gridChoice);
  }
  commit(draft => Object.assign(draft, imported), { scrollToStart: true });
  currentStep = 0;
  elapsedSeconds = 0;
  selectedStep = -1;
  render({ scrollToStart: true });
  dialog.close();
  toast(message);
}

function abcFeedback(message, warnings = []) {
  $('#abc-feedback').textContent = message;
  $('#abc-warnings').replaceChildren(...warnings.map(warning => element('li', '', warning)));
}
function exportFeedback(message) { $('#export-feedback').textContent = message; }
const loadTabs = ['json', 'abc'];
function selectLoadTab(name, focus = false) {
  for (const item of loadTabs) {
    const selected = item === name;
    const tab = $(`#load-${item}-tab`);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`#load-${item}-panel`).hidden = !selected;
    if (selected && focus) tab.focus();
  }
}
for (const [index, name] of loadTabs.entries()) {
  const tab = $(`#load-${name}-tab`);
  tab.onclick = () => selectLoadTab(name);
  tab.onkeydown = event => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % loadTabs.length;
    else if (event.key === 'ArrowLeft') next = (index + loadTabs.length - 1) % loadTabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = loadTabs.length - 1;
    else return;
    event.preventDefault();
    selectLoadTab(loadTabs[next], true);
  };
}
let jsonLoadRequest = 0;
let abcFileRequest = 0;
$('#load-button').onclick = () => {
  $('#json-feedback').textContent = '';
  abcFeedback('');
  selectLoadTab('json');
  $('#load-dialog').showModal();
};
$('#close-load').onclick = () => $('#load-dialog').close();
$('#load-dialog').addEventListener('close', () => { jsonLoadRequest += 1; abcFileRequest += 1; });
$('#import-button').onclick = () => { $('#import-file').value = ''; $('#import-file').click(); };
$('#import-file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const request = ++jsonLoadRequest;
  $('#json-feedback').textContent = 'Reading project…';
  try {
    if (file.size > 1024 * 1024) throw new Error('Project files must be smaller than 1 MB.');
    const imported = validateProject(JSON.parse(await file.text()));
    if (request !== jsonLoadRequest || !$('#load-dialog').open) return;
    $('#json-feedback').textContent = scoreSummary(imported);
    confirmAction('Open this project?', `“${imported.title}” will replace the current session. You can restore this session with Undo.`, () => {
      if (request === jsonLoadRequest && $('#load-dialog').open) openProject(imported, $('#load-dialog'), 'Project opened.');
    }, 'Open project');
  } catch (error) {
    if (request === jsonLoadRequest && $('#load-dialog').open) $('#json-feedback').textContent = `Could not open project: ${error.message}`;
  }
};
$('#exports-button').onclick = () => {
  if (!$('#export-button').disabled) exportFeedback('');
  $('#export-dialog').showModal();
};
$('#close-export').onclick = () => $('#export-dialog').close();
$('#save-button').onclick = () => {
  try {
    download(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }), 'json');
    exportFeedback('Project saved as an editable JSON file.');
  } catch (error) { exportFeedback(`Could not save project: ${error.message}`); }
};
$('#export-button').onclick = async () => {
  const button = $('#export-button');
  const originalLabel = button.innerHTML;
  button.disabled = true;
  button.textContent = 'Rendering…';
  exportFeedback('Rendering audio…');
  const exportingProject = structuredClone(project);
  try {
    const wav = await engine.exportWav(exportingProject);
    download(wav, 'wav', exportingProject.title);
    exportFeedback('WAV exported: one full pass with your selected tuning.');
  } catch (error) { exportFeedback(`Could not export audio: ${error.message}`); }
  finally { button.disabled = false; button.innerHTML = originalLabel; }
};

$('#abc-open-file').onclick = () => { $('#abc-file').value = ''; $('#abc-file').click(); };
$('#abc-source').addEventListener('input', () => { abcFileRequest += 1; abcFeedback(''); });
$('#abc-file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const request = ++abcFileRequest;
  try {
    if (file.size > 1024 * 1024) throw new Error('Choose an ABC file smaller than 1 MB.');
    const source = await file.text();
    if (request !== abcFileRequest || !$('#load-dialog').open) return;
    $('#abc-source').value = source;
    abcFeedback(`${file.name} is ready to import.`);
  } catch (error) { if (request === abcFileRequest && $('#load-dialog').open) abcFeedback(error.message); }
};
$('#abc-import').onclick = () => {
  try {
    const { project: imported, warnings } = importABC($('#abc-source').value, { tuning: project.tuning });
    abcFeedback(`${scoreSummary(imported)} · capo ${formatInteger(imported.capo)}`, warnings);
    confirmAction('Import this ABC score?', `“${imported.title}” will replace the current session. Undo can restore it.`, () => {
      if ($('#load-dialog').open) openProject(imported, $('#load-dialog'), 'ABC score imported.');
    }, 'Import score', warnings);
  } catch (error) { abcFeedback(`Could not import: ${error.message}`); }
};
$('#abc-export').onclick = () => {
  try {
    download(new Blob([exportABC(project)], { type: 'text/vnd.abc;charset=utf-8' }), 'abc');
    exportFeedback('ABC exported. Exact tuning and ctu tempo are retained for this app; other players use standard pitches and may round the tempo.');
  } catch (error) { exportFeedback(`Could not export ABC: ${error.message}`); }
};

let presetRequest = 0;
for (const summary of document.querySelectorAll('.sample-choice [data-bars]')) {
  summary.textContent = scoreSize(Number(summary.dataset.bars), Number(summary.dataset.parts));
}
const presetSamples = {
  abc: { url: './examples/jamata.abc' },
  json: { url: './examples/pai2hia1ket0aim2mua2.json' },
  crown: { url: './examples/crown-light.json', warnings: [
    'Flute and koto chords are split into two parts each. Their sounds use the existing piccolo and plucked voices, with fixed levels.',
    'Drum rolls use repeated hits from the supplied recording; additional drum players approximate the crescendo.',
  ] },
  cerke: { url: './examples/cerke-song.json', warnings: [
    'Playback uses 一ctu撃3.25 and omits 16 empty bars at the end.',
    '琴 uses 金糸琴 and 衣糸之琴 uses 機値琴.',
  ] },
  cerkeCrown: { url: './examples/cerke-song-crown.json', warnings: [
    'Playback uses 一ctu撃3.25. 金糸琴 plays the melody and three 琴 parts share the final chord.',
  ] },
};
function presetFeedback(message, warnings = []) {
  $('#preset-feedback').textContent = message;
  $('#preset-warnings').replaceChildren(...warnings.map(warning => element('li', '', warning)));
}
function setPresetsBusy(busy) {
  document.querySelectorAll('#presets-dialog .sample-choice').forEach(button => { button.disabled = busy; });
}
$('#presets-button').onclick = () => { presetFeedback(''); $('#presets-dialog').showModal(); };
$('#close-presets').onclick = () => $('#presets-dialog').close();
$('#presets-dialog').addEventListener('close', () => { presetRequest += 1; setPresetsBusy(false); });
async function openPreset(kind) {
  const sample = presetSamples[kind];
  const request = ++presetRequest;
  setPresetsBusy(true);
  presetFeedback('Loading sample…');
  try {
    const response = await fetch(sample.url);
    if (!response.ok) throw new Error('The sample could not be loaded.');
    const result = kind === 'abc'
      ? importABC(await response.text(), { tuning: project.tuning })
      : { project: validateProject(await response.json()), warnings: sample.warnings ?? [] };
    if (request !== presetRequest || !$('#presets-dialog').open) return;
    const { project: imported, warnings } = result;
    imported.capo = recommendCapo(imported);
    presetFeedback(scoreSummary(imported), warnings);
    confirmAction(`Open ${imported.title}?`, 'This sample will replace the current session. Undo can restore it.', () => {
      if (request === presetRequest && $('#presets-dialog').open) openProject(imported, $('#presets-dialog'), 'Sample opened.');
    }, 'Open sample', warnings);
  } catch (error) {
    if (request === presetRequest && $('#presets-dialog').open) presetFeedback(error.message);
  } finally {
    if (request === presetRequest) setPresetsBusy(false);
  }
}
$('#abc-example').onclick = () => openPreset('abc');
$('#reference-example').onclick = () => openPreset('json');
$('#crown-example').onclick = () => openPreset('crown');
$('#cerke-example').onclick = () => openPreset('cerke');
$('#cerke-crown-example').onclick = () => openPreset('cerkeCrown');

function clearTunerReading() {
  $('#tuner-prefix').textContent = '';
  $('#tuner-note').textContent = '·';
  $('#tuner-unicode').textContent = '';
  $('#tuner-detail').textContent = 'Play or sing one steady note.';
  $('#tuner-needle').style.opacity = '0';
  $('.tuner-meter').setAttribute('aria-valuenow', '0');
}
$('#tuner-button').onclick = () => {
  stop();
  clearTunerReading();
  $('#tuner-tuning').textContent = TUNINGS[project.tuning].name;
  $('#tuner-capo').textContent = `Capo ${formatInteger(project.capo)} · matches the score`;
  $('#tuner-dialog').showModal();
};
$('#close-tuner').onclick = () => $('#tuner-dialog').close();
$('#tuner-dialog').addEventListener('close', () => tuner.stop());
$('#tuner-dialog').addEventListener('cancel', () => tuner.stop());
$('#tuner-stop').onclick = () => tuner.stop();
$('#tuner-start').onclick = () => {
  stop();
  tuner.start({
    onPitch(detected) {
      const absoluteTone = detected && pitchForFrequency(detected.frequency, project.tuning);
      const tone = absoluteTone && toWritten(absoluteTone, project.capo);
      if (!tone) { clearTunerReading(); return; }
      const text = notation(tone);
      $('#tuner-prefix').textContent = prefix(tone.octave);
      $('#tuner-note').textContent = GLYPHS[tone.pitch];
      $('#tuner-unicode').textContent = text;
      const offset = Math.abs(tone.cents) < 5 ? 'In tune' : `${formatInteger(Math.round(Math.abs(tone.cents)))} cents ${tone.cents > 0 ? 'high' : 'low'}`;
      $('#tuner-detail').textContent = `${offset} · ${cyclesLabel(tone.frequency)} (${tone.frequency.toFixed(2)} Hz)`;
      $('#tuner-needle').style.left = `${50 + Math.max(-50, Math.min(50, tone.cents))}%`;
      $('#tuner-needle').style.opacity = '1';
      $('.tuner-meter').setAttribute('aria-valuenow', String(Math.round(tone.cents)));
      $('.tuner-meter').setAttribute('aria-valuetext', `${text}, ${tone.cents.toFixed(0)} cents`);
    },
    onStatus(status) {
      const active = status === 'requesting' || status === 'listening';
      $('#tuner-start').disabled = active;
      $('#tuner-stop').disabled = !active;
      $('#tuner-status').textContent = status === 'requesting' ? 'Waiting for microphone access…' : status === 'listening' ? 'Listening. Play one note at a time.' : 'Microphone off.';
      if (!active) clearTunerReading();
    },
    onError(error) { $('#tuner-status').textContent = error.message; },
  });
};
$('#show-unicode').onclick = () => {
  showUnicode = !showUnicode;
  document.body.classList.toggle('show-unicode', showUnicode);
  $('#show-unicode').setAttribute('aria-pressed', String(showUnicode));
  $('#show-unicode').textContent = showUnicode ? '無使中国字' : '目中国字';
  renderScore();
  updateTransport();
};
$('#shortcuts-button').onclick = () => {
  // 左豊右貧 follows the physical keyboard columns in every palette mode.
  const notes = paletteNotes('split', octaveShift).sort((a, b) => a.row - b.row);
  $('#shortcut-pitches').replaceChildren(...notes.map(note => {
    const key = element('kbd', '', shortcutForNote(note, octaveShift));
    const mark = element('span', 'glyph', prefix(note.octave));
    mark.style.setProperty('--prefix-length', Math.max(1, Math.abs(note.octave)));
    key.append(mark, element('span', 'glyph', GLYPHS[note.pitch]));
    if (!writable(note)) key.classList.add('out-of-range');
    return key;
  }));
  $('#shortcuts-dialog').showModal();
};
$('#close-shortcuts').onclick = () => $('#shortcuts-dialog').close();
$('#guide-button').onclick = () => $('#guide').showModal();
$('#close-guide').onclick = () => $('#guide').close();
$('#cancel-confirm').onclick = () => { confirmation = undefined; $('#confirm-dialog').close(); };
$('#accept-confirm').onclick = () => { const action = confirmation; confirmation = undefined; $('#confirm-dialog').close(); action?.(); };
$('#confirm-dialog').addEventListener('cancel', () => { confirmation = undefined; });
$('#confirm-dialog').addEventListener('close', event => {
  event.target.classList.remove('score-confirm', 'below-paper');
  paintRange();
});
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => {
  const rect = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
}));

function editingText(event) {
  return event.target.closest?.('input, select, textarea, [contenteditable="true"]') || $('dialog[open]');
}

// Some browsers deliver Edit menu and keyboard commands directly as clipboard
// events. Use the studio snapshot, leaving text and system paste data alone.
document.addEventListener('copy', event => {
  if (!selection || editingText(event) || !window.getSelection().isCollapsed) return;
  event.preventDefault();
  copySelection();
});
document.addEventListener('paste', event => {
  if (!clipboard || editingText(event)) return;
  event.preventDefault();
  pasteAtCursor();
});

document.addEventListener('keydown', event => {
  // Let the open picker handle Escape before dismissing its parent popover.
  if (event.isComposing || event.target.closest('option')) return;
  if ($('#parts-dialog').open && event.code === 'Space' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    if (!event.repeat) toggleBar();
    return;
  }
  if (!$('#capo-popover').hidden && event.key === 'Escape') { event.preventDefault(); closeCapoPopover(true); return; }
  if (editingText(event)) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); history(!event.shiftKey); return; }
  if (event.target.closest('#capo-button, #capo-popover')) return;
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
    const key = event.key.toLowerCase();
    if (selection && key === 'c' && window.getSelection().isCollapsed) {
      event.preventDefault();
      copySelection();
    } else if (key === 'v' && clipboard) {
      event.preventDefault();
      pasteAtCursor();
    }
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'Escape') { event.preventDefault(); clearSelection(); return; }
  if (event.code === 'Space') { event.preventDefault(); if (!event.repeat) togglePlayback(); return; }
  if (event.key === 'Backspace' || event.key === 'Delete') {
    if (!selection && !pasting && selectedStep >= 0) { event.preventDefault(); eraseAt(selectedStep); }
    return;
  }
  const octaveChange = octaveShiftForKey(event);
  if (octaveChange) { event.preventDefault(); if (!event.repeat) shiftPaletteOctave(octaveChange); return; }
  const keyboardNote = noteForKey(event, octaveShift);
  if (keyboardNote) { event.preventDefault(); if (!event.repeat) selectPitch(keyboardNote.pitch, keyboardNote.octave); return; }
  const cursor = selectedStep < 0 ? pageStart * stepsPerBar(project) : selectedStep;
  const next = grid.move(cursor, event.key);
  if (next !== undefined) {
    event.preventDefault();
    if (event.shiftKey && !pasting) {
      const kind = selection?.kind ?? 'cell';
      selectRange(span(selection?.anchor ?? unitAt(cursor, kind), unitAt(next, kind)), next);
      return;
    }
    selection = null;
    selectedStep = next;
    markSelection();
    revealStep(selectedStep);
    updateTool();
    if (pasting) previewPaste(next);
    $(`[data-step="${selectedStep}"]`)?.focus({ preventScroll: true });
  }
});

document.addEventListener('visibilitychange', () => { if (document.hidden) { if (playing) stop(); pauseBar(); tuner.stop(); } });
window.addEventListener('pagehide', () => { pauseBar(); engine.stop(); tuner.stop(); midi.disconnect(); });
document.fonts.load('24px Linzklar', `${GLYPHS.join('')}下上止`).then(faces => {
  $('#font-status').textContent = faces.length ? 'Linzklar Rounded · loaded' : 'Notation font unavailable';
  if (!faces.length) toast('The notation font could not load. Unicode characters are shown.');
}).catch(() => {
  $('#font-status').textContent = 'Unicode fallback font';
  toast('The notation font could not load. Unicode characters are shown.');
});
render({ scrollToStart: true });
if (!loadMessage) persist();
else toast(loadMessage);
