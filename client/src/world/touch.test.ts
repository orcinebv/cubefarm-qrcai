import { describe, expect, it } from 'vitest';
import { stickPush, takeLook, takeTaps, touch } from './touch';

describe('stickPush', () => {
  it('reads a thumb resting near where it landed as centred', () => {
    expect(stickPush(3, -4, 56)).toEqual({ x: 0, y: 0 });
  });

  it('grows with the distance and is full at the radius, keeping the direction', () => {
    const half = stickPush(28, 0, 56);
    expect(half.x).toBeCloseTo(0.5);
    expect(half.y).toBeCloseTo(0);
    const up = stickPush(0, -56, 56);
    expect(up.y).toBeCloseTo(-1);
  });

  it('never pushes further than 1, however far the thumb goes', () => {
    const p = stickPush(300, 400, 56);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(1);
    expect(p.x / p.y).toBeCloseTo(300 / 400);
  });
});

describe('the frame taking touch input', () => {
  it('takes each tap and drag once', () => {
    touch.taps.add('use');
    touch.lookX = 12;
    touch.lookY = -3;
    expect([...takeTaps()]).toEqual(['use']);
    expect(takeTaps().size).toBe(0);
    expect(takeLook()).toEqual([12, -3]);
    expect(takeLook()).toEqual([0, 0]);
  });
});
