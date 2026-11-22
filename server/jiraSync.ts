// Keeps GitHub issues in sync with Jira: polled from swarm.ts (JIRA_POLL_INTERVAL_MS), checks each Jira project
// mapped to a floor (secrets.json's jiraProjectFloors, e.g. { "RT": "orcinebv/requirements-tool" }) for open issues
// and reports the ones not filed yet, so a manager who plans work in Jira doesn't also have to open GitHub. Read-only
// on the Jira side: this never writes back to Jira (an agent can, through its own jira_* tools, once given the task).
import fs from 'node:fs/promises';
import path from 'node:path';
import { readSecrets } from './secrets.ts';
import { fromAdf, jiraFetch, type JiraCreds } from './jiraTools.ts';

export interface JiraLiteIssue {
  key: string;
  summary: string;
  description: string;
  url: string;
}

function creds(s: Record<string, unknown>): JiraCreds | null {
  const baseUrl = s.jiraBaseUrl;
  const email = s.jiraEmail;
  const apiToken = s.jiraApiToken;
  if (typeof baseUrl !== 'string' || !baseUrl || typeof email !== 'string' || !email || typeof apiToken !== 'string' || !apiToken) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ''), email, apiToken };
}

/** secrets.json's jiraProjectFloors: Jira project key -> floor's repo id ("owner/name"). */
function projectFloors(s: Record<string, unknown>): Record<string, string> {
  const m = s.jiraProjectFloors;
  return m && typeof m === 'object' && !Array.isArray(m) ? (m as Record<string, string>) : {};
}

/** Which of a project's open Jira issues still need filing, given the ones already synced. */
export function unsynced(issues: JiraLiteIssue[], synced: ReadonlySet<string>): JiraLiteIssue[] {
  return issues.filter((i) => !synced.has(i.key));
}

export function githubIssueBody(i: JiraLiteIssue): string {
  return `${i.description || '(no description in Jira)'}\n\nFiled from Jira: ${i.url}`;
}

export class JiraSync {
  private synced: Set<string> | null = null;

  constructor(private readonly deps: { secretsFile: string; stateFile: string; log?: (msg: string) => void }) {}

  private async loadSynced(): Promise<Set<string>> {
    if (!this.synced) {
      try {
        const raw = JSON.parse(await fs.readFile(this.deps.stateFile, 'utf8')) as { synced?: string[] };
        this.synced = new Set(raw.synced ?? []);
      } catch {
        this.synced = new Set();
      }
    }
    return this.synced;
  }

  private async saveSynced() {
    if (!this.synced) return;
    await fs.mkdir(path.dirname(this.deps.stateFile), { recursive: true });
    const tmp = `${this.deps.stateFile}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ synced: [...this.synced] }, null, 2));
    await fs.rename(tmp, this.deps.stateFile);
  }

  /** Open issues not yet filed, one group per mapped floor; empty when Jira isn't configured or nothing's new. */
  async pending(): Promise<{ repoId: string; issues: JiraLiteIssue[] }[]> {
    const s = await readSecrets(this.deps.secretsFile);
    const c = creds(s);
    const floors = projectFloors(s);
    if (!c || !Object.keys(floors).length) return [];
    const synced = await this.loadSynced();
    const out: { repoId: string; issues: JiraLiteIssue[] }[] = [];
    for (const [projectKey, repoId] of Object.entries(floors)) {
      try {
        const data = (await jiraFetch(c, '/search/jql', {
          method: 'POST',
          body: { jql: `project = "${projectKey}" AND statusCategory != Done ORDER BY created ASC`, maxResults: 50, fields: ['summary', 'description'] },
        })) as { issues: { key: string; fields: { summary: string; description: unknown } }[] };
        const issues = unsynced(
          data.issues.map((i) => ({ key: i.key, summary: i.fields.summary, description: fromAdf(i.fields.description), url: `${c.baseUrl}/browse/${i.key}` })),
          synced,
        );
        if (issues.length) out.push({ repoId, issues });
      } catch (err) {
        this.deps.log?.(`Jira poll failed for project ${projectKey}: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /** Mark an issue as filed, so the next poll doesn't file it again. */
  async markSynced(key: string) {
    (await this.loadSynced()).add(key);
    await this.saveSynced();
  }
}
