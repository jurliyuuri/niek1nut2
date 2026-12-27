import test from 'node:test';
import assert from 'node:assert/strict';
import { MidiInput } from '../dist/midi.js';
import { MIDI_REFERENCE, pitchFromMidi } from '../dist/project.js';
import { toWritten, toSounding } from '../dist/capo.js';

function input(name) {
  return {
    name, state: 'connected', closed: 0,
    async close() { this.closed++; },
    send(...bytes) { this.onmidimessage?.({ data: Uint8Array.from(bytes) }); },
  };
}

function setup(...ports) {
  const notes = [], changes = [];
  const client = new MidiInput(note => notes.push(note), names => changes.push(names));
  const access = { inputs: new Map(ports.map(port => [port.name, port])) };
  const browser = {
    async requestMIDIAccess(options) {
      assert.deepEqual(options, { sysex: false });
      return access;
    },
  };
  return { client, access, browser, notes, changes };
}

test('the two Launchpad Mini MK3 ports deliver one selection per press of C4, E4 and G4', async () => {
  const daw = input('Launchpad Mini MK3 LPMiniMK3 DAW Out');
  const midi = input('Launchpad Mini MK3 LPMiniMK3 MIDI Out');
  const { client, browser, notes, changes } = setup(daw, midi);
  await client.connect(browser);
  assert.deepEqual(changes, [[midi.name]]);
  for (const key of [60, 64, 67]) {
    daw.send(0x90, key, 127);
    midi.send(0x90, key, 127);
  }
  assert.deepEqual(notes, [
    { pitch: 10, octave: -1 }, { pitch: 2, octave: 0 }, { pitch: 5, octave: 0 },
  ]);
  client.disconnect();
  midi.send(0x90, 62, 80);
  assert.equal(notes.length, 3);
  assert.equal(midi.closed, 1);
  assert.equal(daw.closed, 0);
});

test('note-on works on every channel, keeps repeated attacks and ignores releases and controllers', async () => {
  const port = input('Keyboard');
  const { client, browser, notes } = setup(port);
  await client.connect(browser);
  for (let channel = 0; channel < 16; channel++) {
    port.send(0x90 + channel, 62, 1);
    port.send(0x80 + channel, 60, 48);
    port.send(0x90 + channel, 65, 0);
    port.send(0xb0 + channel, 64, 127);
  }
  port.send(0x90, 62);
  port.send(0xf8);
  port.send(0x90, 255, 127);
  assert.deepEqual(notes, Array(16).fill({ pitch: 0, octave: 0 }));
});

test('the pen uses the ABC pitch reference and capo changes only the spelling', () => {
  assert.equal(MIDI_REFERENCE, 62);
  for (let key = 0; key < 128; key++) {
    const note = pitchFromMidi(key);
    assert.ok(note.pitch >= 0 && note.pitch < 12);
    assert.equal(MIDI_REFERENCE + note.octave * 12 + note.pitch, key);
    for (let capo = 0; capo < 12; capo++) {
      assert.deepEqual(toSounding(toWritten(note, capo), capo), note);
    }
  }
});

test('controllers can be plugged in and replaced while MIDI is enabled', async () => {
  const { client, browser, access, notes, changes } = setup();
  await client.connect(browser);
  assert.deepEqual(changes, [[]]);
  const original = input('Keyboard');
  access.inputs.set('a', original);
  access.onstatechange();
  access.onstatechange();
  original.send(0x91, 74, 88);
  original.state = 'disconnected';
  access.onstatechange();
  original.send(0x91, 72, 88);
  const replacement = input('Keyboard');
  access.inputs.set('a', replacement);
  access.onstatechange();
  replacement.send(0x92, 50, 90);
  assert.deepEqual(changes, [[], ['Keyboard'], [], ['Keyboard']]);
  assert.deepEqual(notes, [{ pitch: 0, octave: 1 }, { pitch: 0, octave: -1 }]);
  client.disconnect();
  assert.equal(access.onstatechange, null);
});

test('canceling a pending permission request cannot reconnect or block a later attempt', async () => {
  const port = input('Keyboard');
  const { client, browser, access, notes } = setup(port);
  let allow;
  const pending = client.connect({ requestMIDIAccess: () => new Promise(resolve => { allow = resolve; }) });
  client.disconnect();
  allow(access);
  await pending;
  port.send(0x90, 62, 127);
  assert.equal(notes.length, 0);
  await assert.rejects(client.connect({ requestMIDIAccess: async () => { throw new Error('blocked'); } }), /blocked/);
  await client.connect(browser);
  port.send(0x90, 62, 127);
  assert.deepEqual(notes, [{ pitch: 0, octave: 0 }]);
});
