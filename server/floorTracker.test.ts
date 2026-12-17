import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PullInfo } from '../shared/types.ts';
import { createDemoBackend } from './demo.ts';
import { demoJira, fakeJiraSite } from './demoJira.ts';
import { parseTrackerConfig } from './issueTracker.ts';
import { jiraSiteUrl, jiraViewOf } from './jiraTracker.ts';
import { JIRA_SIGN_IN_REFUSED, JiraError, signInRefused } from './jiraTools.ts';
import { Swarm } from './swarm.ts';

// A floor's issues from GitHub or a Jira project (Swarm.setTracker), on the demo's fake GitHub and fake Jira.

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  for (const m of ['log', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function office(autoAssign = false) {
  const swarm = new Swarm(createDemoBackend());
  const connecting = swarm.connectRepo('demo-co/pixel-todo', { autoAssign });
  await vi.advanceTimersByTimeAsync(2_000);
  const repo = await connecting;
  return { swarm, repo };
}

const floor = (swarm: Swarm, id: string) => swarm.snapshot().repos.find((r) => r.id === id)!;

describe('setTracker', () => {
  it("switches a quiet floor to a Jira project and syncs that project's issues", async () => {
    const { swarm, repo } = await office();
    expect(repo.tracker).toEqual({ kind: 'github' });
    await swarm.setTracker(repo.id, { kind: 'jira', project: 'rt' });
    await vi.advanceTimersByTimeAsync(2_000);
    const r = floor(swarm, repo.id);
    expect(r.tracker).toEqual({ kind: 'jira', project: 'RT' });
    expect(r.issues.map((i) => i.number)).toEqual([1, 2, 3, 4]);
    expect(r.issues[0].url).toMatch(/\/browse\/RT-1$/);
  });

  it('files new issues in the Jira project', async () => {
    const { swarm, repo } = await office();
    await swarm.setTracker(repo.id, { kind: 'jira', project: 'RT' });
    await vi.advanceTimersByTimeAsync(2_000);
    const filing = swarm.createIssue(repo.id, 'Export to CSV', 'A button on the list.');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await filing).toBe(5);
    expect(floor(swarm, repo.id).issues.map((i) => i.title)).toContain('Export to CSV');
  });

  it('switches back to GitHub', async () => {
    const { swarm, repo } = await office();
    const githubIssues = floor(swarm, repo.id).issues.map((i) => i.title);
    await swarm.setTracker(repo.id, { kind: 'jira', project: 'RT' });
    await swarm.setTracker(repo.id, { kind: 'github' });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(floor(swarm, repo.id).tracker).toEqual({ kind: 'github' });
    expect(floor(swarm, repo.id).issues.map((i) => i.title)).toEqual(githubIssues);
  });

  it('refuses while agents are working on the floor', async () => {
    const { swarm, repo } = await office(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(swarm.snapshot().agents.some((a) => a.repoId === repo.id && a.status === 'working')).toBe(true);
    await expect(swarm.setTracker(repo.id, { kind: 'jira', project: 'RT' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Pause the floor first') });
    expect(floor(swarm, repo.id).tracker).toEqual({ kind: 'github' });
  });

  it('refuses a project key that is not one', async () => {
    const { swarm, repo } = await office();
    await expect(swarm.setTracker(repo.id, { kind: 'jira', project: 'my project' })).rejects.toMatchObject({ status: 400 });
    await expect(swarm.setTracker(repo.id, { kind: 'linear' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('pull requests on a Jira floor', () => {
  const pull = (o: Partial<PullInfo> & Pick<PullInfo, 'number' | 'title' | 'headRefName'>): PullInfo => ({
    url: `https://github.com/demo-co/pixel-todo/pull/${o.number}`,
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    reviewDecision: null,
    closesIssues: [],
    createdAt: new Date().toISOString(),
    mergedAt: null,
    additions: 1,
    deletions: 0,
    checks: 'passing',
    headSha: 'abc',
    mergeState: 'CLEAN',
    failedChecks: [],
    pendingChecks: [],
    ...o,
  });

  /** A demo office whose fake GitHub also lists `extra` PRs, and whose fake Jira the test can read. */
  async function jiraOffice(extra: PullInfo[]) {
    const backend = createDemoBackend();
    const site = fakeJiraSite();
    backend.jira = demoJira(site);
    const list = backend.listPulls.bind(backend);
    backend.listPulls = async (f) => [...extra, ...(await list(f))];
    backend.mergePull = async (_f, n) => void Object.assign(extra.find((p) => p.number === n)!, { state: 'MERGED', mergedAt: new Date().toISOString() });
    const swarm = new Swarm(backend);
    const connecting = swarm.connectRepo('demo-co/pixel-todo', { autoAssign: false });
    await vi.advanceTimersByTimeAsync(2_000);
    const repo = await connecting;
    await swarm.setTracker(repo.id, { kind: 'jira', project: 'RT' });
    await vi.advanceTimersByTimeAsync(2_000);
    return { swarm, repo, site, issue: (n: number) => site.projects.get('RT')!.find((i) => i.key === `RT-${n}`)! };
  }

  it("links a PR by the key in its title, not GitHub's #N, and closes the issue with the PR's link when the office merges it", async () => {
    const extra: PullInfo[] = [];
    const { swarm, repo, issue } = await jiraOffice(extra);
    extra.push(pull({ number: 900, title: 'RT-2: Empty state', headRefName: 'feature/empty', closesIssues: [3] }));
    await swarm.syncRepo(repo.id);
    expect(floor(swarm, repo.id).pulls.find((p) => p.number === 900)?.closesIssues).toEqual([2]);
    const merging = swarm.mergePull(repo.id, 900);
    await vi.advanceTimersByTimeAsync(2_000);
    await merging;
    expect(issue(2).done).toBe(true);
    expect(JSON.stringify(issue(2).comments)).toContain('https://github.com/demo-co/pixel-todo/pull/900');
    expect(issue(3).done).toBe(false);
    expect(floor(swarm, repo.id).issues.map((i) => i.number)).toEqual([1, 3, 4]);
  });

  it('closes the issue of a PR someone merged on GitHub themselves', async () => {
    const extra: PullInfo[] = [];
    const { swarm, repo, issue } = await jiraOffice(extra);
    extra.push(pull({ number: 901, title: 'Sort by due date', headRefName: 'rt-4-sort', state: 'MERGED', mergedAt: new Date().toISOString() }));
    await swarm.syncRepo(repo.id);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(issue(4).done).toBe(true);
    expect(floor(swarm, repo.id).issues.map((i) => i.number)).not.toContain(4);
  });

  it("moves an issue to In Progress when an agent starts it, and to In Review when its PR goes to QA", async () => {
    const extra: PullInfo[] = [];
    const { swarm, repo, issue } = await jiraOffice(extra);
    const agent = swarm.snapshot().agents.find((a) => a.repoId === repo.id && a.status === 'idle')!;
    void swarm.assign(agent.id, 2).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(issue(2).status).toBe('In Progress');
    extra.push(pull({ number: 902, title: 'RT-3: Keyboard shortcut', headRefName: 'feature/rt-3' }));
    await swarm.syncRepo(repo.id);
    await swarm.sendToQa(repo.id, 902);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(issue(3).status).toBe('In Review');
    expect(issue(3).done).toBe(false);
  });

  it("reads the project's statuses for the lanes, and saves lane picks while agents work", async () => {
    const extra: PullInfo[] = [];
    const { swarm, repo, issue } = await jiraOffice(extra);
    expect(floor(swarm, repo.id).jiraStatuses?.map((st) => st.name)).toEqual(['To Do', 'In Progress', 'In Review', "Won't Do", 'Done']);
    const agent = swarm.snapshot().agents.find((a) => a.repoId === repo.id && a.status === 'idle')!;
    void swarm.assign(agent.id, 1).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    await swarm.setTracker(repo.id, { kind: 'jira', project: 'RT', lanes: { qa: 'In Progress' } });
    expect(floor(swarm, repo.id).tracker).toEqual({ kind: 'jira', project: 'RT', lanes: { qa: 'In Progress' } });
    extra.push(pull({ number: 903, title: 'RT-3: Keyboard shortcut', headRefName: 'feature/rt-3' }));
    await swarm.syncRepo(repo.id);
    await swarm.sendToQa(repo.id, 903);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(issue(3).status).toBe('In Progress'); // the QA lane's pick, not the guessed In Review
  });

  it("doesn't count PRs from before the switch: their swarm/issue-<n> branches were GitHub's issue n", async () => {
    const extra = [pull({ number: 899, title: 'Old work', headRefName: 'swarm/issue-3-ada', state: 'MERGED', mergedAt: new Date().toISOString(), closesIssues: [3] })];
    const { swarm, repo, issue } = await jiraOffice(extra);
    await swarm.syncRepo(repo.id);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(floor(swarm, repo.id).pulls.find((p) => p.number === 899)).toMatchObject({ closesIssues: [], otherTracker: true });
    expect(issue(3).done).toBe(false);
    expect(floor(swarm, repo.id).issues.map((i) => i.number)).toContain(3);
  });
});

describe('parseTrackerConfig', () => {
  it('reads GitHub, or a Jira project key in capitals', () => {
    expect(parseTrackerConfig({ kind: 'github', project: 'X' })).toEqual({ kind: 'github' });
    expect(parseTrackerConfig({ kind: 'jira', project: ' web2 ' })).toEqual({ kind: 'jira', project: 'WEB2' });
    expect(() => parseTrackerConfig({ kind: 'jira', project: '2WEB' })).toThrow('Jira project key');
    expect(() => parseTrackerConfig(null)).toThrow('GitHub or Jira');
  });
});

describe('jiraSiteUrl', () => {
  it("keeps a site's origin, adding https:// when it is missing", () => {
    expect(jiraSiteUrl('acme.atlassian.net')).toBe('https://acme.atlassian.net');
    expect(jiraSiteUrl('https://acme.atlassian.net/jira/software/projects/RT/boards/1')).toBe('https://acme.atlassian.net');
    expect(jiraSiteUrl('http://localhost:8080')).toBe('http://localhost:8080');
  });
  it('refuses plain http and things that are not addresses', () => {
    expect(jiraSiteUrl('http://acme.atlassian.net')).toBeNull();
    expect(jiraSiteUrl('acme')).toBeNull();
    expect(jiraSiteUrl('  ')).toBeNull();
  });
});

describe('jiraViewOf', () => {
  it('shows the site and email, never the token', () => {
    const view = jiraViewOf({ jiraBaseUrl: 'https://acme.atlassian.net/', jiraEmail: 'me@acme.dev', jiraApiToken: 'secret' });
    expect(view).toEqual({ configured: true, baseUrl: 'https://acme.atlassian.net', email: 'me@acme.dev' });
    expect(jiraViewOf({ jiraEmail: 'me@acme.dev' })).toEqual({ configured: false, baseUrl: '', email: '' });
  });
});

describe("Jira turning the office's sign-in down", () => {
  it('says so in the Jira account and the floor, once, and clears it when Jira takes the sign-in again', async () => {
    const backend = createDemoBackend();
    let refused = false;
    const tracker = backend.jira.tracker;
    backend.jira = {
      ...backend.jira,
      tracker: (project, lanes) => {
        const t = tracker(project, lanes);
        return { ...t, listIssues: () => (refused ? Promise.reject(new JiraError(401, JIRA_SIGN_IN_REFUSED)) : t.listIssues()) };
      },
    };
    const swarm = new Swarm(backend);
    const connecting = swarm.connectRepo('demo-co/pixel-todo', { autoAssign: false });
    await vi.advanceTimersByTimeAsync(2_000);
    const repo = await connecting;
    await swarm.setTracker(repo.id, { kind: 'jira', project: 'RT' });
    await vi.advanceTimersByTimeAsync(2_000);

    refused = true;
    await swarm.syncRepo(repo.id);
    await swarm.syncRepo(repo.id);
    expect(swarm.snapshot().jira.problem).toBe(JIRA_SIGN_IN_REFUSED);
    expect(floor(swarm, repo.id).syncError).toBe(JIRA_SIGN_IN_REFUSED);
    expect(vi.mocked(console.warn).mock.calls.filter(([line]) => line === JIRA_SIGN_IN_REFUSED)).toHaveLength(1);

    refused = false;
    await swarm.syncRepo(repo.id);
    expect(swarm.snapshot().jira.problem).toBeUndefined();
    expect(floor(swarm, repo.id).syncError).toBeUndefined();
  });

  it("reads Jira's login header: a refused token is answered anonymously, not with a 401", () => {
    expect(signInRefused('AUTHENTICATED_FAILED')).toBe(true);
    expect(signInRefused('AUTHENTICATION_DENIED')).toBe(true);
    expect(signInRefused('OK')).toBe(false);
    expect(signInRefused(null)).toBe(false);
  });
});
