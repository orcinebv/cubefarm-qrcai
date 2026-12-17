// The demo's Jira: an in-memory site answering the REST calls jiraTracker.ts makes, so a demo floor on Jira runs the
// real tracker code with no account. Every project exists; a project starts with a few made-up issues.
import { toAdf } from './adf.ts';
import { jiraTracker, type JiraBackend, type JiraCall, type JiraTransition } from './jiraTracker.ts';
import { JiraError } from './jiraTools.ts';

export const DEMO_JIRA_URL = 'https://demo-co.atlassian.net';

interface FakeIssue {
  key: string;
  summary: string;
  description: unknown;
  labels: string[];
  created: string;
  done: boolean;
  /** Its status's name; To Do while it hasn't moved. */
  status: string;
  comments: unknown[];
}

const SEED = [
  ['Add a dark mode toggle to the header', 'Users want a dark theme.\n\nRemember the choice per browser.'],
  ['Show an empty state when there are no items', 'A friendly message and a button to add the first one.'],
  ['Keyboard shortcut to add an item', 'Press N to focus the new item field.'],
  ['Sort items by due date', 'Depends on {key}-2'],
];

/** The parts of request bodies the fake reads. */
interface RequestBody {
  jql?: string;
  maxResults?: number;
  fields?: { project?: { key?: string }; summary?: string; description?: unknown; labels?: string[] };
  transition?: { id?: string };
  body?: unknown;
  update?: { labels?: { add?: string; remove?: string }[] };
}

const TRANSITIONS: JiraTransition[] = [
  { id: '1', name: 'Back to do', to: { name: 'To Do', statusCategory: { key: 'new' } } },
  { id: '11', name: 'Start progress', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
  { id: '41', name: 'Ready for review', to: { name: 'In Review', statusCategory: { key: 'indeterminate' } } },
  { id: '21', name: "Won't Do", to: { name: "Won't Do", statusCategory: { key: 'done' } } },
  { id: '31', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } },
];

/** A fresh fake Jira site: its REST calls, and (for tests) its issues. */
export function fakeJiraSite(now = () => Date.now()) {
  const projects = new Map<string, FakeIssue[]>();
  const project = (key: string) => {
    let list = projects.get(key);
    if (!list) {
      list = SEED.map(([summary, body], i) => ({
        key: `${key}-${i + 1}`,
        summary,
        description: toAdf(body.replace('{key}', key)),
        labels: [],
        created: new Date(now() - (SEED.length - i) * 3_600_000).toISOString(),
        done: false,
        status: 'To Do',
        comments: [],
      }));
      projects.set(key, list);
    }
    return list;
  };
  const issue = (key: string) => {
    const issue = project(key.replace(/-\d+$/, '')).find((i) => i.key === key);
    if (!issue) throw new JiraError(404, `Jira 404: issue ${key} does not exist`);
    return issue;
  };
  const view = (i: FakeIssue) => ({
    key: i.key,
    fields: {
      summary: i.summary,
      description: i.description,
      labels: i.labels,
      created: i.created,
      status: { name: i.status, statusCategory: { key: TRANSITIONS.find((t) => t.to?.name === i.status)?.to?.statusCategory?.key ?? 'new' } },
    },
  });

  const call: JiraCall = async (path, init = {}) => {
    const method = init.method ?? 'GET';
    const body = (init.body ?? {}) as RequestBody;
    if (method === 'GET' && path === '/myself') return { displayName: 'Demo Manager' };
    if (method === 'POST' && path === '/search/jql') {
      const key = /project = "([A-Z0-9_]+)"/.exec(String(body.jql))?.[1] ?? '';
      return { issues: project(key).filter((i) => !i.done).slice(-Number(body.maxResults ?? 100)).reverse().map(view) };
    }
    let m = /^\/project\/([A-Z0-9_]+)\/statuses$/.exec(path);
    if (m && method === 'GET') {
      const statuses = [...new Set(TRANSITIONS.map((t) => t.to?.name))].map((name) => ({ name, statusCategory: TRANSITIONS.find((t) => t.to?.name === name)?.to?.statusCategory }));
      return [{ name: 'Task', statuses }];
    }
    m = /^\/issue\/createmeta\/([A-Z0-9_]+)\/issuetypes$/.exec(path);
    if (m && method === 'GET') return { issueTypes: [{ id: '10001', name: 'Task' }, { id: '10002', name: 'Bug' }, { id: '10003', name: 'Sub-task', subtask: true }] };
    if (method === 'POST' && path === '/issue') {
      const projectKey = String(body.fields?.project?.key);
      const list = project(projectKey);
      const created: FakeIssue = {
        key: `${projectKey}-${list.length + 1}`,
        summary: String(body.fields?.summary ?? ''),
        description: body.fields?.description ?? null,
        labels: body.fields?.labels ?? [],
        created: new Date(now()).toISOString(),
        done: false,
        status: 'To Do',
        comments: [],
      };
      list.push(created);
      return { id: String(list.length), key: created.key };
    }
    m = /^\/issue\/([A-Z0-9_]+-\d+)(\/transitions|\/comment)?(\?.*)?$/.exec(path);
    if (m) {
      const i = issue(decodeURIComponent(m[1]));
      if (m[2] === '/transitions') {
        if (method === 'GET') return { transitions: i.done ? [] : TRANSITIONS.filter((t) => t.to?.name !== i.status) };
        const t = TRANSITIONS.find((x) => x.id === body.transition?.id);
        if (!t) throw new JiraError(400, 'Jira 400: no such transition');
        i.done = t.to?.statusCategory?.key === 'done';
        i.status = t.to?.name ?? i.status;
        return {};
      }
      if (m[2] === '/comment') {
        i.comments.push(body.body);
        return {};
      }
      if (method === 'PUT') {
        if (body.fields?.description !== undefined) i.description = body.fields.description;
        for (const op of body.update?.labels ?? []) {
          if (op.add && !i.labels.includes(op.add)) i.labels.push(op.add);
          if (op.remove) i.labels = i.labels.filter((l) => l !== op.remove);
        }
        return {};
      }
      return view(i);
    }
    throw new JiraError(404, `Jira 404: ${method} ${path}`);
  };
  return { call, projects };
}

/** The demo backend's Jira: one fake site for the office, any credentials accepted. */
export function demoJira(site = fakeJiraSite()): JiraBackend {
  return {
    tracker: (project, lanes) => jiraTracker(site.call, { baseUrl: DEMO_JIRA_URL, project, lanes }),
    check: async () => undefined,
  };
}
