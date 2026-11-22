// Jira tools for agent sessions (createJiraTools), served fresh per request by handleJiraMcp in cliRunner.ts, the
// same way ceo.ts's office tools are served. Jira Cloud has no simple-key MCP server to proxy to (Atlassian's own
// remote MCP server needs an interactive OAuth login, which a non-interactive agent session can't do), so this
// talks to the Jira REST API directly with Basic auth (the manager's email + API token), kept in secrets.json and
// never exposed to the agent: only this module ever sees the token.
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

export interface JiraCreds {
  baseUrl: string; // e.g. https://workspace.atlassian.net, no trailing slash
  email: string;
  apiToken: string;
}

interface AdfText {
  type: string;
  text?: string;
  content?: AdfText[];
}

/** Jira's rich-text fields (description, comment body) are Atlassian Document Format; agents only deal in plain text. */
function toAdf(text: string): object {
  return { type: 'doc', version: 1, content: text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) };
}

/** Also used by jiraSync.ts to read a Jira issue's description back out as plain text. */
export function fromAdf(doc: unknown): string {
  const walk = (n: AdfText): string => (n.type === 'text' ? (n.text ?? '') : (n.content ?? []).map(walk).join(n.type === 'paragraph' ? '' : ''));
  if (!doc || typeof doc !== 'object') return '';
  const root = doc as AdfText;
  return (root.content ?? []).map(walk).join('\n');
}

/** Also used by jiraSync.ts to poll a project's issues. */
export async function jiraFetch(creds: JiraCreds, path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const auth = Buffer.from(`${creds.email}:${creds.apiToken}`).toString('base64');
  const res = await fetch(`${creds.baseUrl}/rest/api/3${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json', accept: 'application/json' },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Jira ${res.status}: ${text.slice(0, 500) || res.statusText}`);
  return text ? JSON.parse(text) : {};
}

interface JiraIssueSummary {
  key: string;
  fields: {
    summary: string;
    status?: { name: string };
    issuetype?: { name: string };
    priority?: { name: string };
    assignee?: { displayName: string } | null;
    description?: unknown;
  };
}

function describeIssue(i: JiraIssueSummary): string {
  const f = i.fields;
  return `${i.key} [${f.status?.name ?? '?'}] (${f.issuetype?.name ?? '?'}${f.priority ? `, ${f.priority.name}` : ''}) — ${f.summary} — assignee: ${f.assignee?.displayName ?? 'unassigned'}`;
}

export function createJiraTools(creds: () => JiraCreds | null): { serve(): McpSdkServerConfigWithInstance['instance'] } {
  const run = async (fn: () => Promise<string>) => {
    try {
      return { content: [{ type: 'text' as const, text: await fn() }] };
    } catch (err) {
      return { content: [{ type: 'text' as const, text: `Refused: ${(err as Error).message}` }], isError: true };
    }
  };
  const need = (): JiraCreds => {
    const c = creds();
    if (!c) throw new Error('Jira is not configured on this office.');
    return c;
  };
  const defs = [
    tool(
      'jira_search',
      'Search Jira issues with JQL. One line per match: key, status, type, priority, summary, assignee.',
      {
        jql: z.string().describe('JQL, e.g. project = TB AND status != Done ORDER BY updated DESC'),
        max_results: z.number().int().min(1).max(50).optional().describe('Default 20'),
      },
      (a) =>
        run(async () => {
          const data = (await jiraFetch(need(), '/search/jql', {
            method: 'POST',
            body: { jql: a.jql, maxResults: a.max_results ?? 20, fields: ['summary', 'status', 'issuetype', 'priority', 'assignee'] },
          })) as { issues: JiraIssueSummary[] };
          if (!data.issues.length) return 'No issues matched.';
          return data.issues.map(describeIssue).join('\n');
        }),
    ),
    tool(
      'jira_get_issue',
      'One issue in full: summary, status, type, priority, assignee and description.',
      { key: z.string().describe('Issue key, e.g. TB-123') },
      (a) =>
        run(async () => {
          const i = (await jiraFetch(need(), `/issue/${encodeURIComponent(a.key)}?fields=summary,status,issuetype,priority,assignee,description`)) as JiraIssueSummary;
          const desc = fromAdf(i.fields.description);
          return `${describeIssue(i)}${desc ? `\n\n${desc}` : ''}`;
        }),
    ),
    tool(
      'jira_create_issue',
      'File a new Jira issue. Returns its key.',
      {
        project_key: z.string().describe('Project key, e.g. TB'),
        issue_type: z.string().describe('e.g. Task, Bug, Story'),
        summary: z.string().max(255),
        description: z.string().max(10000).optional(),
      },
      (a) =>
        run(async () => {
          const created = (await jiraFetch(need(), '/issue', {
            method: 'POST',
            body: {
              fields: {
                project: { key: a.project_key },
                issuetype: { name: a.issue_type },
                summary: a.summary,
                ...(a.description ? { description: toAdf(a.description) } : {}),
              },
            },
          })) as { key: string };
          return `Created ${created.key}.`;
        }),
    ),
    tool(
      'jira_add_comment',
      'Add a comment to an issue.',
      { key: z.string().describe('Issue key, e.g. TB-123'), comment: z.string().min(1).max(10000) },
      (a) =>
        run(async () => {
          await jiraFetch(need(), `/issue/${encodeURIComponent(a.key)}/comment`, { method: 'POST', body: { body: toAdf(a.comment) } });
          return `Comment added to ${a.key}.`;
        }),
    ),
    tool(
      'jira_list_transitions',
      "An issue's available status transitions (name and id), to pass to jira_transition_issue.",
      { key: z.string().describe('Issue key, e.g. TB-123') },
      (a) =>
        run(async () => {
          const data = (await jiraFetch(need(), `/issue/${encodeURIComponent(a.key)}/transitions`)) as { transitions: { id: string; name: string }[] };
          if (!data.transitions.length) return 'No transitions available.';
          return data.transitions.map((t) => `${t.name} (id ${t.id})`).join('\n');
        }),
    ),
    tool(
      'jira_transition_issue',
      "Move an issue to another status. Call jira_list_transitions first for the transition's id.",
      { key: z.string().describe('Issue key, e.g. TB-123'), transition_id: z.string().describe('From jira_list_transitions') },
      (a) =>
        run(async () => {
          await jiraFetch(need(), `/issue/${encodeURIComponent(a.key)}/transitions`, { method: 'POST', body: { transition: { id: a.transition_id } } });
          return `${a.key} transitioned.`;
        }),
    ),
  ];
  return { serve: () => createSdkMcpServer({ name: 'jira', version: '1.0.0', tools: defs }).instance };
}
