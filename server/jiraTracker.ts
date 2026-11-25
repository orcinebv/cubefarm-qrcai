// A floor's issues in one Jira project (an IssueTracker, issueTracker.ts). Issue numbers are the number after the
// project key, so RT-123 is the floor's issue 123 and the office's numbering, branches and claims work unchanged.
// "Open" is any status outside Jira's Done category; closing moves the issue along a transition into it.
import { readFileSync } from 'node:fs';
import { fromAdf, toAdf } from './adf.ts';
import type { IssueInfo, JiraView } from '../shared/types.ts';
import { unavailableTracker, type IssueTracker } from './issueTracker.ts';
import { JiraError, jiraCredsFrom, jiraFetch, type JiraCreds } from './jiraTools.ts';

/** One Jira REST call (api/3, path from there); jiraFetch with the manager's credentials, or a fake in tests. */
export type JiraCall = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>;

export interface JiraTransition {
  id: string;
  name: string;
  to?: { name?: string; statusCategory?: { key?: string } };
}

interface RawIssue {
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    labels?: string[];
    created?: string;
    status?: { statusCategory?: { key?: string } };
  };
}

/** How many open issues a floor reads, as for GitHub. */
const LIST_LIMIT = 100;

// ---------- pure helpers ----------

export const issueKey = (project: string, n: number) => `${project}-${n}`;

/** The floor's number for a key in its project; null for another project's key. */
export function keyNumber(project: string, key: string): number | null {
  if (!key.startsWith(`${project}-`)) return null;
  const rest = key.slice(project.length + 1);
  return /^[1-9]\d*$/.test(rest) ? Number(rest) : null;
}

/** The type new issues get: Task, else Story, else the first type that isn't a sub-task. */
export function pickIssueType(types: { id: string; name: string; subtask?: boolean }[]): { id: string } | null {
  const top = types.filter((t) => !t.subtask);
  const t = ['task', 'story'].map((name) => top.find((x) => x.name.toLowerCase() === name)).find(Boolean) ?? top[0];
  return t ? { id: t.id } : null;
}

/** The transition that closes an issue: into the Done category, a "won't do"-like one first when it wasn't planned. */
export function pickCloseTransition(transitions: JiraTransition[], reason: 'completed' | 'not planned'): JiraTransition | null {
  const done = transitions.filter((t) => t.to?.statusCategory?.key === 'done');
  const notPlanned = (t: JiraTransition) => /won'?t|cancel|reject|declin|not planned|abandon/i.test(`${t.name} ${t.to?.name ?? ''}`);
  if (reason === 'not planned') return done.find(notPlanned) ?? done[0] ?? null;
  return done.find((t) => !notPlanned(t)) ?? done[0] ?? null;
}

