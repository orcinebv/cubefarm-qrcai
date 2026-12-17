import { describe, expect, it } from 'vitest';
import { JiraError } from './jiraTools.ts';
import { depsFromJira, depsToJira, jiraTracker, keyNumber, pickCloseTransition, pickIssueType, pickStageTransition, flattenStatuses, type JiraCall, type JiraTransition } from './jiraTracker.ts';

const BASE = 'https://acme.atlassian.net';
const done = (id: string, name: string): JiraTransition => ({ id, name, to: { name, statusCategory: { key: 'done' } } });
const step = (id: string, name: string): JiraTransition => ({ id, name, to: { name, statusCategory: { key: 'indeterminate' } } });

/** A fake Jira: answers by "METHOD path", records every call. */
function fakeJira(routes: Record<string, unknown | ((body: unknown) => unknown)>) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const call: JiraCall = async (path, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, path, ...(init.body !== undefined ? { body: init.body } : {}) });
    const route = routes[`${method} ${path}`];
    if (route === undefined) throw new JiraError(404, `Jira 404: ${method} ${path}`);
    return typeof route === 'function' ? (route as (b: unknown) => unknown)(init.body) : route;
  };
  return { call, calls };
}

describe('keyNumber', () => {
  it("reads the number of the floor's own keys only", () => {
    expect(keyNumber('RT', 'RT-123')).toBe(123);
    expect(keyNumber('RT', 'RTX-5')).toBeNull();
    expect(keyNumber('RT', 'AB-5')).toBeNull();
    expect(keyNumber('RT', 'RT-05')).toBeNull();
  });
});

describe('pickIssueType', () => {
  it('prefers Task, then Story, never a sub-task', () => {
    expect(pickIssueType([{ id: '1', name: 'Bug' }, { id: '2', name: 'Task' }])).toEqual({ id: '2' });
    expect(pickIssueType([{ id: '3', name: 'Subtask', subtask: true }, { id: '4', name: 'Story' }])).toEqual({ id: '4' });
    expect(pickIssueType([{ id: '3', name: 'Subtask', subtask: true }, { id: '5', name: 'Epic' }])).toEqual({ id: '5' });
    expect(pickIssueType([{ id: '3', name: 'Subtask', subtask: true }])).toBeNull();
  });
});

describe('pickCloseTransition', () => {
  const ts = [step('11', 'Start'), done('21', "Won't Do"), done('31', 'Done')];
  it('closes as Done, or as a "won\'t do" when it was not planned', () => {
    expect(pickCloseTransition(ts, 'completed')?.id).toBe('31');
    expect(pickCloseTransition(ts, 'not planned')?.id).toBe('21');
  });
  it('falls back to any Done transition, and to none when there is none', () => {
    expect(pickCloseTransition([done('31', 'Done')], 'not planned')?.id).toBe('31');
    expect(pickCloseTransition([step('11', 'Start')], 'completed')).toBeNull();
  });
});

describe('pickStageTransition', () => {
  const todo = { name: 'To Do', statusCategory: { key: 'new' } };
  const doing = { name: 'In Progress', statusCategory: { key: 'indeterminate' } };
  const ts = [step('41', 'In Review'), step('11', 'In Progress'), done('31', 'Done')];
  it('starts an issue into In Progress, and moves its PR into a review-like status', () => {
    expect(pickStageTransition(todo, ts, 'progress')?.id).toBe('11');
    expect(pickStageTransition(doing, ts, 'qa')?.id).toBe('41');
    expect(pickStageTransition(todo, [step('51', 'Code review'), step('52', 'Doing')], 'progress')?.id).toBe('52');
  });
  it("leaves it be when it's done, already there or further along, or the workflow has no review status", () => {
    expect(pickStageTransition({ name: 'Done', statusCategory: { key: 'done' } }, ts, 'progress')).toBeNull();
    expect(pickStageTransition(doing, ts, 'progress')).toBeNull();
    expect(pickStageTransition({ name: 'In Review', statusCategory: { key: 'indeterminate' } }, ts, 'progress')).toBeNull();
    expect(pickStageTransition({ name: 'In Review', statusCategory: { key: 'indeterminate' } }, ts, 'qa')).toBeNull();
    expect(pickStageTransition(doing, [step('11', 'In Progress'), done('31', 'Done')], 'qa')).toBeNull();
  });
});

