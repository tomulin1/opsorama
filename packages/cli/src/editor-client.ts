import fs from 'node:fs';
import path from 'node:path';
import type { BridgeApplyRequest, BridgeApplyResult, BridgeEvent, BridgeState } from '@opsorama/editor';

/**
 * Where `opsorama edit` writes how to reach it, relative to the directory it runs in. `opsorama editor` commands look for
 * this file in the working directory and its parents. It holds the session token: keep `.opsorama/` out of version control.
 */
export const CONNECTION_FILE = path.join('.opsorama', 'editor.json');

/** Contents of the connection file. */
export interface EditorConnection { protocol: number; url: string; token: string; file: string; pid: number; startedAt: string }

/** Writes the connection file (readable by its owner only) and returns its path. */
export function writeConnection(directory: string, connection: EditorConnection): string {
  const target = path.join(path.resolve(directory), CONNECTION_FILE);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(connection, null, 2)}\n`, { mode: 0o600 });
  return target;
}

/** Removes the connection file when it still belongs to the bridge with `token`. */
export function removeConnection(file: string, token: string) {
  try { if ((JSON.parse(fs.readFileSync(file, 'utf8')) as EditorConnection).token === token) fs.rmSync(file); } catch { /* already gone */ }
}

/** Finds the connection of the nearest running `opsorama edit`, from `directory` up to the file system root. */
export function findConnection(directory = process.cwd()): EditorConnection {
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    const candidate = path.join(current, CONNECTION_FILE);
    if (fs.existsSync(candidate)) {
      try { return JSON.parse(fs.readFileSync(candidate, 'utf8')) as EditorConnection; }
      catch (error) { throw new Error(`Cannot read ${candidate}: ${(error as Error).message}. Start the editor again with opsorama edit <scene.json>.`); }
    }
    if (path.dirname(current) === current) break;
  }
  throw new Error(`No running editor found: there is no ${CONNECTION_FILE} in ${directory} or its parents. Start one with opsorama edit <scene.json> in this project, and run opsorama editor commands from the same directory or below it.`);
}

async function call<T>(connection: EditorConnection, method: 'GET' | 'POST', endpoint: string, body?: unknown): Promise<{ status: number; value: T }> {
  let response: Response;
  try {
    response = await fetch(`${connection.url}${endpoint}`, { method, headers: { authorization: `Bearer ${connection.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error(`The editor at ${connection.url} does not answer. It stopped, or ${CONNECTION_FILE} is left over from an earlier run; start it again with opsorama edit ${connection.file}.`);
  }
  const value = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok && response.status !== 422) throw new Error(value.error ?? `The editor answered ${response.status}.`);
  return { status: response.status, value };
}

/** Filters of `editorState`. */
export interface EditorStateOptions {
  /** Only the selected nodes, with the nodes that hold them (parents and carriers), so their positions can be resolved. */
  selection?: boolean;
  /** Only nodes whose position lies in this rectangle on the ground: [x, z, width, depth] in metres from the scene origin. */
  region?: readonly [number, number, number, number];
}

/** Reads the open scene, the person's selection and the problems. Filters keep `document.settings` and every problem. */
export async function editorState(connection: EditorConnection, options: EditorStateOptions = {}): Promise<BridgeState> {
  const { value: state } = await call<BridgeState>(connection, 'GET', '/api/state');
  let nodes = state.document.definition.nodes;
  if (options.selection) {
    const byId = new Map(nodes.map(node => [node.id, node])), keep = new Set<string>();
    for (const id of state.selection) for (let node = byId.get(id); node && !keep.has(node.id); node = byId.get(node.parentId ?? node.attachment?.nodeId ?? '')) keep.add(node.id);
    nodes = nodes.filter(node => keep.has(node.id));
  }
  if (options.region) {
    const [x, z, width, depth] = options.region;
    nodes = nodes.filter(node => { const [px = 0, , pz = 0] = node.position ?? []; return px >= x && px <= x + width && pz >= z && pz <= z + depth; });
  }
  return nodes === state.document.definition.nodes ? state : { ...state, document: { ...state.document, definition: { ...state.document.definition, nodes } } };
}

/** Applies a transaction in the open editor (or in the bridge when no page is open). */
export async function editorApply(connection: EditorConnection, request: BridgeApplyRequest): Promise<BridgeApplyResult> {
  return (await call<BridgeApplyResult>(connection, 'POST', '/api/apply', request)).value;
}

/** Draws the current view in the editor page (with `node`, centred on that node) and returns it as PNG bytes. HTML labels are not part of it. */
export async function editorCapture(connection: EditorConnection, node?: string): Promise<Uint8Array> {
  const { value } = await call<{ ok: boolean; image?: string; problems?: { message: string; fix: string }[] }>(connection, 'POST', '/api/capture', node === undefined ? {} : { node });
  if (!value.ok || !value.image) throw new Error(value.problems?.[0] ? `${value.problems[0].message} ${value.problems[0].fix}` : 'The editor page returned no image.');
  return Buffer.from(value.image.replace(/^data:image\/png;base64,/, ''), 'base64');
}

/**
 * Streams the bridge's events (`hello` first, then `change`, `selection` and `file-problem`) until `signal` aborts or the
 * bridge stops. Resolves when the stream ends.
 */
export async function editorWatch(connection: EditorConnection, onEvent: (event: BridgeEvent) => void, signal?: AbortSignal): Promise<void> {
  let response: Response;
  try { response = await fetch(`${connection.url}/api/events?role=watch`, { headers: { authorization: `Bearer ${connection.token}` }, signal }); }
  catch (error) { if (signal?.aborted) return; throw new Error(`The editor at ${connection.url} does not answer (${(error as Error).message}). Start it again with opsorama edit ${connection.file}.`); }
  if (!response.ok || !response.body) throw new Error(`The editor answered ${response.status} to watch.`);
  const decoder = new TextDecoder(); let buffer = '';
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const data = block.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n');
        if (data) onEvent(JSON.parse(data) as BridgeEvent);
      }
    }
  } catch (error) { if (!signal?.aborted) throw error; }
}
