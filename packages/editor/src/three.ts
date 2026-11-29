/**
 * @opsorama/editor/three: editor tools for the Three.js renderer of `@opsorama/three`. Kept in its own entry point, so the
 * editor core (`@opsorama/editor`) stays free of Three.js and the DOM.
 */
import * as THREE from 'three';
import type { SceneNode, Vec3 } from '@opsorama/core';
import type { RendererPlugin } from '@opsorama/three';
import { dragMoves, type DragItem, type EditorDragMove } from './view';

export type { EditorDragMove } from './view';

/** A drag reported by `createEditorDragPlugin`. */
export interface EditorDragEvent {
  /**
   * `move`: new positions while the pointer moves, at most once per animation frame. `end`: the button was released after a
   * move; `moves` are the final positions. `cancel`: Escape (handled in the capture phase, marked with `preventDefault`) or a cancelled pointer ended the drag; restore the positions from
   * before the drag (for example undo the drag's grouped transaction). A press that never moves reports nothing.
   */
  phase: 'move' | 'end' | 'cancel';
  /** The node under the pointer when the drag started. */
  primaryId: string;
  moves: readonly EditorDragMove[];
}

export interface EditorDragOptions {
  /** IDs that a press may drag, read at every press: usually the editor selection. */
  draggable(): readonly string[];
  /** The current node with this ID, read at every press for its `position` and `parentId`. */
  node(id: string): SceneNode | undefined;
  /** Grid step in metres for x and z of the node under the pointer; 0 turns snapping off. Read at every move. */
  gridStep(): number;
  /** Receives the drag. Errors are reported to the renderer's `onError`. */
  onDrag(event: EditorDragEvent): void;
}

/** Pointer travel in CSS pixels before a press becomes a drag, so a click on a selected node stays a click. */
export const DRAG_THRESHOLD_PX = 4;

/**
 * A renderer plugin that moves draggable nodes over the ground with the primary pointer button. A press on a draggable node
 * (one returned by `draggable`, without an `attachment`, and not inside another dragged node) starts a drag: the renderer
 * does not pan, select or report that press. A press elsewhere, with Shift, Ctrl, Alt or Meta, or with another button
 * reaches the renderer as usual. Nodes move in x and z on the horizontal plane through the pressed point; the node under the
 * pointer snaps to `gridStep`, the others keep their offsets. The plugin changes nothing itself: the host commits `moves`,
 * for example as transactions with one `group` per drag. Cleanup removes every listener and ends a drag in progress.
 */
