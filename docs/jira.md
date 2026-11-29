# Issues from Jira

A floor takes its issues from GitHub by default. You can switch any floor to a **Jira project** instead. Its code,
branches, pull requests, checks and merges stay on GitHub. Only the issues come from Jira. Floors on GitHub and floors
on Jira can run side by side in one office.

## Setting it up

1. Create an API token at [id.atlassian.com](https://id.atlassian.com) → **Security → API tokens**.
2. In the manager's console → **Settings → 📋 Jira**, enter your site (`your-company.atlassian.net`), your email and
   the token. Jira checks them before they are saved. The token is kept in `secrets.json` in the office's home folder
   and never goes to the browser or to agents.
3. On the **Floors** tab, set the floor's **📋 Issues from** to **a Jira project**, type the project key (`RT`) and press
   **Switch**.

A floor can only switch while it is quiet:

- No agent on it may be working. **Pause floor** stops them.
- No open pull request may be for one of its issues. Merge or close those first.

The office checks that it can read the project before it switches.

The office uses one Jira account for every floor. In the demo (`--demo`), a made-up Jira accepts any account, and every
project starts with four issues.

## How a Jira floor works

- **Issues and numbers.** The project's open issues are the floor's backlog. Open means any status outside Jira's
  **Done** category. Issue `RT-12` is the floor's issue 12: its branch is `swarm/issue-12-<agent>`, and everywhere in
  the office it shows as `RT-12`. Issues filed in the office (the Kanban, the CEO) are created in the project as a
  Task. If the project has no Task type, they become a Story or the first other type it has.
- **Pull requests.** An agent titles its PR `RT-12: …` and writes `Resolves RT-12` in the body, never `Closes #12`,
  which would close an unrelated GitHub issue. A PR belongs to an issue when the key is in its title or branch name, or
  when its branch is the office's own `swarm/issue-12-…`. GitHub's own issue links don't count on a Jira floor.
- **Lanes and status.** The Kanban's lanes stand for statuses in the project's workflow and carry their names:
  Backlog for To Do, In progress for In Progress, In QA for a review status (In Review, or one named like review, QA
  or test), Merged for Done. Ready to merge keeps the office's name unless you pick a status for it. The office
  matches them by name; to pick others, open **🗂 Lanes follow Jira's statuses** under the floor's **Issues from** and
  press **Save lanes** (this works while agents are busy). When an agent starts an issue, the office moves it into the
  In progress lane's status; when its PR goes to QA, into In QA's; when QA passes, into Ready to merge's (only if you
  picked one); when it merges, into Merged's. A lane without a status skips that move. The office never moves an
  issue back or out of Done, and a failed move is logged while the work goes on. The office reads the workflow's
  statuses again every half hour.
- **Closing.** When a PR merges, the office moves its issue to Done with a comment linking the PR. That happens whether
  the office merged it or someone did on GitHub. Closing an issue as not planned (the console's **Close**, the CEO)
  picks a "Won't Do"-like transition when the workflow has one.
- **Dependencies.** Write `Depends on RT-2` in the description. The office reads it the same way it reads
  `Depends on #2` on GitHub.
- **Switching back and forth.** Pull requests made before a switch belong to the old tracker, so they claim and close
  none of the new tracker's issues.

## Limits

- A transition into Done that requires a field, such as a resolution screen, fails. The office then leaves the issue
  open and logs why. Set the field's default in the workflow, or close the issue yourself.
- The office reads the newest 100 open issues of a project.
- The older `jiraProjectFloors` mirror in `secrets.json`, which copied Jira issues into a floor's GitHub issues, is
  gone: switch that floor to its Jira project instead. The setting is ignored if it is still there.
