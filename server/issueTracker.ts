// Where a floor's issues live. The swarm reads and writes issues only through an IssueTracker, so a floor's issues
// can come from somewhere other than GitHub while its code, pull requests, checks and merges stay on GitHub.
// Issues are numbered per floor: GitHub's issue number, or (for a tracker keyed like "RT-123") the number after the key.
import type { IssueInfo, IssueTrackerConfig, PullInfo } from '../shared/types.ts';
import { cleanLanes, type JiraStatus, type Lane, type LaneMap } from '../shared/lanes.ts';
import type { Backend } from './backend.ts';

/** One floor's issues. */
export interface IssueTracker {
  listIssues(): Promise<IssueInfo[]>;
  createIssue(title: string, body: string, labels?: string[]): Promise<number>;
  /** OPEN or CLOSED; null when there is no such issue. */
  issueState(number: number): Promise<'OPEN' | 'CLOSED' | null>;
  editIssue(number: number, edit: { body?: string; addLabels?: string[]; removeLabels?: string[] }): Promise<void>;
  /** Close an issue with a comment, as completed unless `reason` says not planned. */
  closeIssue(number: number, comment: string, reason?: 'completed' | 'not planned'): Promise<void>;
  /** createdAt: when it was filed (absent when the tracker no longer knows). */
  issueDetails(number: number): Promise<{ title: string; body: string; createdAt?: string }>;
  /** Show the office's work on the issue in the tracker's own status (a Jira workflow); a no-op where there's none. */
  moveIssue(number: number, stage: IssueStage): Promise<void>;
  /** The workflow's statuses, for the Kanban's lanes; none where there's no workflow. */
  statuses(): Promise<JiraStatus[]>;
}

/** Where the office's work on an issue is: an agent building it, its PR in QA, or QA passed and waiting to merge. */
export type IssueStage = Extract<Lane, 'progress' | 'qa' | 'ready'>;

export type IssueBackend = Pick<Backend, 'listIssues' | 'createIssue' | 'issueState' | 'editIssue' | 'closeIssue' | 'issueDetails' | 'jira'>;

/** A tracker every call of which fails with `message` (say, Jira isn't set up), so the floor's sync shows why. */
export function unavailableTracker(message: string): IssueTracker {
  const fail = () => Promise.reject(new Error(message));
  return { listIssues: fail, createIssue: fail, issueState: fail, editIssue: fail, closeIssue: fail, issueDetails: fail, moveIssue: fail, statuses: fail };
}

/** A floor's GitHub issues, through the backend (real GitHub, or the demo's fake one). */
export function githubTracker(backend: IssueBackend, fullName: string): IssueTracker {
  return {
    listIssues: () => backend.listIssues(fullName),
    createIssue: (title, body, labels) => backend.createIssue(fullName, title, body, labels),
    issueState: (number) => backend.issueState(fullName, number),
    editIssue: (number, edit) => backend.editIssue(fullName, number, edit),
    closeIssue: (number, comment, reason) => backend.closeIssue(fullName, number, comment, reason),
    issueDetails: (number) => backend.issueDetails(fullName, number),
    moveIssue: async () => undefined, // GitHub issues are only open or closed: the PR shows the rest
    statuses: async () => [],
  };
}

/** The tracker a floor uses: its own setting, GitHub's issues when it has none. `lanes`: the statuses a Jira floor moves issues into. */
export function trackerFor(backend: IssueBackend, repo: { fullName: string; tracker?: IssueTrackerConfig }, lanes?: LaneMap): IssueTracker {
  return repo.tracker?.kind === 'jira' ? backend.jira.tracker(repo.tracker.project, lanes) : githubTracker(backend, repo.fullName);
}

/** A Jira project key as Jira makes them: a capital letter, then capitals, digits or underscores. */
export const JIRA_PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,9}$/;

/** A tracker setting from a request body; throws a message for the manager when it isn't one. */
export function parseTrackerConfig(body: unknown): IssueTrackerConfig {
  const b = (body ?? {}) as { kind?: unknown; project?: unknown; lanes?: unknown };
  if (b.kind === 'github') return { kind: 'github' };
  if (b.kind !== 'jira') throw new Error('Choose GitHub or Jira for the floor\'s issues');
  const project = typeof b.project === 'string' ? b.project.trim().toUpperCase() : '';
  if (!JIRA_PROJECT_KEY.test(project)) throw new Error('A Jira project key is letters and digits starting with a letter, like RT or WEB2');
  const lanes = cleanLanes(b.lanes);
  return lanes && Object.keys(lanes).length ? { kind: 'jira', project, lanes } : { kind: 'jira', project };
}

// ---------- pull requests ----------

/** The numbers of `project`'s keys in some text: "RT-12: Add export" and "feature/rt-12-export" both name 12. */
export function jiraKeysIn(project: string, text: string): number[] {
  const re = new RegExp(`(?<![A-Za-z0-9_])${project}-([1-9]\\d*)(?![A-Za-z0-9])`, 'gi');
  return [...new Set([...text.matchAll(re)].map((m) => Number(m[1])))];
}

/**
 * A pull request as the floor's tracker sees it. GitHub's closing links ("Closes #N") name GitHub issues, so on a Jira
 * floor a PR resolves the project's keys in its title or branch instead (plus its swarm/issue-<n> branch's, as anywhere).
 * PRs numbered up to `fromPr` were made before the floor last switched trackers and resolve none of its issues.
 */
export function linkPull<P extends Pick<PullInfo, 'number' | 'title' | 'headRefName' | 'closesIssues'> & { otherTracker?: true }>(
  pr: P,
  tracker: IssueTrackerConfig,
  fromPr?: number,
): P {
  if (fromPr !== undefined && pr.number <= fromPr) return { ...pr, closesIssues: [], otherTracker: true };
  if (tracker.kind !== 'jira') return pr;
  return { ...pr, closesIssues: jiraKeysIn(tracker.project, `${pr.title} ${pr.headRefName}`) };
}

/** An issue named by the CEO or the manager (12, "#12", "RT-12") as the floor's number; throws when a key is another project's. */
export function issueNumberOf(id: number | string, tracker: IssueTrackerConfig): number {
  if (typeof id === 'number') return id;
  const m = /^(?:#|([A-Za-z][A-Za-z0-9_]*)-)?([1-9]\d*)$/.exec(id.trim());
  if (!m) throw new Error(`"${id}" is not an issue: give its number, or its key on a Jira floor (RT-12)`);
  const project = m[1]?.toUpperCase();
  if (project && (tracker.kind !== 'jira' || project !== tracker.project)) {
    throw new Error(`${id.trim()} is not one of this floor's issues: they are ${tracker.kind === 'jira' ? `${tracker.project}-N` : '#N on GitHub'}`);
  }
  return Number(m[2]);
}
