'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Crosshair, Hand, MapPin } from 'lucide-react';
import { NodeHtml, useSceneStore } from '@opsorama/react';
import { ActionRing, type Tone } from '@opsorama/react/ui';
import type { NodeHighlight, PickTarget, ScenePointerEvent, SceneRenderer } from '@opsorama/three';
import type { EcommerceSnapshot } from '../ecommerce/model';
import type { Move } from '../ecommerce/simulation';
import type { ActorView, CarrierStatus, ShiftGame } from './rules';
import { TARGET_TINT, actorSources, clickedNodes, markAnchor, pickTarget, sourceMarks, sourceTints, targetMarks, targetTints } from './menu';
import { MACHINES, moveLabel } from './scene';
import { actorActions } from './ring';

/** What the commands read from the game: its records, the crew, the truck loading at D3 and whether the shift is over. */
export interface ShiftCommandView {
  snapshot: EcommerceSnapshot;
  actors: readonly ActorView[];
  carriers: readonly CarrierStatus[];
  departing: boolean;
  over: boolean;
}

/** A command being given: the actor, whether Move is choosing, and the source once one is taken. */
export interface Commanding { actor: string; picking: boolean; source: string | null }

/** What a command did, or why the game refused it. */
export interface CommandMessage { text: string; tone: Tone }

export interface ShiftCommandsOptions {
  /** The game the commands go to; read on every command, so a new shift can replace it. */
  game(): ShiftGame;
  /** The game's latest records. */
  view: ShiftCommandView;
  /** The mounted renderer, which shows the tints and the ghosts; null until the canvas has one. */
  renderer: SceneRenderer | null;
  /** Publishes the game's records again right after a command changed them. */
  refresh(): void;
  /** Called when choosing starts or ends; the scene hides its problem markers while the visitor chooses. */
  onPicking(picking: boolean): void;
  /** The actor whose ring is open when the commands mount; none by default. */
  initialActor?: string;
}

/**
 * Cut-off's commands, shared by the game and the home page: a click on one of the crew opens its action ring; Move tints what
 * it can take, a click takes it and a click on a ghost brings it there. Escape goes back one step and a click elsewhere ends
 * the command. Must be used inside the scene's `DashboardProvider`; render `overlay` inside the viewport and pass `onPointer`
 * to its `SceneCanvas`.
 */
