import { afterAll, afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, startEditBridge, type EditBridge } from '@opsorama/cli';
import type { BridgeEvent, BridgeReply, BridgeState } from '@opsorama/editor';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opsorama-cli-bridge-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
let count = 0;
const sceneFile = (content: unknown | string = { schemaVersion: 1, nodes: [{ id: 'floor', kind: 'ground', size: [10, 10] }, { id: 'crate', kind: 'shape', shape: { type: 'box', size: [1, 1, 1] }, position: [1, 0, 1] }] }) => {
  const file = path.join(dir, `scene-${++count}.json`); fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content)); return file;
};
const readScene = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as { nodes: { id: string; position?: number[] }[] };
const bridges: EditBridge[] = [];
afterEach(async () => { await Promise.all(bridges.splice(0).map(bridge => bridge.close())); });
const start = async (file: string, options: { settingsFile?: string; requestTimeout?: number } = {}) => { const bridge = await startEditBridge({ file, writeDelay: 10, appDirectory: dir, ...options }); bridges.push(bridge); return bridge; };

const api = async (bridge: EditBridge, method: string, endpoint: string, body?: unknown, token = bridge.token) => {
  const response = await fetch(`${bridge.url}${endpoint}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};
const until = async (check: () => boolean, what: string) => { for (let tries = 0; tries < 200; tries += 1) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(`Timed out waiting for ${what}`); };

/** A server-sent event stream, as the editor page or a watcher reads it. */
function listen(bridge: EditBridge, role: 'editor' | 'watch') {
  const events: BridgeEvent[] = [], controller = new AbortController();
  void (async () => {
    const response = await fetch(`${bridge.url}/api/events?role=${role}&token=${bridge.token}`, { signal: controller.signal });
    const decoder = new TextDecoder(); let buffer = '';
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) { const data = buffer.slice(0, end).split('\n').find(line => line.startsWith('data: ')); buffer = buffer.slice(end + 2); if (data) events.push(JSON.parse(data.slice(6)) as BridgeEvent); }
      }
    } catch { /* aborted */ }
  })();
  return { events, close: () => controller.abort(), find: <T extends BridgeEvent['type']>(type: T) => events.filter((event): event is Extract<BridgeEvent, { type: T }> => event.type === type) };
}

describe('editor bridge without an editor page', () => {
  it('serves the state, applies operations, writes the file and refuses stale operations', async () => {
    const file = sceneFile(), bridge = await start(file);
    const state = (await api(bridge, 'GET', '/api/state')).body as unknown as BridgeState;
    expect(state).toMatchObject({ protocol: 1, file, revision: 0, editor: false, selection: [] });
    expect(state.document.definition.nodes.map(node => node.id)).toEqual(['floor', 'crate']);

    // Nodes stand on the floor: a height in a position becomes 0 and is reported.
    const moved = await api(bridge, 'POST', '/api/apply', { label: 'Move crate', operations: [{ op: 'update', id: 'crate', set: { position: [3, 1.5, 2] } }], baseRevision: 0 });
    expect(moved).toMatchObject({ status: 200, body: { ok: true, revision: 1, changes: { changed: ['crate'] }, placedOnFloor: ['crate'] } });
    expect(bridge.state().document.definition.nodes[1].position).toEqual([3, 0, 2]);
    await until(() => readScene(file).nodes[1].position?.[0] === 3, 'the file write');

    const stale = await api(bridge, 'POST', '/api/apply', { operations: [{ op: 'remove', id: 'crate' }], baseRevision: 0 });
    expect(stale.status).toBe(422);
    expect(stale.body).toMatchObject({ ok: false, problems: [{ rule: 'stale-node', nodeId: 'crate' }] });
    const invalid = await api(bridge, 'POST', '/api/apply', [{ op: 'update', id: 'crate', set: { shape: { type: 'box', size: [1, -1, 1] } } }]);
    expect(invalid.body).toMatchObject({ ok: false });
    expect((invalid.body.problems as { rule: string }[]).map(problem => problem.rule)).toContain('new-error');
    expect((await api(bridge, 'POST', '/api/apply', { operations: [] })).status).toBe(400);
    expect(bridge.state().revision).toBe(1);
  });

  it('requires the session token and a loopback host name', async () => {
    const bridge = await start(sceneFile());
    expect((await api(bridge, 'GET', '/api/state', undefined, 'wrong')).status).toBe(401);
    const http = await import('node:http');
    const status = await new Promise<number>(resolve => http.get({ host: '127.0.0.1', port: bridge.port, path: '/api/state', headers: { host: 'attacker.example', authorization: `Bearer ${bridge.token}` } }, response => { response.resume(); resolve(response.statusCode ?? 0); }));
    expect(status).toBe(403);
    expect(bridge.editorUrl).toBe(`http://127.0.0.1:${bridge.port}/#token=${bridge.token}`);
    expect(bridge.appDirectory).toBe(dir);
  });

  it('loads changes made to the file on disk and reports a file that is not JSON', async () => {
    const file = sceneFile(), bridge = await start(file), watch = listen(bridge, 'watch');
    await until(() => watch.find('hello').length === 1, 'hello');
    const scene = readScene(file); scene.nodes.push({ id: 'pallet', kind: 'shape', shape: { type: 'box', size: [1, 0.2, 1] } } as never);
    fs.writeFileSync(file, JSON.stringify(scene));
    await until(() => watch.find('change').length === 1, 'the file change');
    expect(watch.find('change')[0]).toMatchObject({ origin: 'file', revision: 1, changes: { added: ['pallet'] } });
    fs.writeFileSync(file, '{ "schemaVersion": 1, ');
    await until(() => watch.find('file-problem').length === 1, 'the file problem');
    expect(bridge.state().document.definition.nodes).toHaveLength(3);
    watch.close();
  });

  it('keeps a settings file in sync when one is given', async () => {
    const file = sceneFile(), settingsFile = path.join(dir, `settings-${count}.json`), bridge = await start(file, { settingsFile });
    expect(bridge.state().settingsFile).toBe(settingsFile);
    await api(bridge, 'POST', '/api/apply', [{ op: 'settings', set: { labels: false } }]);
    await until(() => fs.existsSync(settingsFile), 'the settings write');
    expect(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))).toEqual({ labels: false });
  });

  it('refuses to open a file that is not a scene', async () => {
    await expect(startEditBridge({ file: sceneFile('not json'), appDirectory: dir })).rejects.toThrow(/not valid JSON/);
  });
});

