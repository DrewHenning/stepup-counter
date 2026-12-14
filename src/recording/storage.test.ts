/// <reference types="jest" />
import { BYTES_PER_MINUTE, checkSpace, formatMinutes, fullSessionGB, maxVideoBytes, RESERVE_BYTES } from './storage';

/** Space to record `minutes`, including the copy made when saving to the Gallery. */
const spaceFor = (minutes: number) => RESERVE_BYTES + 2 * minutes * BYTES_PER_MINUTE;

const GB = 1024 ** 3;

describe('recording storage check', () => {
  test('a full Chad 1000x session needs about 5 GB free (video + the copy saved to the Gallery)', () => {
    expect(fullSessionGB()).toBe(5);
    expect(checkSpace(2.6 * GB).kind).toBe('limited');
    expect(checkSpace(5 * GB).kind).toBe('ok');
  });

  test('plenty of space: ok', () => {
    expect(checkSpace(20 * GB)).toEqual({ kind: 'ok', minutes: expect.any(Number) });
  });

  test('some space: limited, with the minutes that fit', () => {
    const check = checkSpace(spaceFor(30));
    expect(check).toEqual({ kind: 'limited', minutes: 30 });
  });

  test('almost full: too little to record', () => {
    expect(checkSpace(spaceFor(2)).kind).toBe('too-little');
    expect(checkSpace(100 * 1024 * 1024)).toEqual({ kind: 'too-little', minutes: 0 });
    expect(checkSpace(0).kind).toBe('too-little');
  });

  test('the recording limit leaves room to save a copy, plus the reserve', () => {
    const free = 5 * GB;
    const max = maxVideoBytes(free);
    expect(2 * max + RESERVE_BYTES).toBeLessThanOrEqual(free);
    expect(max).toBeGreaterThan((free - RESERVE_BYTES) / 2 - 1);
    expect(maxVideoBytes(RESERVE_BYTES / 2)).toBe(0);
  });

  test('minutes read naturally', () => {
    expect(formatMinutes(45)).toBe('45 minutes');
    expect(formatMinutes(60)).toBe('1 hour');
    expect(formatMinutes(95)).toBe('1 h 35 min');
  });
});
