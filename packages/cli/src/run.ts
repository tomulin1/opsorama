import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { SceneSettingsPatch } from '@opsorama/core';
import { cliDirectory, loadAssetModule, sceneRegistry } from './assets';
import { checkSceneFile, formatReport, reportPassed } from './check';
import { renderScene } from './render';
import { describeAsset, formatAsset, formatEntries, searchCatalog } from './catalog';
import { defaultAgentDirectory, docTopics, findDocTopic, formatTopics, installSkill, skillText } from './agent';
import { startEditBridge } from './bridge';
import { editorApply, editorCapture, editorState, editorWatch, findConnection, removeConnection, writeConnection } from './editor-client';
import { EDITOR_BRIDGE_PROTOCOL } from '@opsorama/editor';
import { spawn } from 'node:child_process';

export const HELP = `Usage: opsorama <command> [options]

Commands:
  check <scene.json ...>   Check scene files against the scene rules and the asset catalog, without a browser.
  render <scene.json>      Check a scene, then render it to a PNG image in headless Chromium.
  catalog search [words]   Find catalog models by name, kit, category or purpose. No words lists every model.
  catalog show <asset>     One model: import, size, node fields and options, anchors, slots, palette roles, limits, example node.
  docs [topic]             List the documentation pages, or print one as Markdown (for example: docs camera, docs api/cli).
  skill                    Install the agent skill for this version into .claude/skills/opsorama/SKILL.md.
  edit <scene.json>        Open the visual scene editor on this file and keep the file in sync, until Ctrl+C.
  editor state             The scene open in opsorama edit, the person's selection, the revision and problems (JSON).
  editor apply <ops.json>  Apply scene operations in the open editor as one undo step; - reads them from stdin (JSON).
  editor capture           Save the editor's current view, or one centred node, as a PNG image (JSON result).
  editor watch             Print one JSON line for every change and selection in the open editor, until Ctrl+C.

Every command takes --json for machine-readable output.

Options for check and render:
  --assets <module>        Module (JavaScript or TypeScript) whose default or "assets" export holds more asset factories.
  --json                   Print the result as JSON.

check:
  --strict                 Fail on warnings (unknown keys) too.

catalog search:
  --kit <kit>              Search one kit only, for example vehicles.
  --limit <n>              Most results to print. Default 20.

skill:
  --dir <path>             Skills directory to install into. Default .claude/skills.
  --force                  Replace an existing SKILL.md with other content.
  --print                  Print the skill instead of writing it.

edit:
  --settings <file.json>   Settings file to keep in sync too. Default: settings changes last for the session only.
  --port <n>               Port on 127.0.0.1. Default: a free port.
  --no-open                Print the editor address instead of opening a browser.

editor state:
  --selection              Only the selected nodes and the nodes that hold them.
  --region <x,z,w,d>       Only nodes positioned in this ground rectangle, in metres.

editor apply:
  --label <text>           Undo history label. Default "Agent edit".
  --base-revision <n>      Refuse the change if a node it touches changed after this revision (from editor state).
  --group <name>           Consecutive applies with the same group are undone as one step.

editor capture:
  -o, --out <file.png>     Image path. Default editor-view.png.
  --node <id>              Centre this node in the image; the editor's view returns afterwards.

render:
  -o, --out <file.png>     Image path. Default: the scene file's path with .png.
  --settings <file.json>   Scene settings (theme, camera, zoom, labels, ...). motion defaults to false.
  --css <file.css>         Host stylesheet, for example for node labels (.kit-node-label). Repeatable.
  --width <px>             Default 1280.
  --height <px>            Default 800.
  --scale <ratio>          Device pixel ratio of the image. Default 1.
  --channel <name>         Use an installed browser, for example chrome or msedge, instead of Playwright's Chromium.
  --executable-path <path> Use the Chromium-based browser at this path.
  --timeout <ms>           Time to wait for the scene to load. Default 60000.

Exit status: 0 when everything passed, 1 when a scene has errors, rendering reported errors or the editor refused
operations, 2 for a usage or tool error (including an unknown asset, topic or option, or no running editor).
opsorama edit writes .opsorama/editor.json (with its session token) in the working directory; editor commands find it
from the same directory or below. Keep .opsorama/ out of version control.
Rendering needs playwright-core and a browser: npm install --save-dev playwright-core && npx playwright install chromium`;