describe('editor bridge with an editor page', () => {
  it('forwards agent operations to the page and takes its answer and its own edits', async () => {
    const file = sceneFile(), bridge = await start(file), page = listen(bridge, 'editor'), watch = listen(bridge, 'watch');
    await until(() => page.find('hello').length === 1 && watch.find('hello').length === 1, 'hello');
    const { connection, state } = page.find('hello')[0];
    expect(bridge.state().editor).toBe(true);

    // The agent applies; the page receives the request and answers with its document after applying it.
    const applying = api(bridge, 'POST', '/api/apply', { label: 'Add pallet', operations: [{ op: 'add', node: { id: 'pallet', kind: 'shape', shape: { type: 'box', size: [1, 0.2, 1] } } }] });
    await until(() => page.find('request').length === 1, 'the forwarded request');
    const { id, request } = page.find('request')[0];
    expect(request).toMatchObject({ kind: 'apply', label: 'Add pallet' });
    const document = { ...state.document, definition: { ...state.document.definition, nodes: [...state.document.definition.nodes, { id: 'pallet', kind: 'shape', shape: { type: 'box', size: [1, 0.2, 1] } }] } };
    const reply: BridgeReply = { ok: true, document: document as never, selection: ['pallet'], label: 'Add pallet', origin: 'ai' };
    expect((await api(bridge, 'POST', '/api/editor/reply', { id, reply })).status).toBe(200);
    expect((await applying).body).toMatchObject({ ok: true, revision: 1, changes: { added: ['pallet'] } });
    expect(bridge.state().selection).toEqual(['pallet']);

    // The person edits in the page: the page posts its document, the file follows and watchers see it.
    const edited = { ...document, definition: { ...document.definition, nodes: document.definition.nodes.filter(node => node.id !== 'crate') } };
    expect((await api(bridge, 'POST', '/api/editor/update', { connection, document: edited, selection: [], label: 'Remove crate', origin: 'user' })).status).toBe(200);
    await until(() => watch.find('change').length === 2 && readScene(file).nodes.map(node => node.id).join() === 'floor,pallet', 'the change and the file write');
    expect(watch.find('change').map(event => [event.origin, event.label, event.revision])).toEqual([['ai', 'Add pallet', 1], ['user', 'Remove crate', 2]]);

    // A second page takes over; the first one's updates are refused.
    const second = listen(bridge, 'editor');
    await until(() => page.find('replaced').length === 1, 'replaced');
    expect((await api(bridge, 'POST', '/api/editor/update', { connection, document: edited, selection: [], label: 'Late', origin: 'user' })).status).toBe(409);
    second.close(); page.close(); watch.close();
    await until(() => !bridge.state().editor, 'the page to disconnect');
  });

  it('times out when the page does not answer, and captures only with a page', async () => {
    const bridge = await start(sceneFile(), { requestTimeout: 100 });
    expect((await api(bridge, 'POST', '/api/capture', {})).status).toBe(409);
    const page = listen(bridge, 'editor');
    await until(() => page.find('hello').length === 1, 'hello');
    const result = await api(bridge, 'POST', '/api/apply', [{ op: 'remove', id: 'crate' }]);
    expect(result.status).toBe(504);
    expect(String(result.body.error)).toMatch(/did not answer/);
    page.close();
  });
});

