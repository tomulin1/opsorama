import type { BridgeEvent, BridgeReply, BridgeRequest, BridgeState, BridgeUpdate, EditorHistoryEntry, EditorOrigin, EditorSnapshot } from '@opsorama/editor';

/** Connection state shown in the editor's document bar. */
export type BridgeStatus = 'live' | 'reconnecting' | 'replaced' | 'closed';

/**
 * The editor page's side of the local bridge of `opsorama edit`: it receives the scene, answers the bridge's requests
 * (agent operations, changes on disk, captures) and reports the page's own edits. The page is served by the bridge, so
 * every request goes to its own origin.
 */
export interface EditorBridgeLink {
  /** The bridge state at connection: the scene file, its document and revision. */
  readonly initial: BridgeState;
  /** Handles a request and returns the reply; set once by the editor. */
  setRequestHandler(handler: (request: BridgeRequest) => Promise<BridgeReply>): void;
  /** Receives the connection state and file problems. Returns the unsubscribe function. */
  onStatus(listener: (status: BridgeStatus, problem?: { message: string; fix: string }) => void): () => void;
  /** Reports the page's state; calls made while one is on its way are merged, and the latest state is sent after it. */
  report(read: () => Omit<BridgeUpdate, 'connection'>): void;
  close(): void;
}

/** The session token from the address `opsorama edit` opens (`/#token=...`), or null outside the bridge. */
export function bridgeToken(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.hash.slice(1)).get('token');
}

/** Connects to the bridge that served this page and resolves with the link after its `hello`. */
export function connectEditorBridge(token: string): Promise<EditorBridgeLink> {
  return new Promise((resolve, reject) => {
    let connection = '', handler: ((request: BridgeRequest) => Promise<BridgeReply>) | null = null, status: BridgeStatus = 'live';
    const listeners = new Set<(status: BridgeStatus, problem?: { message: string; fix: string }) => void>();
    const setStatus = (next: BridgeStatus, problem?: { message: string; fix: string }) => { if (next !== status || problem) { status = next; for (const listener of listeners) listener(next, problem); } };
    const post = (endpoint: string, body: unknown) => fetch(endpoint, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let sending = false, queued: (() => Omit<BridgeUpdate, 'connection'>) | null = null, lastRead: (() => Omit<BridgeUpdate, 'connection'>) | null = null;
    const flush = async () => {
      if (sending || !queued || status === 'replaced' || status === 'closed') return;
      const read = queued; queued = null; sending = true;
      try { const response = await post('/api/editor/update', { connection, ...read() }); if (response.status === 409) setStatus('replaced'); }
      catch { setStatus('reconnecting'); queued ??= read; }
      finally { sending = false; if (queued) void flush(); }
    };

    const source = new EventSource(`/api/events?role=editor&token=${encodeURIComponent(token)}`);
    let opened = false;
    source.onmessage = message => {
      const event = JSON.parse(message.data as string) as BridgeEvent;
      if (event.type === 'hello') {
        const reconnected = opened; connection = event.connection; setStatus('live');
        if (!opened) {
          opened = true;
          resolve({
            initial: event.state,
            setRequestHandler: value => { handler = value; },
            onStatus: listener => { listeners.add(listener); return () => listeners.delete(listener); },
            report: read => { lastRead = queued = read; void flush(); },
            close: () => { setStatus('closed'); source.close(); },
          });
        }
        // After a reconnect the page still holds the document: report it, so the bridge has the latest.
        if (reconnected && queued === null && lastRead) { queued = lastRead; void flush(); }
        return;
      }
      if (event.type === 'request') {
        const run = handler ?? (async () => ({ ok: false, problems: [{ path: '', rule: 'transaction-object', severity: 'error', message: 'The editor page is still starting.', fix: 'Try again in a moment.' }] }) as BridgeReply);
        void run(event.request).then(reply => post('/api/editor/reply', { id: event.id, reply }));
        return;
      }
      if (event.type === 'replaced') { setStatus('replaced'); source.close(); return; }
      if (event.type === 'file-problem') setStatus(status, { message: event.message, fix: event.fix });
    };
    source.onerror = () => {
      if (!opened) { source.close(); reject(new Error('Cannot reach the editor bridge. Start it with opsorama edit <scene.json> and open the address it prints.')); return; }
      if (status === 'live') setStatus('reconnecting');
    };
  });
}

/** Label and origin of the change between two snapshots, from their undo and redo lists. */
export function describeSnapshotChange(before: EditorSnapshot, after: EditorSnapshot): { label: string; origin: EditorOrigin } {
  const top = (list: readonly EditorHistoryEntry[]) => list[list.length - 1];
  if (after.redo.length > before.redo.length && top(after.redo)) return { label: `Undo ${top(after.redo)!.label}`, origin: top(after.redo)!.origin };
  if (after.redo.length < before.redo.length && after.redo.length + 1 === before.redo.length && top(after.undo)) return { label: `Redo ${top(after.undo)!.label}`, origin: top(after.undo)!.origin };
  const entry = top(after.undo);
  return entry ? { label: entry.label, origin: entry.origin } : { label: 'Edit', origin: 'user' };
}
