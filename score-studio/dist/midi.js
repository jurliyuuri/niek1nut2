import { pitchFromMidi } from './project.js';

// A Launchpad Mini MK3 can mirror each press to both "DAW Out" and
// "MIDI Out". Prefer the matching MIDI port, leaving other devices alone.
function noteInputs(access) {
  const ports = [...access.inputs.values()].filter(port => port.state === 'connected');
  const names = new Set(ports.map(port => port.name?.toLowerCase()));
  return new Set(ports.filter(port => {
    const name = port.name?.toLowerCase() ?? '';
    return !/\bdaw\b/.test(name) || !names.has(name.replace(/\bdaw\b/, 'midi'));
  }));
}

/** Listen only while enabled. The last nonzero note-on remains on the pen. */
export class MidiInput {
  constructor(onNote, onPorts) {
    this.onNote = onNote;
    this.onPorts = onPorts;
    this.inputs = new Set();
    this.access = null;
    this.request = 0;
    this.receive = ({ data }) => {
      if (data.length !== 3 || (data[0] & 0xf0) !== 0x90 || !data[2] || data[1] > 127) return;
      this.onNote(pitchFromMidi(data[1]));
    };
  }

  async connect(midi = navigator) {
    if (this.access) return;
    const request = ++this.request;
    let access;
    try { access = await midi.requestMIDIAccess({ sysex: false }); }
    catch (error) { if (request !== this.request) return; throw error; }
    if (request !== this.request) return;
    this.access = access;
    access.onstatechange = () => this.refresh();
    this.refresh(true);
  }

  refresh(force = false) {
    const next = this.access ? noteInputs(this.access) : new Set();
    const previous = this.inputs;
    this.inputs = next;
    let changed = false;
    for (const port of previous) {
      if (next.has(port)) continue;
      changed = true;
      port.onmidimessage = null;
      port.close().catch(() => {}); // A physically disconnected port may already be gone.
    }
    for (const port of next) {
      if (previous.has(port)) continue;
      changed = true;
      port.onmidimessage = this.receive;
    }
    if (changed || force) this.onPorts([...next].map(port => port.name || 'MIDI'));
  }

  disconnect() {
    this.request++;
    if (this.access) this.access.onstatechange = null;
    this.access = null;
    this.refresh(true);
  }
}