describe('opsorama edit and opsorama editor', () => {
  it('runs the bridge until stopped and lets editor commands read and change the scene', async () => {
    const work = fs.mkdtempSync(path.join(dir, 'project-')), nested = path.join(work, 'src');
    fs.mkdirSync(nested);
    const lines: string[] = [], controller = new AbortController();
    const editing = run(['edit', 'warehouse.json', '--no-open'], { cwd: work, stream: line => lines.push(line), signal: controller.signal });
    await until(() => lines.length === 3, 'the start lines');
    expect(lines[1]).toMatch(/^Editor: http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{64}/);
    expect(fs.existsSync(path.join(work, '.opsorama/editor.json'))).toBe(true);
    expect(readScene(path.join(work, 'warehouse.json'))).toEqual({ schemaVersion: 1, nodes: [] });

    const ops = path.join(nested, 'ops.json');
    fs.writeFileSync(ops, JSON.stringify({ label: 'Add floor', operations: [{ op: 'add', node: { id: 'floor', kind: 'ground', size: [20, 10] } }] }));
    const applied = await run(['editor', 'apply', 'ops.json', '--base-revision', '0'], { cwd: nested });
    expect(applied.code).toBe(0);
    expect(JSON.parse(applied.stdout)).toMatchObject({ ok: true, revision: 1 });
    const refused = await run(['editor', 'apply', 'ops.json'], { cwd: nested });
    expect(refused.code).toBe(1);
    expect(JSON.parse(refused.stdout).problems[0].rule).toBe('node-exists');

    const state = await run(['editor', 'state', '--region=-1,-1,2,2'], { cwd: nested });
    expect(JSON.parse(state.stdout)).toMatchObject({ revision: 1, editor: false, document: { definition: { nodes: [{ id: 'floor' }] } } });
    expect((await run(['editor', 'capture'], { cwd: nested })).stderr).toMatch(/needs the editor page/);

    controller.abort();
    expect(await editing).toMatchObject({ code: 0 });
    expect(fs.existsSync(path.join(work, '.opsorama/editor.json'))).toBe(false);
    expect(readScene(path.join(work, 'warehouse.json')).nodes.map(node => node.id)).toEqual(['floor']);
    expect((await run(['editor', 'state'], { cwd: work })).stderr).toMatch(/No running editor found/);
  });
});
