import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { SceneDefinition, SceneSettingsPatch } from '@opsorama/core';
import {
  changesSettings, createEditorSession, EDITOR_BRIDGE_PROTOCOL, operationNodeIds, placeOnFloor,
  type BridgeApplyResult, type BridgeDocument, type BridgeEvent, type BridgeReply, type BridgeRequest, type BridgeState, type BridgeUpdate,
  type EditorOrigin, type EditorProblem, type EditorSession, type NodeChanges,
} from '@opsorama/editor';
import { assetValidator, type AssetRegistry } from '@opsorama/three';
import { catalogAssets } from '@opsorama/objects';
import { cliDirectory } from './assets';

/** Options of `startEditBridge`. */
export interface EditBridgeOptions {
  /** Scene file (`SceneDefinition` JSON) to edit and keep in sync. A missing file is created with an empty scene. */
  file: string;
  /** Settings file (`SceneSettingsPatch` JSON) to keep in sync. A missing file is created on the first settings change. Default: settings live for the session only. */
  settingsFile?: string;
  /** Port on 127.0.0.1. Default 0: a free port chosen by the system. */
  port?: number;
  /** Session token every API request must carry. Default: 32 random bytes as hex. */
  token?: string;
  /** Directory of the built editor page (index.html and its files). Default: `dist/app` of `@opsorama/scene-builder` (`sceneBuilderAppDirectory`). */
  appDirectory?: string;
  /** Asset registry the scene is checked with. Default: the catalog. */
  assets?: AssetRegistry;
  /** Milliseconds the bridge waits for the editor page to answer a forwarded request. Default 15000. */
  requestTimeout?: number;
  /** Milliseconds between a change and the file write; later changes in that time are written together. Default 150. */
  writeDelay?: number;
}

/** A running bridge. */
export interface EditBridge {
  /** Base URL, `http://127.0.0.1:<port>`. */
  readonly url: string;
  /** Address to open in a browser: the editor page with the session token in the URL fragment. */
  readonly editorUrl: string;
  /** Directory the editor page is served from, or null when `@opsorama/scene-builder` is not installed (see `sceneBuilderAppDirectory`). */
  readonly appDirectory: string | null;
  readonly token: string;
  readonly port: number;
  /** The current state, as `opsorama editor state` prints it. */
  state(): BridgeState;
  /** Writes pending changes, ends every stream and stops the server. Safe to call more than once. */
  close(): Promise<void>;
}

const MAX_BODY = 8 * 1024 * 1024;
const EMPTY_SCENE: SceneDefinition = { schemaVersion: 1, nodes: [] };
const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.map': 'application/json' };

/** How to get the editor page when `@opsorama/scene-builder` is missing or not built. */
const INSTALL_BUILDER = 'Install the scene builder next to the command: npm install --save-dev @opsorama/scene-builder (in the Opsorama repository: pnpm build:packages scene-builder).';

/**
 * Directory of the scene builder's page (`dist/app` of `@opsorama/scene-builder`, an optional peer dependency), or null
 * when the package is not installed or not built. Agents' `opsorama editor` commands work without it.
 */
export function sceneBuilderAppDirectory(): string | null {
  try {
    const directory = path.join(path.dirname(createRequire(path.join(cliDirectory, 'index.js')).resolve('@opsorama/scene-builder/package.json')), 'dist/app');
    return fs.existsSync(path.join(directory, 'index.html')) ? directory : null;
  } catch { return null; }
}

class BridgeHttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }

function readJsonFile(file: string, what: string): unknown {
  const raw = fs.readFileSync(file, 'utf8');
  try { return JSON.parse(raw.replace(/^﻿/, '')); }
  catch (error) { throw new Error(`The ${what} ${file} is not valid JSON: ${(error as Error).message}`); }
}

