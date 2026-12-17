import { describe, expect, it } from 'vitest';
import { cleanLanes, defaultLanes, effectiveLanes, laneTitle, type JiraStatus } from './lanes.ts';

const statuses: JiraStatus[] = [
  { name: 'Open', category: 'new' },
  { name: 'To Do', category: 'new' },
  { name: 'Code Review', category: 'indeterminate' },
  { name: 'In Progress', category: 'indeterminate' },
  { name: "Won't Do", category: 'done' },
  { name: 'Done', category: 'done' },
];

describe('defaultLanes', () => {
  it('matches lanes to statuses by category and name, leaving Ready to merge to the office', () => {
    expect(defaultLanes(statuses)).toEqual({ backlog: 'To Do', progress: 'In Progress', qa: 'Code Review', merged: 'Done' });
    expect(defaultLanes([{ name: 'Doing', category: 'indeterminate' }])).toEqual({ progress: 'Doing' });
  });
});

describe('effectiveLanes', () => {
  const jira = (lanes?: Record<string, string>) => ({ kind: 'jira' as const, project: 'RT', ...(lanes ? { lanes } : {}) });
  it("takes the floor's picks over the defaults; '' keeps the office's name", () => {
    expect(effectiveLanes(jira({ backlog: 'Open', qa: '' }), statuses)).toEqual({ backlog: 'Open', progress: 'In Progress', merged: 'Done' });
  });
  it('falls back to the default for a status the workflow no longer has, and has none on GitHub', () => {
    expect(effectiveLanes(jira({ progress: 'Building' }), statuses).progress).toBe('In Progress');
    expect(effectiveLanes(jira({ progress: 'Building' }), undefined).progress).toBe('Building');
    expect(effectiveLanes({ kind: 'github' }, statuses)).toEqual({});
  });
});

describe('laneTitle', () => {
  it("shows the lane's Jira status, else the office's name", () => {
    expect(laneTitle('qa', { qa: 'Code Review' })).toBe('🔍 Code Review');
    expect(laneTitle('ready')).toBe('✅ Ready to merge');
  });
});

describe('cleanLanes', () => {
  it('keeps known lanes with short names, and refuses the rest', () => {
    expect(cleanLanes({ qa: ' Review ', ready: '' })).toEqual({ qa: 'Review', ready: '' });
    expect(cleanLanes(undefined)).toBeUndefined();
    expect(() => cleanLanes({ doing: 'x' })).toThrow('not one of');
    expect(() => cleanLanes({ qa: 3 })).toThrow('Jira status');
    expect(() => cleanLanes([])).toThrow();
  });
});