export function useShiftCommands({ game, view, renderer, refresh, onPicking, initialActor }: ShiftCommandsOptions) {
  const store = useSceneStore();
  const [commanding, setCommanding] = useState<Commanding | null>(initialActor ? { actor: initialActor, picking: false, source: null } : null);
  const [message, setMessage] = useState<CommandMessage | null>(null);

  // The sources of the commanded actor and the chosen source, read when the game's records change.
  const sources = useMemo(() => commanding ? actorSources(commanding.actor, view.snapshot, (subject, actor) => game().options(subject, actor), view.actors.flatMap(actor => actor.queue)) : [], [commanding, view, game]);
  const source = commanding?.source ? sources.find(item => item.node === commanding.source) : undefined;
  // Pills light the sources of the commanded actor, then the targets of the chosen source.
  // The card unfolds only in its first mount for a newly commanded actor, not when it mounts again for Move or a source.
  const ringKey = commanding ? `${commanding.actor}:${commanding.picking}:${commanding.source ?? ''}` : '', unfoldKey = useRef<string | null>(initialActor ? `new:${initialActor}` : null);
  if (commanding && unfoldKey.current === `new:${commanding.actor}`) unfoldKey.current = ringKey;
  const marks = useMemo(() => !commanding?.picking ? [] : source ? targetMarks(source, view.snapshot) : sourceMarks(sources), [commanding, source, sources, view]);
  const picking = !!commanding?.picking, pickingChanged = useRef(onPicking);
  pickingChanged.current = onPicking;
  useEffect(() => { pickingChanged.current(picking); }, [picking]);
  // The scene shows the command: what the actor can take is tinted; once a source is taken it stays tinted, and a ghost of the
  // material stands at each place it can go (a target that has to wait, such as a full pick face, is tinted instead). A click on
  // a ghost queues the move. Both are set again only when they change, not on every update of the records.
  const tints = useMemo<NodeHighlight[]>(() => !commanding?.picking ? [] : source ? targetTints(source, view.snapshot) : sourceTints(sources), [commanding, source, sources, view]);
  const ghosts = useMemo(() => source ? source.options.flatMap(option => (option.previews ?? []).map(target => ({ target: { ...target, color: TARGET_TINT } as PickTarget, move: option.move }))) : [], [source]);
  const tintKey = JSON.stringify(tints), ghostKey = JSON.stringify(ghosts.map(item => item.target)), ghostMoves = useRef(ghosts);
  ghostMoves.current = ghosts;
  useEffect(() => { if (renderer && !renderer.getDiagnostics().disposed) renderer.setHighlights(JSON.parse(tintKey) as NodeHighlight[]); }, [renderer, tintKey]);
  useEffect(() => {
    if (!renderer || renderer.getDiagnostics().disposed) return;
    const targets = JSON.parse(ghostKey) as PickTarget[];
    renderer.setPickTargets(targets.length ? targets : null, (_, index) => { const found = ghostMoves.current[index]; if (found) bringMove.current(found.move); });
  }, [renderer, ghostKey]);
  // A source that is gone (a pallet taken by someone else, a truck that left) falls back to choosing a source.
  useEffect(() => { if (commanding?.source && !source) setCommanding({ ...commanding, source: null }); }, [commanding, source]);

  /** Runs a command on the game and reports what it did or why it failed; returns whether it succeeded. */
  const command = (run: () => void, text: string) => {
    try { run(); setMessage({ text, tone: 'success' }); return true; } catch (failure) { setMessage({ text: failure instanceof Error ? failure.message : String(failure), tone: 'critical' }); return false; } finally { refresh(); }
  };
  const actorOf = (id: string) => view.actors.find(item => item.id === id);
  /** Ends the command: the ring hides and the selection clears. */
  const close = () => { setCommanding(null); store.select(null); };
  /** Command one of the crew: its menu opens over it. */
  const commandActor = (id: string) => { if (commanding?.actor !== id) unfoldKey.current = `new:${id}`; setCommanding({ actor: id, picking: false, source: null }); setMessage(null); store.select(id, 'keyboard'); };
  /** The ring's Move command: what the actor can take lights up, or goes dark again on a second press. */
  const toggleMove = () => { if (commanding) setCommanding({ actor: commanding.actor, picking: !commanding.picking, source: null }); setMessage(null); };
  /** Take a source: its targets light up. */
  const takeSource = (node: string) => { if (!commanding) return; setCommanding({ actor: commanding.actor, picking: true, source: node }); setMessage(null); };
  /** Queue the move to a target; the actor stays commanded for the next one. */
  const bring = (move: Move) => {
    if (!commanding) return;
    const actor = actorOf(commanding.actor);
    if (actor && command(() => game().move(actor.id, move), `${actor.label}: ${moveLabel(move)}.`)) setCommanding({ actor: actor.id, picking: false, source: null });
  };
  const bringMove = useRef(bring); bringMove.current = bring;
  /** Bring the chosen source to a lit target. */
  const bringTo = (key: string) => {
    const found = source && pickTarget(source, [key], game().snapshot());
    if (found && 'option' in found) bring(found.option.move);
  };
  // Escape goes back one step: from the targets to the sources, then out of the command.
  const back = useRef(() => {}); back.current = () => {
    if (commanding?.source) setCommanding({ ...commanding, source: null });
    else if (commanding?.picking) setCommanding({ ...commanding, picking: false });
    else if (commanding) close();
    else if (store.getSnapshot().selection) store.select(null);
  };
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') back.current(); };
    document.addEventListener('keydown', cancel); return () => document.removeEventListener('keydown', cancel);
  }, []);
  // A click on one of the crew commands it; while it is commanded, a click takes a tinted source, then picks a target (a click on a
  // ghost reaches bringTo through the renderer). A click anywhere else ends the command, so the ring hides, and selects as usual.
  const pointer = useRef<(event: ScenePointerEvent) => void>(() => {}); pointer.current = event => {
    if (event.type !== 'click' || view.over) return;
    const nodes = event.nodeId ? clickedNodes(event.nodeId, event.ancestors, game().snapshot()) : [];
    const actor = nodes.find(id => view.actors.some(item => item.id === id));
    if (actor) { event.preventSelection(); commandActor(actor); return; }
    if (!commanding) return;
    if (!commanding.picking) { /* a click elsewhere: the ring hides below */ }
    else if (!source) {
      const taken = sources.find(item => nodes.includes(item.node));
      if (taken) { event.preventSelection(); takeSource(taken.node); return; }
    } else {
      const found = pickTarget(source, nodes, game().snapshot());
      if (found && 'option' in found) { event.preventSelection(); bring(found.option.move); return; }
      if (found) { event.preventSelection(); setMessage({ text: `${found.refused.target}: ${found.refused.reason}`, tone: 'critical' }); return; }
    }
    setCommanding(null); setMessage(null);
  };
  const onPointer = useCallback((event: ScenePointerEvent) => pointer.current(event), []);

  const commanded = commanding && !view.over ? actorOf(commanding.actor) : undefined;
  const overlay: ReactNode = <>
    {/* The pills are the keyboard's way to take and bring: hidden until focused, so the scene shows only the tints and ghosts. */}
    {commanded && marks.map(mark => <NodeHtml key={`${mark.kind}:${mark.key}`} nodeId={markAnchor(mark.key)} className="co-ring-anchor co-pill-anchor">
      <ActionRing density="compact" tone={mark.kind === 'source' ? 'info' : 'success'} arc={0} label={mark.kind === 'source' ? `Take ${mark.label}` : `Bring here: ${mark.label}`} actions={[{
        // Sources are many, so they are round icons named by their tooltip; the few targets carry their names.
        id: mark.key, ...(mark.kind === 'source' ? {} : { label: mark.label }), icon: mark.kind === 'source' ? <Hand /> : <MapPin />,
        ariaLabel: mark.kind === 'source' ? `Take ${mark.label}` : `Bring here: ${mark.label}`,
        onSelect: () => { if (mark.kind === 'source') takeSource(mark.key); else bringTo(mark.key); },
      }]} />
    </NodeHtml>)}
    {/* Attached HTML stacks in attach order: the ring attaches again after the pills change, so it stays on top of them. */}
    {commanded && <NodeHtml key={ringKey} nodeId={commanded.id} className="co-ring-anchor">
      <ActionRing layout="card" density="compact" unfold={unfoldKey.current === ringKey} title={commanded.label} label={`Commands of ${commanded.label}`} tone={MACHINES.has(commanded.id) ? 'warning' : 'success'}
        actions={actorActions(commanded, view, game(), command, { picking: commanding!.picking, available: sources.length > 0, toggle: toggleMove })} />
    </NodeHtml>}
    {commanded && commanding!.picking && <div className="co-picking" role="status" aria-label="Giving a command">
      <Crosshair size={15} /><span><strong>{commanded.label}:</strong> {source ? `taking ${source.label} · click a ghost to bring it there` : sources.length ? 'click a tinted object to take' : 'nothing to take now'} · a click elsewhere ends · Escape goes back</span>
      <button type="button" onClick={() => back.current()}>{source ? 'Back' : 'Cancel'}</button>
    </div>}
  </>;

  return { commanding, sources, source, message, setMessage, command, commandActor, takeSource, close, onPointer, overlay };
}
