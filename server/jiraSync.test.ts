import { describe, expect, it } from 'vitest';
import { githubIssueBody, unsynced, type JiraLiteIssue } from './jiraSync.ts';

const issue = (key: string, description = ''): JiraLiteIssue => ({ key, summary: `Summary ${key}`, description, url: `https://example.atlassian.net/browse/${key}` });

describe('unsynced', () => {
  it('drops issues already synced', () => {
    expect(unsynced([issue('RT-1'), issue('RT-2')], new Set(['RT-1']))).toEqual([issue('RT-2')]);
  });

  it('keeps everything when nothing is synced yet', () => {
    const issues = [issue('RT-1'), issue('TEN-5')];
    expect(unsynced(issues, new Set())).toEqual(issues);
  });
});

describe('githubIssueBody', () => {
  it('includes the Jira description and a link back', () => {
    const body = githubIssueBody(issue('RT-1', 'Change the background to dark blue'));
    expect(body).toContain('Change the background to dark blue');
    expect(body).toContain('https://example.atlassian.net/browse/RT-1');
  });

  it('notes a missing description instead of leaving it blank', () => {
    expect(githubIssueBody(issue('RT-1'))).toContain('(no description in Jira)');
  });
});