describe('pickStageTransition with lanes', () => {
  const doing = { name: 'Doing', statusCategory: { key: 'indeterminate' } };
  const ts = [step('41', 'Peer check'), step('42', 'Deployable'), step('11', 'Doing'), done('31', 'Shipped'), done('32', 'Done')];
  const lanes = { progress: 'Doing', qa: 'Peer check', ready: 'Deployable', merged: 'Shipped' };
  it("moves into the lane's own status, never back", () => {
    expect(pickStageTransition(doing, ts, 'qa', lanes)?.id).toBe('41');
    expect(pickStageTransition({ name: 'Peer check', statusCategory: { key: 'indeterminate' } }, ts, 'ready', lanes)?.id).toBe('42');
    expect(pickStageTransition({ name: 'Deployable', statusCategory: { key: 'indeterminate' } }, ts, 'qa', lanes)).toBeNull();
    expect(pickStageTransition(doing, ts, 'ready')).toBeNull(); // no lane, no guess
  });
  it("closes into the Merged lane's status", () => {
    expect(pickCloseTransition(ts, 'completed', 'Shipped')?.id).toBe('31');
    expect(pickCloseTransition(ts, 'completed', 'Gone')?.id).toBe('31');
  });
});

describe('flattenStatuses', () => {
  it("lists a project's statuses once each, to-do first and done last", () => {
    const st = (name: string, key: string) => ({ name, statusCategory: { key } });
    expect(flattenStatuses([{ statuses: [st('Done', 'done'), st('To Do', 'new')] }, { statuses: [st('In Progress', 'indeterminate'), st('done', 'done')] }])).toEqual([
      { name: 'To Do', category: 'new' },
      { name: 'In Progress', category: 'indeterminate' },
      { name: 'Done', category: 'done' },
    ]);
  });
});

