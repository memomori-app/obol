import { expect, test } from 'vitest'
import { sprintf } from './format.ts'

// %.Nf of a double, rounding its exact binary value half to even, as Go does.
function exactFixed(value: number, decimals: number): string {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, Math.abs(value))
  const bits = view.getBigUint64(0)
  const biased = Number((bits >> 52n) & 0x7ffn)
  const fraction = bits & ((1n << 52n) - 1n)
  const mantissa = biased === 0 ? fraction : fraction | (1n << 52n)
  const exponent = biased === 0 ? -1074 : biased - 1075
  let numerator = mantissa * 10n ** BigInt(decimals)
  let denominator = 1n
  if (exponent >= 0) numerator <<= BigInt(exponent)
  else denominator <<= BigInt(-exponent)
  let quotient = numerator / denominator
  const twice = (numerator % denominator) * 2n
  if (twice > denominator || (twice === denominator && quotient % 2n === 1n))
    quotient++
  const digits = String(quotient).padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const shown = decimals ? `${whole}.${digits.slice(-decimals)}` : whole
  return (value < 0 || Object.is(value, -0) ? '-' : '') + shown
}

function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff
    return state / 0x7fffffff
  }
}

test('%f rounds every double as the exact decimal value would, ties to even', () => {
  const random = seeded(7)
  const values = [0, -0, 0.5, 1.5, 2.5, -2.5, 0.125, 0.375, 1e20, 9.5e20]
  for (let i = 0; i < 4000; i++) {
    const shape = i % 4
    if (shape === 0) values.push((random() - 0.5) * 10 ** (random() * 24 - 6))
    // Halves, quarters and eighths: the values that can land on a tie.
    if (shape === 1)
      values.push(Math.round((random() - 0.5) * 1e6) / 2 ** (1 + (i % 12)))
    if (shape === 2) values.push(Math.round(random() * 1e4) / 100)
    if (shape === 3) values.push(Number.MIN_VALUE * Math.round(random() * 1e6))
  }
  for (const value of values)
    for (const decimals of [0, 1, 2, 3, 6, 10, 20]) {
      const format = `%.${decimals}f`
      expect(sprintf(format, [value]), `${format} ${value}`).toBe(
        exactFixed(value, decimals),
      )
    }
})
