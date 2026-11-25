// How the client names an agent's issue: "#12", or "RT-12" when their floor takes its issues from Jira project RT
// (the server says so in AgentView.issueRef; cards get theirs from kanbanFor).

/** The issue an agent is on, as their floor names it; null without one. */
export function agentIssue(a: { issueNumber: number | null; issueRef?: string }): string | null {
  return a.issueNumber == null ? null : (a.issueRef ?? `#${a.issueNumber}`);
}
