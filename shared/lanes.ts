// The office's five Kanban lanes, and on a Jira floor which of the project's statuses each one stands for: the lane
// shows that status's name, and the office moves issues into it as work goes along (server/jiraTracker.ts).
import type { IssueTrackerConfig } from './types.ts';

export type Lane = 'backlog' | 'progress' | 'qa' | 'ready' | 'merged';

export const LANES: Lane[] = ['backlog', 'progress', 'qa', 'ready', 'merged'];

const ICONS: Record<Lane, string> = { backlog: '📋', progress: '🔨', qa: '🔍', ready: '✅', merged: '🎉' };
export const OFFICE_LANE_NAMES: Record<Lane, string> = { backlog: 'Backlog', progress: 'In progress', qa: 'In QA', ready: 'Ready to merge', merged: 'Merged' };

/** A status in a Jira project's workflow, with Jira's category for it. */
export interface JiraStatus {
  name: string;
  category: 'new' | 'indeterminate' | 'done';
}

/** Lane → Jira status name. A lane that isn't in it keeps the office's own name; '' says so explicitly. */
export type LaneMap = Partial<Record<Lane, string>>;

export const REVIEW_LIKE = /review|\bqa\b|test|verif/i;
const NOT_PLANNED = /won'?t|cancel|reject|declin|not planned|abandon|duplicate/i;

/** The statuses lanes stand for when the manager hasn't picked: matched by Jira's categories and names. */
export function defaultLanes(statuses: JiraStatus[]): LaneMap {
  const of = (c: JiraStatus['category']) => statuses.filter((s) => s.category === c);
  /** The first status matching the earliest of `res`, else the first one. */
  const prefer = (list: JiraStatus[], ...res: RegExp[]) => (res.map((re) => list.find((s) => re.test(s.name))).find(Boolean) ?? list[0])?.name;
  const working = of('indeterminate');
  const build = working.filter((s) => !REVIEW_LIKE.test(s.name));
  const out: LaneMap = {
    backlog: prefer(of('new'), /to ?do/i, /backlog/i, /open/i),
    progress: prefer(build, /progress/i),
    qa: working.find((s) => REVIEW_LIKE.test(s.name))?.name,
    merged: prefer(
      of('done').filter((s) => !NOT_PLANNED.test(s.name)),
      /done/i,
      /closed|resolved/i,
    ),
  };
  for (const lane of LANES) if (!out[lane]) delete out[lane];
  return out;
}

/** The lanes' statuses on a floor: its own picks over the defaults; none on a GitHub floor. Lanes kept as the office's are left out. */
export function effectiveLanes(tracker: IssueTrackerConfig | undefined, statuses: JiraStatus[] | undefined): LaneMap {
  if (tracker?.kind !== 'jira') return {};
  const known = new Set((statuses ?? []).map((s) => s.name.toLowerCase()));
  const out: LaneMap = { ...defaultLanes(statuses ?? []) };
  for (const lane of LANES) {
    const pick = tracker.lanes?.[lane];
    if (pick === undefined) continue;
    // A picked status the workflow no longer has (renamed, removed) falls back to the default.
    if (pick && (!statuses?.length || known.has(pick.toLowerCase()))) out[lane] = pick;
    else if (!pick) delete out[lane];
  }
  return out;
}

/** A lane's heading: its icon and its Jira status on a Jira floor, else the office's name. */
export function laneTitle(lane: Lane, lanes: LaneMap = {}): string {
  return `${ICONS[lane]} ${lanes[lane] || OFFICE_LANE_NAMES[lane]}`;
}

/** A request's lane picks, checked: only known lanes, short names. Throws a message for the manager. */
export function cleanLanes(raw: unknown): LaneMap | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Lanes are a lane → Jira status list');
  const out: LaneMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!LANES.includes(k as Lane)) throw new Error(`"${k}" is not one of the office's lanes`);
    if (typeof v !== 'string' || v.trim().length > 80) throw new Error(`The ${OFFICE_LANE_NAMES[k as Lane]} lane needs a Jira status name`);
    out[k as Lane] = v.trim();
  }
  return out;
}
