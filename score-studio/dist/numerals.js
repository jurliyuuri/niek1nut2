const digits = '無一二三四五六七八九';

// Pairs next to 百 can drop 十 in 21–99, except for exact tens.
function pair(value, compact = false) {
  if (value < 10) return digits[value];
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  const prefix = tens === 1 ? '十' : digits[tens] + (compact && ones ? '' : '十');
  return prefix + (ones ? digits[ones] : '');
}

function group(value) {
  if (value < 100) return pair(value);
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  // A single 百 keeps the full tens in its remainder, as in 百二十五.
  const prefix = hundreds === 1 ? '' : pair(hundreds, true);
  return prefix + '百' + (remainder ? pair(remainder, hundreds > 1) : '');
}

/** Write an integer in Linzklar, grouping by 万 and then by 百. */
export function formatInteger(value) {
  if (!Number.isInteger(value) || Math.abs(value) >= 100_000_000) {
    throw new RangeError('Expected an integer with at most eight digits.');
  }
  if (value < 0) return '下' + formatInteger(-value);
  if (value < 10_000) return group(value);
  const myriad = Math.floor(value / 10_000);
  const remainder = value % 10_000;
  return (myriad === 1 ? '' : group(myriad)) + '万' + (remainder ? group(remainder) : '');
}

export function formatCtu(ctu) {
  // Converting seconds back to ctu can place a half-step just below the tie.
  const scaled = ctu * 100;
  const total = Math.round(scaled + 2 * Number.EPSILON * scaled);
  const whole = formatInteger(Math.floor(total / 100));
  const fraction = total % 100;
  return `${whole} ctu` + (fraction ? ` ${pair(fraction, true)}片` : '');
}
