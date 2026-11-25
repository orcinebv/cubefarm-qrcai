// Where a floor's issues live (GitHub's issues or a Jira project), in its card on the Floors tab, and the office's
// Jira account (site, email, write-only API token) on the Settings tab.
import { useId, useState } from 'react';
import { api } from '../api';
import { useStore } from '../store';
import type { RepoView } from '../../../shared/types';
import { confirmDialog } from './Confirm';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A floor's issue source. Switching is refused while the floor is busy: the error says what to do first. */
export function FloorTracker({ repo }: { repo: RepoView }) {
  const jira = useStore((s) => s.jira);
  const demo = useStore((s) => s.demo);
  const current = repo.tracker ?? { kind: 'github' };
  const [kind, setKind] = useState<'github' | 'jira'>(current.kind);
  const [project, setProject] = useState(current.kind === 'jira' ? current.project : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const changed = kind !== current.kind || (kind === 'jira' && project.trim().toUpperCase() !== (current.kind === 'jira' ? current.project : ''));
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.setTracker(repo.id, kind === 'jira' ? { kind, project: project.trim().toUpperCase() } : { kind });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="row wrap"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) void save();
      }}
    >
      <span className="muted small">📋 Issues from</span>
      <select value={kind} onChange={(e) => setKind(e.target.value as 'github' | 'jira')} aria-label={`Floor ${repo.floor}'s issues come from`}>
        <option value="github">GitHub issues</option>
        <option value="jira">a Jira project</option>
      </select>
      {kind === 'jira' && (
        <input
          className="tracker-project"
          value={project}
          onChange={(e) => setProject(e.target.value)}
          placeholder="Project key, e.g. RT"
          aria-label="Jira project key"
          spellCheck={false}
          autoComplete="off"
          maxLength={10}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
        />
      )}
      {changed && (
        <button className="btn btn-small btn-good" disabled={busy || (kind === 'jira' && !project.trim())}>
          {busy ? 'Checking…' : 'Switch'}
        </button>
      )}
      {kind === 'jira' && !jira.configured && !demo && <span className="muted small">Set up Jira in Settings first.</span>}
      {error && (
        <div id={errorId} className="term-error small" role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

/** Settings → Jira: the account floors on a Jira project use. Jira checks it before it is saved. */
export function JiraSettings() {
  const jira = useStore((s) => s.jira);
  const [editing, setEditing] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [email, setEmail] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const send = async (body: Parameters<typeof api.setJira>[0]) => {
    setBusy(true);
    setError('');
    try {
      await api.setJira(body);
      setApiToken(''); // the token is never kept or shown again once it's saved
      setEditing(false);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card notify-settings">
      <h3>📋 Jira</h3>
      <p className="muted small">A floor can take its issues from a Jira project instead of GitHub (on the Floors tab). Code and pull requests stay on GitHub.</p>
      {jira.configured && !editing ? (
        <div className="row wrap">
          <span className="grow small">
            🔑 <b>{jira.baseUrl}</b> as {jira.email}
          </span>
          <button
            className="btn btn-small"
            onClick={() => {
              setBaseUrl(jira.baseUrl);
              setEmail(jira.email);
              setEditing(true);
            }}
          >
            Change
          </button>
          <button
            className="btn btn-small btn-ghost"
            disabled={busy}
            onClick={() =>
              void confirmDialog({ tone: 'danger', title: 'Remove the Jira account?', body: 'Its API token is deleted from this PC. Floors on a Jira project stop syncing until you add it again.', confirm: 'Remove' }).then(
                (ok) => {
                  if (ok) void send({ remove: true });
                },
              )
            }
          >
            Remove
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send({ baseUrl, email, apiToken });
          }}
        >
          <label className="field">
            <span>Jira site</span>
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://your-company.atlassian.net" spellCheck={false} autoComplete="off" />
          </label>
          <label className="field">
            <span>Email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </label>
          <label className="field">
            <span>API token (id.atlassian.com → Security → API tokens)</span>
            <input
              type="password"
              value={apiToken}
              onChange={(e) => setApiToken(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
            />
          </label>
          {error && (
            <div id={errorId} className="term-error small" role="alert">
              {error}
            </div>
          )}
          <div className="row">
            <button className="btn btn-small btn-good" disabled={busy || !baseUrl.trim() || !email.trim() || !apiToken.trim()}>
              {busy ? 'Checking…' : 'Save'}
            </button>
            {editing && (
              <button type="button" className="btn btn-small btn-ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
