// The 3D office's touch controls (world/touch.ts): a joystick bottom left that appears under your thumb, and buttons
// bottom right (above the HUD's phone) for using what's in the crosshair, the overview and getting back on foot. Looking around is a
// drag on the scene itself (Player.tsx).
import { useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import { useStore } from '../store';
import { useCameraView } from '../world/camera/rig';
import { stickPush, touch, useTouch, type TouchButton } from '../world/touch';

/** How far (px) the thumb goes from where it landed for a full push. */
const RADIUS = 56;

export function TouchControls() {
  const on = useTouch((s) => s.on);
  const started = useStore((s) => s.started);
  const overlay = useStore((s) => s.overlay);
  if (!on || !started || overlay) return null;
  return (
    <div className="touch-controls">
      <Joystick />
      <Buttons />
    </div>
  );
}

function Joystick() {
  const finger = useRef<{ id: number; x: number; y: number } | null>(null);
  const [knob, setKnob] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const release = () => {
    finger.current = null;
    touch.lx = 0;
    touch.ly = 0;
    setKnob(null);
  };
  // Touch events rather than pointer events: every phone has them, each finger keeps its identifier, and a finger
  // that went down here keeps reporting to this element when it slides off it.
  const onStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    const t = e.changedTouches[0];
    if (finger.current || !t) return;
    const box = e.currentTarget.getBoundingClientRect();
    finger.current = { id: t.identifier, x: t.clientX, y: t.clientY };
    setKnob({ x: t.clientX - box.left, y: t.clientY - box.top, dx: 0, dy: 0 });
  };
  const onMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    const f = finger.current;
    const t = f && Array.from(e.changedTouches).find((c) => c.identifier === f.id);
    if (!f || !t) return;
    const push = stickPush(t.clientX - f.x, t.clientY - f.y, RADIUS);
    touch.lx = push.x;
    touch.ly = push.y;
    setKnob((k) => k && { ...k, dx: push.x * RADIUS, dy: push.y * RADIUS });
  };
  const onEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (Array.from(e.changedTouches).some((c) => c.identifier === finger.current?.id)) release();
  };
  return (
    <div className="touch-stick-zone" onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={onEnd} aria-hidden>
      {knob ? (
        <div className="touch-stick" style={{ left: knob.x, top: knob.y }}>
          <div className="touch-knob" style={{ transform: `translate(${knob.dx}px, ${knob.dy}px)` }} />
        </div>
      ) : (
        <div className="touch-stick touch-stick-idle">
          <div className="touch-knob" />
        </div>
      )}
    </div>
  );
}

function Buttons() {
  const focus = useStore((s) => s.focus);
  const held = useStore((s) => s.held);
  const onFoot = useCameraView((s) => s.mode) === 'first';
  const tap = (b: TouchButton) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault(); // no focus ring, no synthetic click a frame later
    touch.taps.add(b);
  };
  return (
    <div className="touch-buttons">
      {onFoot ? (
        <button className="touch-btn" onPointerDown={tap('view')} aria-label="Overview">
          🗺️
        </button>
      ) : (
        <button className="touch-btn" onPointerDown={tap('back')} aria-label="Back on foot">
          🚶
        </button>
      )}
      {onFoot && (
        <button className={`touch-btn touch-use ${focus || held ? 'touch-use-hot' : ''}`} onPointerDown={tap('use')} aria-label={focus ? focus.label : 'Use'}>
          <span>✋</span>
          {focus && <small>{focus.label}</small>}
        </button>
      )}
    </div>
  );
}
