// Touch controls for the 3D office on phones and tablets (ui/TouchControls.tsx draws them): a joystick walks, dragging
// anywhere else looks around, and buttons stand in for E, Tab and Esc (the HUD has the phone). Player.tsx reads `touch` once a frame
// the way it reads the gamepad.
import { create } from 'zustand';

export type TouchButton = 'use' | 'view' | 'back';

export const touch = {
  /** The joystick, -1 to 1, y down-positive like a gamepad's left stick. */
  lx: 0,
  ly: 0,
  /** Look drags since the last frame, in screen pixels. */
  lookX: 0,
  lookY: 0,
  /** Buttons tapped since the last frame. */
  taps: new Set<TouchButton>(),
};

/** Takes the buttons tapped since the last frame. */
export function takeTaps(): Set<TouchButton> {
  if (!touch.taps.size) return touch.taps;
  const taps = touch.taps;
  touch.taps = new Set();
  return taps;
}

/** Takes the look drag since the last frame. */
export function takeLook(): [number, number] {
  const d: [number, number] = [touch.lookX, touch.lookY];
  touch.lookX = 0;
  touch.lookY = 0;
  return d;
}

/** Whether this device gets touch controls: a touch screen without a mouse, or any touch seen (a tablet with a keyboard). */
export const useTouch = create<{ on: boolean }>(() => ({
  on: typeof window !== 'undefined' && (window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ?? false),
}));

if (typeof window !== 'undefined') {
  window.addEventListener('touchstart', () => useTouch.getState().on || useTouch.setState({ on: true }), { passive: true, capture: true });
  // ?touch=1 turns them on for QA on a desktop browser.
  if (new URLSearchParams(location.search).get('touch') === '1') useTouch.setState({ on: true });
}

/**
 * The joystick's push for a finger `dx`, `dy` pixels from where it went down: -1 to 1 on each axis, never longer than 1,
 * full at `radius`. Under a tenth of the radius reads as centred, so a resting thumb doesn't creep.
 */
export function stickPush(dx: number, dy: number, radius: number): { x: number; y: number } {
  const m = Math.hypot(dx, dy);
  if (!(radius > 0) || m < radius * 0.1) return { x: 0, y: 0 };
  const k = Math.min(1, m / radius) / m;
  return { x: dx * k, y: dy * k };
}

/** Touch looking turns this much more per pixel than the mouse: a phone screen is a few hundred pixels wide. */
export const TOUCH_LOOK = 2.2;
