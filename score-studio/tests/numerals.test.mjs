import test from 'node:test';
import assert from 'node:assert/strict';
import { formatInteger } from '../dist/numerals.js';

function checkSpellings(examples) {
  for (const [value, expected] of examples) {
    assert.equal(formatInteger(value), expected, `Linzklar spelling of ${value}`);
  }
}

test('zero is 無 and negative numbers take a single 下 prefix', () => {
  checkSpellings([
    [0, '無'], [-0, '無'], [1, '一'], [-4, '下四'], [10, '十'], [12, '十二'],
    [20, '二十'], [57, '五十七'], [-6848, '下六八百四八'],
  ]);
});

test('hundreds shorten paired digits but retain 十 in teens and exact tens', () => {
  checkSpellings([
    [100, '百'], [101, '百一'], [125, '百二十五'], [200, '二百'], [205, '二百五'],
    [210, '二百十'], [220, '二百二十'], [243, '二百四三'], [525, '五百二五'],
    [1000, '十百'], [1212, '十二百十二'], [2020, '二十百二十'], [2345, '二三百四五'],
  ]);
});

test('万 stands alone for ten thousand and keeps full tens on either side', () => {
  checkSpellings([
    [10_000, '万'], [230_045, '二十三万四十五'], [876_543, '八十七万六五百四三'],
  ]);
});