/** Output and exit status of one command line run. */
export interface RunResult { code: 0 | 1 | 2; stdout: string; stderr: string }
/** Options of `run`. */
export interface RunOptions {
  /** Directory with docs.json and SKILL.md. Default: `agent/` next to the command (dist/agent when installed). */
  agentDirectory?: string;
  /** Receives the lines that `edit` and `editor watch` print while they run. Default: written to standard output. */
  stream?: (line: string) => void;
  /** Stops `edit` and `editor watch`. Default: they run until SIGINT or SIGTERM (Ctrl+C). */
  signal?: AbortSignal;
  /** Working directory of `edit` (where it writes .opsorama/editor.json) and of `editor` commands. Default: `process.cwd()`. */
  cwd?: string;
}

/** Resolves when `signal` aborts, or on SIGINT or SIGTERM without one. */
function untilStopped(signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal) { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }); return; }
    const stop = () => { process.off('SIGINT', stop); process.off('SIGTERM', stop); resolve(); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  });
}

/** Opens an address in the default browser; failures are ignored because the address is printed too. */
function openBrowser(url: string) {
  const [command, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '""', url.replace(/&/g, '^&')] : ['xdg-open', url];
  try { spawn(command, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* printed below */ }
}

const readJson = (file: string, what: string): unknown => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
  catch (error) { throw new Error(`Cannot read the ${what} ${file}: ${(error as Error).message}`); }
};
const number = (value: string | undefined, name: string) => {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a number; received ${value}.`);
  return parsed;
};

/** Runs the command line with `args` (without the node and script paths) and returns its output instead of printing it. */
export async function run(args: readonly string[], { agentDirectory = defaultAgentDirectory(), stream = line => process.stdout.write(`${line}\n`), signal, cwd = process.cwd() }: RunOptions = {}): Promise<RunResult> {
  const out: string[] = [];
  try {
    const { values, positionals } = parseArgs({
      args: [...args], allowPositionals: true, strict: true,
      options: {
        assets: { type: 'string' }, json: { type: 'boolean' }, strict: { type: 'boolean' }, out: { type: 'string', short: 'o' }, settings: { type: 'string' }, css: { type: 'string', multiple: true },
        width: { type: 'string' }, height: { type: 'string' }, scale: { type: 'string' }, channel: { type: 'string' }, 'executable-path': { type: 'string' },
        timeout: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, selection: { type: 'boolean' }, region: { type: 'string' },
        label: { type: 'string' }, 'base-revision': { type: 'string' }, group: { type: 'string' }, node: { type: 'string' }, kit: { type: 'string' }, limit: { type: 'string' }, dir: { type: 'string' }, force: { type: 'boolean' }, print: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      },
    });
    const [command, ...files] = positionals;
    if (values.version) return { code: 0, stdout: JSON.parse(fs.readFileSync(path.join(cliDirectory, '../package.json'), 'utf8')).version, stderr: '' };
    if (values.help || !command) return { code: values.help ? 0 : 2, stdout: values.help ? HELP : '', stderr: values.help ? '' : HELP };

    const json = (value: unknown): RunResult => ({ code: 0, stdout: JSON.stringify(value, null, 2), stderr: '' }), text = (value: string): RunResult => ({ code: 0, stdout: value, stderr: '' });
    if (command === 'catalog') {
      const [action, ...words] = files;
      if (action === 'search') { const entries = searchCatalog(words.join(' '), { kit: values.kit, limit: number(values.limit, 'limit') }); return values.json ? json(entries) : text(formatEntries(entries)); }
      if (action === 'show') {
        if (words.length !== 1) throw new Error('catalog show takes one asset name, for example: opsorama catalog show forklift');
        const details = describeAsset(words[0]); return values.json ? json(details) : text(formatAsset(details));
      }
      throw new Error('Use catalog search [words] or catalog show <asset>.');
    }
    if (command === 'docs') {
      if (files.length > 1) throw new Error('docs takes at most one topic, for example: opsorama docs camera');
      const topics = docTopics(agentDirectory);
      if (!files.length) return values.json ? json(topics.map(({ topic, title, category, description }) => ({ topic, title, category, description }))) : text(formatTopics(topics));
      const page = findDocTopic(files[0], topics); return values.json ? json(page) : text(page.markdown);
    }
    if (command === 'skill') {
      if (files.length) throw new Error('skill takes no arguments; choose the directory with --dir.');
      if (values.print) return text(skillText(agentDirectory));
      const result = installSkill({ target: values.dir, force: values.force, directory: agentDirectory });
      return values.json ? json(result) : text(`${result.status === 'unchanged' ? 'Up to date' : result.status === 'created' ? 'Installed' : 'Updated'}: ${result.file}`);
    }

    if (command === 'check') {
      if (!files.length) throw new Error('check needs at least one scene file, for example: opsorama check scene.json');
      const registry = sceneRegistry(values.assets ? await loadAssetModule(values.assets) : undefined);
      const reports = files.map(file => checkSceneFile(file, registry)), ok = reports.every(report => reportPassed(report, values.strict));
      if (values.json) out.push(JSON.stringify({ ok, files: reports.map(report => ({ ...report, ok: reportPassed(report, values.strict) })) }, null, 2));
      else out.push(...reports.map(formatReport));
      return { code: ok ? 0 : 1, stdout: out.join('\n'), stderr: '' };
    }

    if (command === 'render') {
      if (files.length !== 1) throw new Error('render takes one scene file, for example: opsorama render scene.json -o scene.png');
      const [file] = files, scene = readJson(file, 'scene file');
      const settings = values.settings ? readJson(values.settings, 'settings file') as SceneSettingsPatch : undefined;
      const target = values.out ?? file.replace(/\.json$/i, '') + '.png';
      const result = await renderScene({
        scene, settings, assetsModule: values.assets, baseDirectory: path.dirname(path.resolve(file)), out: target,
        width: number(values.width, 'width'), height: number(values.height, 'height'), scale: number(values.scale, 'scale'),
        channel: values.channel, executablePath: values['executable-path'], stylesheets: values.css, timeout: number(values.timeout, 'timeout'),
      });
      const invalid = result.problems.some(problem => problem.severity === 'error'), ok = !invalid && !result.errors.length && result.diagnostics?.loaded === true;
      if (values.json) out.push(JSON.stringify({ ok, file, out: result.out ?? null, problems: result.problems, errors: result.errors, diagnostics: result.diagnostics ?? null }, null, 2));
      else {
        if (result.problems.length) out.push(formatReport({ file, problems: result.problems }));
        if (invalid) out.push(`${file}: not rendered; fix the errors above first.`);
        for (const error of result.errors) out.push(`  render error  ${error}`);
        if (result.out) out.push(`${file}: rendered ${result.diagnostics?.objects ?? 0} nodes to ${result.out}${result.diagnostics?.loaded ? '' : ' (the scene did not finish loading)'}`);
      }
      return { code: ok ? 0 : 1, stdout: out.join('\n'), stderr: '' };
    }
    if (command === 'edit') {
      if (files.length !== 1) throw new Error('edit takes one scene file, for example: opsorama edit scene.json (a missing file is created).');
      if (values.assets) throw new Error('edit draws the catalog models only; --assets is not supported yet. Check scenes with custom models with opsorama check --assets.');
      const bridge = await startEditBridge({ file: path.resolve(cwd, files[0]), settingsFile: values.settings && path.resolve(cwd, values.settings), port: number(values.port, 'port') });
      const connectionFile = writeConnection(cwd, { protocol: EDITOR_BRIDGE_PROTOCOL, url: bridge.url, token: bridge.token, file: bridge.state().file, pid: process.pid, startedAt: new Date().toISOString() });
      try {
        stream(`Editing ${bridge.state().file}${bridge.state().settingsFile ? ` with ${bridge.state().settingsFile}` : ''}. Changes are saved to disk as they happen.`);
        stream(`Editor: ${bridge.editorUrl}${bridge.appDirectory ? '' : ' (the page needs @opsorama/scene-builder: npm install --save-dev @opsorama/scene-builder)'}`);
        stream(`Agents: run opsorama editor state | apply | capture | watch from this directory (${connectionFile} holds the session token). Ctrl+C stops.`);
        if (!values['no-open'] && bridge.appDirectory) openBrowser(bridge.editorUrl);
        await untilStopped(signal);
      } finally { await bridge.close(); removeConnection(connectionFile, bridge.token); }
      return { code: 0, stdout: 'Editor closed; the scene file is up to date.', stderr: '' };
    }

    if (command === 'editor') {
      const [action, ...rest] = files;
      const connection = findConnection(cwd);
      if (action === 'state') {
        if (rest.length) throw new Error('editor state takes no arguments; filter with --selection or --region x,z,w,d.');
        const region = values.region?.split(',').map(Number);
        if (region && (region.length !== 4 || region.some(value => !Number.isFinite(value)) || region[2] < 0 || region[3] < 0)) throw new Error(`--region takes x,z,width,depth in metres, for example --region=-10,-5,20,10 (with = when it starts with a minus); received ${values.region}.`);
        return json(await editorState(connection, { selection: values.selection, region: region as [number, number, number, number] | undefined }));
      }
      if (action === 'apply') {
        if (rest.length !== 1) throw new Error('editor apply takes one JSON file of operations, or - for stdin, for example: opsorama editor apply ops.json');
        const raw = rest[0] === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(cwd, rest[0]), 'utf8');
        let body: unknown;
        try { body = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (error) { throw new Error(`The operations are not valid JSON: ${(error as Error).message}. Pass an array of operations or { "operations": [...], "label": "..." }.`); }
        const request = { ...(Array.isArray(body) ? { operations: body } : body as Record<string, unknown>) } as Record<string, unknown>;
        if (values.label !== undefined) request.label = values.label;
        if (values.group !== undefined) request.group = values.group;
        if (values['base-revision'] !== undefined) request.baseRevision = number(values['base-revision'], 'base-revision');
        const result = await editorApply(connection, request as never);
        return { code: result.ok ? 0 : 1, stdout: JSON.stringify(result, null, 2), stderr: '' };
      }
      if (action === 'capture') {
        if (rest.length) throw new Error('editor capture takes no arguments; choose the file with --out and a node with --node.');
        const png = await editorCapture(connection, values.node), out = path.resolve(cwd, values.out ?? 'editor-view.png');
        fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, png);
        return json({ ok: true, out, bytes: png.length });
      }
      if (action === 'watch') {
        if (rest.length) throw new Error('editor watch takes no arguments.');
        const controller = new AbortController();
        void untilStopped(signal).then(() => controller.abort());
        await editorWatch(connection, event => stream(JSON.stringify(event.type === 'hello' ? { type: 'hello', revision: event.state.revision, editor: event.state.editor, selection: event.state.selection } : event)), controller.signal);
        return { code: 0, stdout: '', stderr: '' };
      }
      throw new Error('Use editor state, editor apply <ops.json|->, editor capture or editor watch, with opsorama edit running.');
    }
    throw new Error(`Unknown command: ${command}. Use check, render, catalog, docs, skill, edit or editor; opsorama --help lists the options.`);
  } catch (error) {
    return { code: 2, stdout: out.join('\n'), stderr: `opsorama: ${(error as Error).message}` };
  }
}