/** Writes through a temporary file and a rename, so readers never see half a file. */
function writeAtomic(file: string, content: string) {
  const temporary = `${file}.${process.pid}.opsorama-tmp`;
  fs.writeFileSync(temporary, content);
  fs.renameSync(temporary, file);
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Node IDs added, changed and removed between two documents, comparing node JSON. */
function documentChanges(before: SceneDefinition, after: SceneDefinition): NodeChanges {
  const old = new Map(before.nodes.map(node => [node.id, JSON.stringify(node)])), next = new Set(after.nodes.map(node => node.id));
  return {
    added: after.nodes.filter(node => !old.has(node.id)).map(node => node.id),
    changed: after.nodes.filter(node => old.has(node.id) && old.get(node.id) !== JSON.stringify(node)).map(node => node.id),
    removed: before.nodes.filter(node => !next.has(node.id)).map(node => node.id),
  };
}

/**
 * Starts the local editor bridge of `opsorama edit`: an HTTP server on 127.0.0.1 that serves the editor page, keeps the scene
 * file (and optionally a settings file) in sync in both directions, and lets coding agents read and change the open scene.
 *
 * - While an editor page is connected it holds the document: agent operations and file changes are forwarded to it, so they
 *   appear live and join its undo history, and each change it makes is written to disk. Without a page the bridge applies
 *   operations itself, with the same transaction rules.
 * - Every `/api` request needs the session token (`Authorization: Bearer <token>`, or `?token=` for event streams), and
 *   requests must name 127.0.0.1 or localhost as their host, so other sites in the browser cannot reach the bridge.
 * - A scene file that cannot be opened (not JSON, or structurally broken) refuses to start; one with scene errors opens,
 *   so it can be fixed. A later change on disk that cannot be loaded is reported and the last valid document stays.
 */
export async function startEditBridge(options: EditBridgeOptions): Promise<EditBridge> {
  const file = path.resolve(options.file), settingsFile = options.settingsFile ? path.resolve(options.settingsFile) : null;
  const token = options.token ?? crypto.randomBytes(32).toString('hex'), appDirectory = options.appDirectory ? path.resolve(options.appDirectory) : sceneBuilderAppDirectory();
  const requestTimeout = options.requestTimeout ?? 15000, writeDelay = options.writeDelay ?? 150;
  const validateAsset = assetValidator(options.assets ?? catalogAssets);

  if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); writeAtomic(file, text(EMPTY_SCENE)); }
  const initialSettings = settingsFile && fs.existsSync(settingsFile) ? readJsonFile(settingsFile, 'settings file') as SceneSettingsPatch : {};
  // The bridge's own session checks documents and applies agent operations while no editor page is connected.
  let local: EditorSession;
  try { local = createEditorSession({ definition: readJsonFile(file, 'scene file') as SceneDefinition, settings: initialSettings, validateAsset, historyLimit: 1 }); }
  catch (error) { throw new Error(`Cannot open ${file}: ${(error as Error).message}`); }

  let document: BridgeDocument = local.getSnapshot().document as BridgeDocument;
  let revision = 0, selection: readonly string[] = [];
  const nodeRevisions = new Map<string, number>();
  let settingsRevision = 0;
  // What the files on disk hold: their text (to ignore the bridge's own writes) and their JSON (to skip writing back a
  // document that came from disk in another formatting).
  let written = {
    scene: fs.readFileSync(file, 'utf8'), sceneJson: JSON.stringify(document.definition),
    settings: settingsFile && fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : null as string | null, settingsJson: JSON.stringify(document.settings),
  };

  // Streams: at most one editor page; any number of watchers.
  let editor: { connection: string; response: http.ServerResponse } | null = null;
  const watchers = new Set<http.ServerResponse>();
  const pending = new Map<string, { resolve: (reply: BridgeReply) => void; timer: NodeJS.Timeout }>();
  const send = (response: http.ServerResponse, event: BridgeEvent) => { response.write(`data: ${JSON.stringify(event)}\n\n`); };
  const broadcast = (event: BridgeEvent) => { for (const watcher of watchers) send(watcher, event); };

  const state = (): BridgeState => ({ protocol: EDITOR_BRIDGE_PROTOCOL, file, settingsFile, revision, editor: !!editor, document, selection, problems: local.getSnapshot().problems });

  // Disk: changes are written after `writeDelay`; the watcher ignores the bridge's own writes by comparing contents.
  let writeTimer: NodeJS.Timeout | null = null;
  const flush = () => {
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
    const sceneJson = JSON.stringify(document.definition), settingsJson = JSON.stringify(document.settings);
    if (sceneJson !== written.sceneJson) { const scene = text(document.definition); writeAtomic(file, scene); written = { ...written, scene, sceneJson }; }
    if (settingsFile && settingsJson !== written.settingsJson) { const settings = text(document.settings); writeAtomic(settingsFile, settings); written = { ...written, settings, settingsJson }; }
  };
  const scheduleWrite = () => { if (writeTimer) clearTimeout(writeTimer); writeTimer = setTimeout(flush, writeDelay); };

  /** Takes a new document from any source; returns the changes, or null when nothing changed. */
  const commit = (next: BridgeDocument, origin: EditorOrigin, label: string): NodeChanges | null => {
    const changes = documentChanges(document.definition, next.definition), settings = !sameJson(document.settings, next.settings);
    const reordered = !changes.added.length && !changes.changed.length && !changes.removed.length && !sameJson(document.definition, next.definition);
    if (!changes.added.length && !changes.changed.length && !changes.removed.length && !settings && !reordered) return null;
    revision += 1;
    for (const id of [...changes.added, ...changes.changed, ...changes.removed]) nodeRevisions.set(id, revision);
    if (settings) settingsRevision = revision;
    document = next;
    if (local.getSnapshot().document !== next) local.load(next);
    scheduleWrite();
    broadcast({ type: 'change', revision, origin, label, changes, settings });
    return changes;
  };
  const setSelection = (next: readonly string[]) => { if (sameJson(next, selection)) return; selection = [...next]; broadcast({ type: 'selection', selection }); };

  /** Forwards a request to the editor page and waits for its answer. */
  const forward = (request: BridgeRequest) => new Promise<BridgeReply>((resolve, reject) => {
    if (!editor) { reject(new BridgeHttpError(409, 'No editor page is connected.')); return; }
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { pending.delete(id); reject(new BridgeHttpError(504, `The editor page did not answer within ${requestTimeout} ms. Check that its tab is open and not paused, then try again.`)); }, requestTimeout);
    pending.set(id, { resolve: reply => { clearTimeout(timer); pending.delete(id); resolve(reply); }, timer });
    send(editor.response, { type: 'request', id, request });
  });
  const takeReply = (reply: BridgeReply): void => {
    if (reply.ok) { commit(reply.document, reply.origin, reply.label); setSelection(reply.selection); }
  };

  const apply = async (body: Record<string, unknown>): Promise<BridgeApplyResult> => {
    const { operations, label = 'Agent edit', baseRevision, group } = body;
    if (!Array.isArray(operations) || !operations.length) throw new BridgeHttpError(400, 'apply needs { "operations": [...] } with at least one operation, or a JSON array of operations.');
    if (typeof label !== 'string' || !label.trim()) throw new BridgeHttpError(400, 'label must be a non-empty string, for example "Add aisle B".');
    if (group !== undefined && typeof group !== 'string') throw new BridgeHttpError(400, 'group must be a string.');
    if (baseRevision !== undefined && !(Number.isInteger(baseRevision) && (baseRevision as number) >= 0)) throw new BridgeHttpError(400, `baseRevision must be a whole number of at least 0 (a revision from opsorama editor state); received ${JSON.stringify(baseRevision)}.`);
    if (baseRevision !== undefined) {
      const base = baseRevision as number;
      const stale: EditorProblem[] = operationNodeIds(operations).filter(id => (nodeRevisions.get(id) ?? 0) > base)
        .map(id => ({ path: '/baseRevision', rule: 'stale-node', severity: 'error', nodeId: id, message: `Node ${id} changed after revision ${base} (now ${nodeRevisions.get(id)}).`, fix: 'Read the scene again with opsorama editor state and write the operations against the current revision.' }));
      if (changesSettings(operations) && settingsRevision > base) stale.push({ path: '/baseRevision', rule: 'stale-node', severity: 'error', message: `The settings changed after revision ${base} (now ${settingsRevision}).`, fix: 'Read the scene again with opsorama editor state and write the operations against the current revision.' });
      if (stale.length) return { ok: false, problems: stale };
    }
    // Nodes stand on the floor, as in the scene builder: heights of positions become 0 (and are reported).
    const floor = placeOnFloor(operations, document.definition.nodes), placed = floor.placed.length ? { placedOnFloor: floor.placed } : {};
    if (editor) {
      const reply = await forward({ kind: 'apply', operations: floor.operations, label, group: group as string | undefined });
      if (!reply.ok) return reply;
      const changes = commit(reply.document, 'ai', label) ?? { added: [], changed: [], removed: [] };
      setSelection(reply.selection);
      return { ok: true, revision, changes, ...placed };
    }
    const result = local.apply({ operations: floor.operations, label, origin: 'ai' });
    if (!result.ok) return result;
    const changes = commit(local.getSnapshot().document as BridgeDocument, 'ai', label) ?? { added: [], changed: [], removed: [] };
    return { ok: true, revision, changes, ...placed };
  };

  // The scene and settings files on disk: a change by another program is loaded as one undoable step.
  let readTimer: NodeJS.Timeout | null = null;
  const reportFile = (target: string, message: string, fix: string) => { const event: BridgeEvent = { type: 'file-problem', file: target, message, fix }; broadcast(event); if (editor) send(editor.response, event); };
  const readDisk = async () => {
    readTimer = null;
    let scene: string, settingsText: string | null = written.settings;
    try { scene = fs.readFileSync(file, 'utf8'); if (settingsFile && fs.existsSync(settingsFile)) settingsText = fs.readFileSync(settingsFile, 'utf8'); }
    catch { return; } // Removed or mid-rename: the next event reads it again.
    if (scene === written.scene && settingsText === written.settings) return;
    let next: BridgeDocument;
    try {
      next = { definition: JSON.parse(scene.replace(/^﻿/, '')) as SceneDefinition, settings: settingsText === null ? document.settings : JSON.parse(settingsText.replace(/^﻿/, '')) as SceneSettingsPatch };
    } catch (error) { reportFile(file, `The file on disk is not valid JSON: ${(error as Error).message}`, 'Fix the JSON; the editor keeps the last valid scene until the file can be loaded.'); return; }
    written = { scene, sceneJson: JSON.stringify(next.definition), settings: settingsText, settingsJson: JSON.stringify(next.settings) };
    const label = `Load ${path.basename(file)} from disk`;
    if (editor) {
      try { const reply = await forward({ kind: 'load', document: next, label }); if (reply.ok) takeReply(reply); else reportFile(file, `The file on disk cannot be opened: ${reply.problems[0]?.message ?? 'invalid scene'}`, reply.problems[0]?.fix ?? 'Fix the scene file.'); }
      catch (error) { reportFile(file, (error as Error).message, 'Save the file again once the editor page is open.'); }
      return;
    }
    const result = local.load(next, { label, origin: 'file' });
    if (!result.ok) { reportFile(file, `The file on disk cannot be opened: ${result.problems[0]?.message ?? 'invalid scene'}`, result.problems[0]?.fix ?? 'Fix the scene file.'); return; }
    commit(local.getSnapshot().document as BridgeDocument, 'file', label);
  };
  const scheduleRead = () => { if (readTimer) clearTimeout(readTimer); readTimer = setTimeout(() => void readDisk(), 80); };
  // Watch directories, not files: editors that save by rename replace the watched file.
  const watched = new Set([path.dirname(file), ...(settingsFile ? [path.dirname(settingsFile)] : [])]);
  const names = new Set([path.basename(file), ...(settingsFile ? [path.basename(settingsFile)] : [])]);
  const fileWatchers = [...watched].map(directory => fs.watch(directory, (_event, name) => { if (!name || names.has(String(name))) scheduleRead(); }));

  const authorized = (request: http.IncomingMessage, url: URL) => {
    const given = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? url.searchParams.get('token') ?? '';
    const a = Buffer.from(given), b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const readBody = (request: http.IncomingMessage) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    request.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_BODY) { reject(new BridgeHttpError(413, `The request body is larger than ${MAX_BODY / 1024 / 1024} MB.`)); request.destroy(); } else chunks.push(chunk); });
    request.on('end', () => {
      try { const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); resolve(Array.isArray(value) ? { operations: value } : value); }
      catch (error) { reject(new BridgeHttpError(400, `The request body is not valid JSON: ${(error as Error).message}`)); }
    });
    request.on('error', reject);
  });
  const json = (response: http.ServerResponse, status: number, value: unknown) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(value)); };

  const serveApp = (response: http.ServerResponse, pathname: string) => {
    if (!appDirectory) { response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }); response.end(`The scene builder page is not available. ${INSTALL_BUILDER}\nAgents can still use the opsorama editor commands.`); return; }
    const target = path.resolve(appDirectory, `.${pathname === '/' ? '/index.html' : decodeURIComponent(pathname)}`);
    if (!target.startsWith(appDirectory + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      response.writeHead(404, { 'content-type': 'text/plain' }); response.end('Not found'); return;
    }
    response.writeHead(200, { 'content-type': MIME[path.extname(target)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(target).pipe(response);
  };

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      // DNS rebinding: only requests addressed to this machine by name or loopback address.
      const host = (request.headers.host ?? '').replace(/:\d+$/, '');
      if (!['127.0.0.1', 'localhost'].includes(host)) throw new BridgeHttpError(403, 'The editor bridge only answers requests to 127.0.0.1 or localhost.');
      if (!url.pathname.startsWith('/api/')) { if (request.method !== 'GET') throw new BridgeHttpError(405, 'Method not allowed.'); serveApp(response, url.pathname); return; }
      if (!authorized(request, url)) throw new BridgeHttpError(401, 'Missing or wrong session token. Use the address opsorama edit printed, or run opsorama editor commands from the directory where opsorama edit runs.');
      const route = `${request.method} ${url.pathname}`;
      if (route === 'GET /api/state') return json(response, 200, state());
      if (route === 'POST /api/apply') { const result = await apply(await readBody(request)); return json(response, result.ok ? 200 : 422, result); }
      if (route === 'POST /api/capture') {
        const body = await readBody(request);
        if (!editor) throw new BridgeHttpError(409, 'capture needs the editor page open in a browser, because it draws the view there. Open the address opsorama edit printed, or render the scene file with opsorama render.');
        if (body.node !== undefined && typeof body.node !== 'string') throw new BridgeHttpError(400, 'node must be a node ID.');
        const reply = await forward({ kind: 'capture', node: body.node as string | undefined });
        if (!reply.ok) return json(response, 422, reply);
        return json(response, 200, { ok: true, image: reply.image });
      }
      if (route === 'GET /api/events') {
        const role = url.searchParams.get('role') === 'editor' ? 'editor' : 'watch';
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        const connection = crypto.randomUUID();
        if (role === 'editor') {
          if (editor) { send(editor.response, { type: 'replaced' }); editor.response.end(); }
          editor = { connection, response };
        } else watchers.add(response);
        send(response, { type: 'hello', connection, state: state() });
        const keepAlive = setInterval(() => response.write(': keep-alive\n\n'), 15000);
        request.on('close', () => {
          clearInterval(keepAlive); watchers.delete(response);
          if (editor?.connection === connection) { editor = null; for (const item of pending.values()) clearTimeout(item.timer); }
        });
        return;
      }
      if (route === 'POST /api/editor/update') {
        const body = await readBody(request) as unknown as BridgeUpdate;
        if (!editor || body.connection !== editor.connection) throw new BridgeHttpError(409, 'This editor page was replaced by another one; reload it to continue.');
        if (body.document) { const opened = local.load(body.document); if (!opened.ok) throw new BridgeHttpError(422, `The editor page sent a document the bridge cannot open: ${opened.problems[0]?.message}`); commit(local.getSnapshot().document as BridgeDocument, body.origin ?? 'user', body.label ?? 'Edit'); }
        if (Array.isArray(body.selection)) setSelection(body.selection);
        return json(response, 200, { ok: true, revision });
      }
      if (route === 'POST /api/editor/reply') {
        const body = await readBody(request) as { id?: string; reply?: BridgeReply };
        const waiting = body.id ? pending.get(body.id) : undefined;
        if (!waiting || !body.reply) throw new BridgeHttpError(404, 'No request with this id is waiting; it may have timed out.');
        waiting.resolve(body.reply);
        return json(response, 200, { ok: true });
      }
      throw new BridgeHttpError(404, `Unknown endpoint ${route}.`);
    } catch (error) {
      if (response.headersSent) { response.end(); return; }
      json(response, error instanceof BridgeHttpError ? error.status : 500, { ok: false, error: (error as Error).message });
    }
  });

  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(options.port ?? 0, '127.0.0.1', () => resolve()); })
    .catch((error: NodeJS.ErrnoException) => { for (const watcher of fileWatchers) watcher.close(); local.dispose(); throw new Error(error.code === 'EADDRINUSE' ? `Port ${options.port} is in use. Choose another with --port, or omit it for a free port.` : `Could not start the editor bridge: ${error.message}`); });
  const port = (server.address() as { port: number }).port, url = `http://127.0.0.1:${port}`;
  let closed: Promise<void> | null = null;
  return {
    url, token, port, editorUrl: `${url}/#token=${token}`, appDirectory, state,
    close() {
      closed ??= (async () => {
        if (readTimer) clearTimeout(readTimer);
        for (const watcher of fileWatchers) watcher.close();
        flush();
        for (const item of pending.values()) clearTimeout(item.timer);
        editor?.response.end(); for (const watcher of watchers) watcher.end();
        await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
        local.dispose();
      })();
      return closed;
    },
  };
}