// "Depends on RT-2" in Jira is "Depends on #2" in the office (shared/issues.ts reads #N): bodies are translated both ways.
const DEPENDS = /\b(depends\s+on|blocked\s+by)(\s*:?\s*)((?:(?:#|[A-Z][A-Z0-9_]*-)\d+(?:\s*(?:,|and|&)\s*)?)+)/gi;

/** A Jira body's dependency statements with the project's keys as #N; other projects' keys are left alone. */
export function depsFromJira(project: string, body: string): string {
  const key = new RegExp(`(?<![A-Za-z0-9_])${project}-(\\d+)`, 'gi');
  return body.replace(DEPENDS, (_, verb: string, sep: string, list: string) => verb + sep + list.replace(key, '#$1'));
}

/** The office's dependency statements (#N) with the project's keys, for Jira. */
export function depsToJira(project: string, body: string): string {
  return body.replace(DEPENDS, (_, verb: string, sep: string, list: string) => verb + sep + list.replace(/#(\d+)/g, `${project}-$1`));
}

/** Jira labels can't hold spaces. */
export const jiraLabel = (label: string) => label.trim().replace(/\s+/g, '-');

export function toIssueInfo(project: string, baseUrl: string, i: RawIssue): IssueInfo | null {
  const number = keyNumber(project, i.key);
  if (number == null) return null;
  return {
    number,
    title: i.fields.summary ?? '',
    body: depsFromJira(project, fromAdf(i.fields.description)),
    url: `${baseUrl}/browse/${i.key}`,
    labels: i.fields.labels ?? [],
    createdAt: i.fields.created ? new Date(i.fields.created).toISOString() : '',
  };
}

// ---------- the tracker ----------

/** Issue types per project, looked up once: a floor files issues often. */
const typeCache = new Map<string, { id: string }>();

export function jiraTracker(call: JiraCall, opts: { baseUrl: string; project: string }): IssueTracker {
  const { baseUrl, project } = opts;
  const path = (n: number, rest = '') => `/issue/${encodeURIComponent(issueKey(project, n))}${rest}`;

  const issueType = async () => {
    const cacheKey = `${baseUrl} ${project}`;
    const cached = typeCache.get(cacheKey);
    if (cached) return cached;
    const data = (await call(`/issue/createmeta/${encodeURIComponent(project)}/issuetypes`)) as {
      issueTypes?: { id: string; name: string; subtask?: boolean }[];
      values?: { id: string; name: string; subtask?: boolean }[];
    };
    const t = pickIssueType(data.issueTypes ?? data.values ?? []);
    if (!t) throw new Error(`Jira project ${project} has no issue type to file issues as`);
    typeCache.set(cacheKey, t);
    return t;
  };

  return {
    async listIssues() {
      const data = (await call('/search/jql', {
        method: 'POST',
        body: {
          jql: `project = "${project}" AND statusCategory != Done ORDER BY created DESC`,
          maxResults: LIST_LIMIT,
          fields: ['summary', 'description', 'labels', 'created'],
        },
      })) as { issues?: RawIssue[] };
      return (data.issues ?? [])
        .map((i) => toIssueInfo(project, baseUrl, i))
        .filter((i): i is IssueInfo => i !== null)
        .sort((a, b) => a.number - b.number);
    },

    async createIssue(title, body, labels) {
      const created = (await call('/issue', {
        method: 'POST',
        body: {
          fields: {
            project: { key: project },
            issuetype: await issueType(),
            summary: title,
            ...(body.trim() ? { description: toAdf(depsToJira(project, body)) } : {}),
            ...(labels?.length ? { labels: labels.map(jiraLabel) } : {}),
          },
        },
      })) as { key: string };
      const n = keyNumber(project, created.key);
      if (n == null) throw new Error(`Jira filed ${created.key}, outside project ${project}`);
      return n;
    },

    async issueState(n) {
      try {
        const i = (await call(path(n, '?fields=status'))) as RawIssue;
        if (keyNumber(project, i.key) !== n) return null; // moved to another project: no longer this floor's
        return i.fields.status?.statusCategory?.key === 'done' ? 'CLOSED' : 'OPEN';
      } catch (err) {
        if (err instanceof JiraError && err.status === 404) return null;
        throw err;
      }
    },

    async editIssue(n, edit) {
      const labels = [...(edit.addLabels ?? []).map((l) => ({ add: jiraLabel(l) })), ...(edit.removeLabels ?? []).map((l) => ({ remove: jiraLabel(l) }))];
      if (edit.body === undefined && !labels.length) return;
      await call(path(n), {
        method: 'PUT',
        body: {
          ...(edit.body !== undefined ? { fields: { description: toAdf(depsToJira(project, edit.body)) } } : {}),
          ...(labels.length ? { update: { labels } } : {}),
        },
      });
    },

    async closeIssue(n, comment, reason = 'completed') {
      const { transitions } = (await call(path(n, '/transitions'))) as { transitions?: JiraTransition[] };
      const t = pickCloseTransition(transitions ?? [], reason);
      if (!t) throw new Error(`${issueKey(project, n)} has no transition to a Done status from where it is now`);
      if (comment.trim()) await call(path(n, '/comment'), { method: 'POST', body: { body: toAdf(comment) } });
      await call(path(n, '/transitions'), { method: 'POST', body: { transition: { id: t.id } } });
    },

    async issueDetails(n) {
      const i = (await call(path(n, '?fields=summary,description,created'))) as RawIssue;
      return {
        title: i.fields.summary ?? '',
        body: depsFromJira(project, fromAdf(i.fields.description)),
        ...(i.fields.created ? { createdAt: new Date(i.fields.created).toISOString() } : {}),
      };
    },
  };
}

/** A Jira project's tracker with the manager's credentials. */
export function jiraTrackerWith(creds: JiraCreds, project: string): IssueTracker {
  return jiraTracker((p, init) => jiraFetch(creds, p, init), { baseUrl: creds.baseUrl, project });
}

// ---------- the office's Jira ----------

/** Jira for the office (Backend.jira): a floor's project as a tracker, and checking credentials. The demo fakes it. */
export interface JiraBackend {
  /** A Jira project's issues, with the credentials saved now (calls fail with a message while there are none). */
  tracker(project: string): IssueTracker;
  /** Throws a message for the manager when these credentials don't sign in. */
  check(creds: JiraCreds): Promise<void>;
}

/** Jira with the manager's credentials from `secretsFile`, read fresh for each tracker (they can change). */
export function realJira(secretsFile: string): JiraBackend {
  return {
    tracker(project) {
      let s: Record<string, unknown> = {};
      try {
        s = JSON.parse(readFileSync(secretsFile, 'utf8')) as Record<string, unknown>;
      } catch {
        // no secrets yet
      }
      const creds = jiraCredsFrom(s);
      return creds ? jiraTrackerWith(creds, project) : unavailableTracker('Jira is not set up: add your Jira site, email and API token in Settings → Jira');
    },
    async check(creds) {
      try {
        await jiraFetch(creds, '/myself');
      } catch (err) {
        if (err instanceof JiraError && (err.status === 401 || err.status === 403)) throw new Error('Jira did not accept that email and API token');
        throw new Error(`Could not reach Jira at ${creds.baseUrl}: ${(err as Error).message}`);
      }
    },
  };
}

/** A Jira site's address as typed by the manager (with or without https://, any path) as its origin; null when it isn't one. */
export function jiraSiteUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    if (!url.hostname.includes('.') && !local) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** What the office shows of its Jira account: the site and email, never the token. */
export function jiraViewOf(secrets: Record<string, unknown>): JiraView {
  const c = jiraCredsFrom(secrets);
  return { configured: !!c, baseUrl: c?.baseUrl ?? '', email: c?.email ?? '' };
}