describe('jiraTracker', () => {
  it("lists the project's open issues as the floor's numbered issues", async () => {
    const { call, calls } = fakeJira({
      'POST /search/jql': {
        issues: [
          { key: 'RT-12', fields: { summary: 'Later', description: null, labels: ['swarm:skip'], created: '2026-11-02T10:00:00.000+0100' } },
          { key: 'RT-3', fields: { summary: 'First', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }] } } },
          { key: 'OLD-9', fields: { summary: 'Moved in' } },
        ],
      },
    });
    const issues = await jiraTracker(call, { baseUrl: BASE, project: 'RT' }).listIssues();
    expect(issues).toEqual([
      { number: 3, title: 'First', body: 'Body', url: `${BASE}/browse/RT-3`, labels: [], createdAt: '' },
      { number: 12, title: 'Later', body: '', url: `${BASE}/browse/RT-12`, labels: ['swarm:skip'], createdAt: '2026-11-02T09:00:00.000Z' },
    ]);
    expect((calls[0].body as { jql: string }).jql).toBe('project = "RT" AND statusCategory != Done ORDER BY created DESC');
  });

  it('reads every page of a backlog longer than one search page', async () => {
    const page = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => ({ key: `QFO-${to - k}`, fields: { summary: `Issue ${to - k}` } }));
    const { call, calls } = fakeJira({
      'POST /search/jql': (body: unknown) => ((body as { nextPageToken?: string }).nextPageToken === 'p2' ? { issues: page(1, 18), isLast: true } : { issues: page(19, 118), nextPageToken: 'p2', isLast: false }),
    });
    const issues = await jiraTracker(call, { baseUrl: BASE, project: 'QFO' }).listIssues();
    expect(issues.map((i) => i.number)).toEqual(Array.from({ length: 118 }, (_, k) => k + 1));
    expect(calls.map((c) => (c.body as { nextPageToken?: string }).nextPageToken)).toEqual([undefined, 'p2']);
  });

  it('files an issue as a Task and returns its number', async () => {
    const { call, calls } = fakeJira({
      'GET /issue/createmeta/NEW/issuetypes': { issueTypes: [{ id: '10001', name: 'Task' }] },
      'POST /issue': { key: 'NEW-7' },
    });
    expect(await jiraTracker(call, { baseUrl: BASE, project: 'NEW' }).createIssue('Add login', 'Body', ['needs review'])).toBe(7);
    expect(calls[1].body).toEqual({
      fields: {
        project: { key: 'NEW' },
        issuetype: { id: '10001' },
        summary: 'Add login',
        description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }] },
        labels: ['needs-review'],
      },
    });
  });

  it('reads open, closed and missing issues', async () => {
    const { call } = fakeJira({
      'GET /issue/RT-1?fields=status': { key: 'RT-1', fields: { status: { statusCategory: { key: 'indeterminate' } } } },
      'GET /issue/RT-2?fields=status': { key: 'RT-2', fields: { status: { statusCategory: { key: 'done' } } } },
      'GET /issue/RT-4?fields=status': { key: 'OTHER-1', fields: { status: { statusCategory: { key: 'new' } } } },
    });
    const t = jiraTracker(call, { baseUrl: BASE, project: 'RT' });
    expect(await t.issueState(1)).toBe('OPEN');
    expect(await t.issueState(2)).toBe('CLOSED');
    expect(await t.issueState(3)).toBeNull();
    expect(await t.issueState(4)).toBeNull();
  });

  it('edits the description and labels in one call, and skips an empty edit', async () => {
    const { call, calls } = fakeJira({ 'PUT /issue/RT-5': {} });
    const t = jiraTracker(call, { baseUrl: BASE, project: 'RT' });
    await t.editIssue(5, { body: 'New', addLabels: ['swarm:skip'], removeLabels: ['question'] });
    await t.editIssue(5, {});
    expect(calls).toEqual([
      {
        method: 'PUT',
        path: '/issue/RT-5',
        body: {
          fields: { description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'New' }] }] } },
          update: { labels: [{ add: 'swarm:skip' }, { remove: 'question' }] },
        },
      },
    ]);
  });

  it('closes with a comment and the matching transition', async () => {
    const { call, calls } = fakeJira({
      'GET /issue/RT-8/transitions': { transitions: [done('21', "Won't Do"), done('31', 'Done')] },
      'POST /issue/RT-8/comment': {},
      'POST /issue/RT-8/transitions': {},
    });
    await jiraTracker(call, { baseUrl: BASE, project: 'RT' }).closeIssue(8, 'Not needed', 'not planned');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /issue/RT-8/transitions', 'POST /issue/RT-8/comment', 'POST /issue/RT-8/transitions']);
    expect(calls[2].body).toEqual({ transition: { id: '21' } });
  });

  it('refuses to close, without commenting, when no transition leads to Done', async () => {
    const { call, calls } = fakeJira({ 'GET /issue/RT-8/transitions': { transitions: [step('11', 'Start')] } });
    await expect(jiraTracker(call, { baseUrl: BASE, project: 'RT' }).closeIssue(8, 'Shipped')).rejects.toThrow('RT-8 has no transition to a Done status');
    expect(calls).toHaveLength(1);
  });

  it("reads an issue's details as plain text", async () => {
    const { call } = fakeJira({
      'GET /issue/RT-9?fields=summary,description,created': {
        key: 'RT-9',
        fields: { summary: 'Title', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Depends on #3' }] }] }, created: '2026-11-01T08:00:00.000+0000' },
      },
    });
    expect(await jiraTracker(call, { baseUrl: BASE, project: 'RT' }).issueDetails(9)).toEqual({ title: 'Title', body: 'Depends on #3', createdAt: '2026-11-01T08:00:00.000Z' });
  });
});

describe('dependency statements', () => {
  it("reads the project's keys as the office's #N, leaving other projects' alone", () => {
    expect(depsFromJira('RT', 'Depends on RT-2 and RT-3\n\nSee RT-9.')).toBe('Depends on #2 and #3\n\nSee RT-9.');
    expect(depsFromJira('RT', 'Blocked by: WEB-2, RT-4')).toBe('Blocked by: WEB-2, #4');
  });
  it("writes the office's #N as the project's keys", () => {
    expect(depsToJira('RT', 'Depends on #2, #3\n\nLike #7.')).toBe('Depends on RT-2, RT-3\n\nLike #7.');
  });
  it('round-trips through a tracker', async () => {
    const bodies: unknown[] = [];
    const call: JiraCall = async (path, init) => {
      if (path.includes('createmeta')) return { issueTypes: [{ id: '1', name: 'Task' }] };
      if (path === '/issue') {
        bodies.push((init?.body as { fields: { description: unknown } }).fields.description);
        return { key: 'RT-5' };
      }
      return { key: 'RT-5', fields: { summary: 'x', description: bodies[0] } };
    };
    const t = jiraTracker(call, { baseUrl: BASE, project: 'RT' });
    await t.createIssue('x', 'Depends on #2');
    expect(JSON.stringify(bodies[0])).toContain('RT-2');
    expect((await t.issueDetails(5)).body).toBe('Depends on #2');
  });
});
