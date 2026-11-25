import { describe, expect, it } from 'vitest';
import { githubTracker, issueNumberOf, jiraKeysIn, linkPull, trackerFor, type IssueBackend } from './issueTracker.ts';

function recorder() {
  const calls: unknown[][] = [];
  const rec =
    (name: string, out: unknown) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      return out;
    };
  const backend = {
    listIssues: rec('listIssues', []),
    createIssue: rec('createIssue', 7),
    issueState: rec('issueState', 'OPEN'),
    editIssue: rec('editIssue', undefined),
    closeIssue: rec('closeIssue', undefined),
    issueDetails: rec('issueDetails', { title: 't', body: 'b' }),
  } as unknown as IssueBackend;
  return { backend, calls };
}

describe('githubTracker', () => {
  it('passes every call to the backend for its own repo', async () => {
    const { backend, calls } = recorder();
    const t = githubTracker(backend, 'acme/app');
    await t.listIssues();
    expect(await t.createIssue('Title', 'Body', ['bug'])).toBe(7);
    expect(await t.issueState(3)).toBe('OPEN');
    await t.editIssue(3, { addLabels: ['swarm:skip'] });
    await t.closeIssue(3, 'done', 'not planned');
    await t.issueDetails(3);
    expect(calls).toEqual([
      ['listIssues', 'acme/app'],
      ['createIssue', 'acme/app', 'Title', 'Body', ['bug']],
      ['issueState', 'acme/app', 3],
      ['editIssue', 'acme/app', 3, { addLabels: ['swarm:skip'] }],
      ['closeIssue', 'acme/app', 3, 'done', 'not planned'],
      ['issueDetails', 'acme/app', 3],
    ]);
  });
});

describe('trackerFor', () => {
  it("uses the floor's GitHub issues", async () => {
    const { backend, calls } = recorder();
    await trackerFor(backend, { fullName: 'acme/app' }).issueState(1);
    expect(calls).toEqual([['issueState', 'acme/app', 1]]);
  });
});

describe('jiraKeysIn', () => {
  it("finds the project's keys, in any case, and nothing else", () => {
    expect(jiraKeysIn('RT', 'RT-12: Export, and rt-3')).toEqual([12, 3]);
    expect(jiraKeysIn('RT', 'feature/rt-7-export')).toEqual([7]);
    expect(jiraKeysIn('RT', 'ART-5 RT-05 WRT-6 RT-1x RT-123')).toEqual([123]);
  });
});

describe('linkPull', () => {
  const pr = { number: 40, title: 'RT-12: Export', headRefName: 'swarm/issue-12-ada', closesIssues: [3] };
  it("keeps GitHub's links on a GitHub floor", () => {
    expect(linkPull(pr, { kind: 'github' })).toEqual(pr);
  });
  it("swaps GitHub's links for the project's keys on a Jira floor", () => {
    expect(linkPull(pr, { kind: 'jira', project: 'RT' }).closesIssues).toEqual([12]);
    expect(linkPull({ ...pr, title: 'Export' }, { kind: 'jira', project: 'RT' }).closesIssues).toEqual([]);
  });
  it('unlinks PRs from before the last switch, on either tracker', () => {
    expect(linkPull(pr, { kind: 'jira', project: 'RT' }, 40)).toMatchObject({ closesIssues: [], otherTracker: true });
    expect(linkPull(pr, { kind: 'github' }, 39)).toEqual(pr);
  });
});

describe('issueNumberOf', () => {
  const rt = { kind: 'jira', project: 'RT' } as const;
  it("reads a number, #N, or the floor's own key", () => {
    expect(issueNumberOf(12, rt)).toBe(12);
    expect(issueNumberOf('#12', rt)).toBe(12);
    expect(issueNumberOf('rt-12', rt)).toBe(12);
    expect(issueNumberOf('12', { kind: 'github' })).toBe(12);
  });
  it("refuses another project's key, and keys on a GitHub floor", () => {
    expect(() => issueNumberOf('WEB-3', rt)).toThrow('they are RT-N');
    expect(() => issueNumberOf('RT-3', { kind: 'github' })).toThrow('#N on GitHub');
    expect(() => issueNumberOf('three', rt)).toThrow('not an issue');
  });
});
