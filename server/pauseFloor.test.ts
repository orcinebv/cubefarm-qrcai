import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoBackend } from './demo.ts';
import { Swarm } from './swarm.ts';

// The manager's "Pause floor": unlike turning auto-assign off on its own (which only stops new work from starting),
// this also stops every agent already busy on that floor, right now.

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  for (const m of ['log', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function office() {
  const swarm = new Swarm(createDemoBackend());
  const connecting = swarm.connectRepo('demo-co/pixel-todo', { autoAssign: true });
  await vi.advanceTimersByTimeAsync(2_000);
  const repo = await connecting;
  return { swarm, repo };
}

describe('pauseFloor', () => {
  it('turns auto-assign off and stops agents already working', async () => {
    const { swarm, repo } = await office();
    await vi.advanceTimersByTimeAsync(5_000); // auto-assign hands out the backlog
    const busyBefore = swarm.snapshot().agents.filter((a) => a.repoId === repo.id && a.status === 'working');
    expect(busyBefore.length).toBeGreaterThan(0);

    const paused = swarm.pauseFloor(repo.id);
    expect(paused.autoAssign).toBe(false);

    for (const a of busyBefore) {
      const after = swarm.snapshot().agents.find((x) => x.id === a.id)!;
      expect(after.status).toBe('stopped');
      expect(after.lastError).toBe('Stopped by manager');
    }
  });

  it('is a no-op on agents, besides the toggle, when nobody is busy', async () => {
    const { swarm, repo } = await office();
    swarm.updateRepo(repo.id, { autoAssign: false });
    const paused = swarm.pauseFloor(repo.id);
    expect(paused.autoAssign).toBe(false);
  });
});