export function createEditorDragPlugin(options: EditorDragOptions): RendererPlugin {
  return {
    name: 'opsorama-editor-drag',
    setup(context) {
      const { container } = context, canvas = context.renderer.domElement;
      const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
      let drag: { pointerId: number; primaryId: string; items: DragItem[]; plane: THREE.Plane; origin: THREE.Vector3; startX: number; startY: number; moved: boolean; frame: number; last: { x: number; y: number } | null } | null = null;

      const aim = (clientX: number, clientY: number) => {
        const rect = canvas.getBoundingClientRect();
        pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
        raycaster.setFromCamera(pointer, context.camera());
      };
      const report = (event: EditorDragEvent) => { try { options.onDrag(event); } catch (error) { context.reportError(error); } };
      const vector = (value: THREE.Vector3): Vec3 => [value.x, value.y, value.z];
      /** Displacement conversions between world space and the parent space of `parentId`. */
      const spaceOf = (parentId: string | undefined, start: Vec3): Pick<DragItem, 'toLocal' | 'toWorld'> => {
        const parent = parentId ? context.nodeObject(parentId) : null;
        if (!parent) return { toLocal: delta => delta, toWorld: delta => delta };
        parent.updateWorldMatrix(true, false);
        const startLocal = new THREE.Vector3(...start), startWorld = parent.localToWorld(startLocal.clone());
        return {
          toLocal: delta => vector(parent.worldToLocal(startWorld.clone().add(new THREE.Vector3(...delta))).sub(startLocal)),
          toWorld: delta => vector(parent.localToWorld(startLocal.clone().add(new THREE.Vector3(...delta))).sub(startWorld)),
        };
      };

      const finish = (phase: 'end' | 'cancel', moves?: readonly EditorDragMove[]) => {
        if (!drag) return;
        const current = drag; drag = null;
        cancelAnimationFrame(current.frame);
        if (container.hasPointerCapture?.(current.pointerId)) container.releasePointerCapture(current.pointerId);
        if (current.moved) report({ phase, primaryId: current.primaryId, moves: phase === 'cancel' ? [] : moves ?? [] });
      };
      const movesAt = (x: number, y: number) => {
        if (!drag) return [];
        aim(x, y);
        const hit = raycaster.ray.intersectPlane(drag.plane, new THREE.Vector3());
        if (!hit) return null;
        return dragMoves(drag.items, drag.primaryId, vector(hit.sub(drag.origin)), Math.max(0, options.gridStep() || 0));
      };

      const down = (event: PointerEvent) => {
        if (drag || event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
        const ids = new Set(options.draggable());
        const nodes = [...ids].map(id => options.node(id)).filter((node): node is SceneNode => !!node && !node.attachment);
        // A node inside another dragged node moves with it.
        const inside = (node: SceneNode) => { for (let parent = node.parentId; parent; parent = options.node(parent)?.parentId) if (ids.has(parent)) return true; return false; };
        const movable = nodes.filter(node => !inside(node));
        if (!movable.length) return;
        aim(event.clientX, event.clientY);
        let best: { id: string; point: THREE.Vector3; distance: number } | null = null;
        for (const node of movable) {
          const object = context.nodeObject(node.id);
          if (!object) continue;
          const hit = raycaster.intersectObject(object, true).find(item => item.object.visible || (item.object as THREE.Mesh).isMesh);
          if (hit && (!best || hit.distance < best.distance)) best = { id: node.id, point: hit.point.clone(), distance: hit.distance };
        }
        if (!best) return;
        event.stopPropagation(); event.preventDefault();
        container.setPointerCapture?.(event.pointerId);
        const items = movable.map(node => { const start = (node.position ?? [0, 0, 0]) as Vec3; return { id: node.id, start, ...spaceOf(node.parentId, start) }; });
        drag = { pointerId: event.pointerId, primaryId: best.id, items, plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -best.point.y), origin: best.point, startX: event.clientX, startY: event.clientY, moved: false, frame: 0, last: null };
      };
      const move = (event: PointerEvent) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.stopPropagation();
        if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return;
        drag.moved = true; drag.last = { x: event.clientX, y: event.clientY };
        if (drag.frame) return;
        drag.frame = requestAnimationFrame(() => {
          if (!drag?.last) return;
          drag.frame = 0;
          const moves = movesAt(drag.last.x, drag.last.y);
          if (moves) report({ phase: 'move', primaryId: drag.primaryId, moves });
        });
      };
      const up = (event: PointerEvent) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.stopPropagation();
        finish('end', drag.moved ? movesAt(event.clientX, event.clientY) ?? [] : []);
      };
      const cancel = (event: PointerEvent) => { if (drag && event.pointerId === drag.pointerId) finish('cancel'); };
      // Escape ends the drag before other keyboard handlers run; they see `defaultPrevented`.
      const key = (event: KeyboardEvent) => { if (drag && event.key === 'Escape') { event.preventDefault(); finish('cancel'); } };
      // Capture listeners on the container run before the canvas listeners of the camera and the pointer reporting.
      const listeners: [EventTarget, string, EventListener, boolean][] = [
        [container, 'pointerdown', down as EventListener, true], [container, 'pointermove', move as EventListener, true],
        [container, 'pointerup', up as EventListener, true], [container, 'pointercancel', cancel as EventListener, true],
        [container, 'lostpointercapture', cancel as EventListener, true], [window, 'keydown', key as EventListener, true],
      ];
      for (const [target, type, listener, capture] of listeners) target.addEventListener(type, listener, capture);
      return () => {
        finish('cancel');
        for (const [target, type, listener, capture] of listeners) target.removeEventListener(type, listener, capture);
      };
    },
  };
}
