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
  /** Label of the snap target the node under the pointer stands on, when it snapped to one instead of the grid. */
  snappedTo?: string;
}

/** A world point that a dragged node snaps to, such as a declared anchor of another node (`SceneRenderer.getAnchor`). */
export interface EditorSnapTarget {
  /** World position in metres; only x and z are used. */
  point: Vec3;
  /** Shown to the person, such as `rack-2 · front`. */
  label: string;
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
  /**
   * Points the node under the pointer snaps to, read once at every press; leave out the dragged nodes' own points. Within
   * `snapRadius` of a point, the node's origin lands on it in x and z instead of on the grid. Default: none.
   */
  snapTargets?(): readonly EditorSnapTarget[];
  /** Distance in metres within which a snap target wins over the grid. Default 0.6. */
  snapRadius?: number;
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
      let drag: { pointerId: number; primaryId: string; items: DragItem[]; plane: THREE.Plane; origin: THREE.Vector3; startX: number; startY: number; moved: boolean; frame: number; last: { x: number; y: number } | null; primaryWorld: THREE.Vector3; targets: readonly EditorSnapTarget[] } | null = null;
      const snapRadius = options.snapRadius ?? 0.6;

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

      const finish = (phase: 'end' | 'cancel', moves?: { moves: readonly EditorDragMove[]; snappedTo?: string }) => {
        if (!drag) return;
        const current = drag; drag = null;
        cancelAnimationFrame(current.frame);
        if (container.hasPointerCapture?.(current.pointerId)) container.releasePointerCapture(current.pointerId);
        if (current.moved) report({ phase, primaryId: current.primaryId, moves: phase === 'cancel' ? [] : moves?.moves ?? [], ...(phase === 'end' && moves?.snappedTo ? { snappedTo: moves.snappedTo } : {}) });
      };
      /** Moves for a pointer position: the nearest snap target within reach, otherwise the grid. */
      const movesAt = (x: number, y: number): { moves: EditorDragMove[]; snappedTo?: string } | null => {
        if (!drag) return null;
        aim(x, y);
        const hit = raycaster.ray.intersectPlane(drag.plane, new THREE.Vector3());
        if (!hit) return null;
        const delta = hit.sub(drag.origin), wanted = drag.primaryWorld.clone().add(delta);
        let best: EditorSnapTarget | null = null, distance = snapRadius;
        for (const target of drag.targets) { const gap = Math.hypot(target.point[0] - wanted.x, target.point[2] - wanted.z); if (gap <= distance) { best = target; distance = gap; } }
        if (best) return { moves: dragMoves(drag.items, drag.primaryId, [best.point[0] - drag.primaryWorld.x, 0, best.point[2] - drag.primaryWorld.z], 0), snappedTo: best.label };
        return { moves: dragMoves(drag.items, drag.primaryId, vector(delta), Math.max(0, options.gridStep() || 0)) };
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
        event.stopImmediatePropagation(); event.preventDefault();
        container.setPointerCapture?.(event.pointerId);
        const items = movable.map(node => { const start = (node.position ?? [0, 0, 0]) as Vec3; return { id: node.id, start, ...spaceOf(node.parentId, start) }; });
        const primaryWorld = context.nodeObject(best.id)!.getWorldPosition(new THREE.Vector3());
        let targets: readonly EditorSnapTarget[] = [];
        try { targets = options.snapTargets?.() ?? []; } catch (error) { context.reportError(error); }
        drag = { pointerId: event.pointerId, primaryId: best.id, items, plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -best.point.y), origin: best.point, startX: event.clientX, startY: event.clientY, moved: false, frame: 0, last: null, primaryWorld, targets };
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
          const result = movesAt(drag.last.x, drag.last.y);
          if (result) report({ phase: 'move', primaryId: drag.primaryId, moves: result.moves, ...(result.snappedTo ? { snappedTo: result.snappedTo } : {}) });
        });
      };
      const up = (event: PointerEvent) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.stopPropagation();
        finish('end', drag.moved ? movesAt(event.clientX, event.clientY) ?? undefined : undefined);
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

/** A turn from `createEditorRotateHandlePlugin`, in the node's parent space. */
export interface EditorRotateEvent {
  /** `move` while dragging (at most once per frame), `end` on release after a move, `cancel` on Escape or a cancelled pointer. */
  phase: 'move' | 'end' | 'cancel';
  id: string;
  /** The node's new `rotation`: only the heading (y) changes. Absent for `cancel`. */
  rotation?: Vec3;
}

export interface EditorRotateHandleOptions {
  /** The node that shows the ring, read every frame: usually the primary selection; null hides it. */
  target(): string | null;
  /** The current node with this ID, read at every press for its `rotation`. */
  node(id: string): SceneNode | undefined;
  /** Rotation step in radians while turning; 0 turns freely. Shift turns freely too. Read at every move. Default π/12 (15°). */
  rotationStep?(): number;
  /** Receives the turns. Errors are reported to the renderer's `onError`. */
  onChange(event: EditorRotateEvent): void;
  /** Ring color, a CSS color. Default `#3fd0ff`. */
  ringColor?: string;
}

/**
 * A renderer plugin that draws a ring on the floor around one node and turns the node about y (its heading) when the ring
 * is dragged. Nodes stand on the floor, so there is no height handle. The ring keeps a constant width on screen, draws over
 * the scene, changes the cursor on hover and takes the press before the renderer and `createEditorDragPlugin` (list this
 * plugin first in `plugins`). Like the drag plugin it changes nothing itself: commit `rotation` as grouped transactions and
 * undo the group on `cancel`. Cleanup removes the ring, its geometry and materials, and every listener.
 */
export function createEditorRotateHandlePlugin(options: EditorRotateHandleOptions): RendererPlugin {
  return {
    name: 'opsorama-editor-rotate-handle',
    setup(context) {
      const { container } = context, canvas = context.renderer.domElement;
      const ringMaterial = new THREE.MeshBasicMaterial({ color: options.ringColor ?? '#3fd0ff', transparent: true, opacity: 0.85, depthTest: false, depthWrite: false });
      const ringGeometry = new THREE.TorusGeometry(1, 0.035, 10, 96).rotateX(Math.PI / 2);
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      // A wide invisible hit shape makes the thin ring easy to grab.
      const hitMaterial = new THREE.MeshBasicMaterial({ visible: false });
      const ringHitGeometry = new THREE.TorusGeometry(1, 0.12, 6, 48).rotateX(Math.PI / 2);
      const ringHit = new THREE.Mesh(ringHitGeometry, hitMaterial);
      ring.add(ringHit);
      ring.name = 'opsorama-editor-rotate-handle'; ring.visible = false;
      ring.renderOrder = 999; ring.traverse(item => { item.renderOrder = 999; });
      context.scene.add(ring);

      const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(), box = new THREE.Box3(), size = new THREE.Vector3(), centre = new THREE.Vector3();
      let shownFor: string | null = null, hover = false;
      let active: { id: string; pointerId: number; plane: THREE.Plane; pivot: THREE.Vector3; startAngle: number; startRotation: Vec3; moved: boolean; frame: number; last: PointerEvent | null } | null = null;

      const aim = (event: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
        raycaster.setFromCamera(pointer, context.camera());
      };
      const report = (event: EditorRotateEvent) => { try { options.onChange(event); } catch (error) { context.reportError(error); } };
      /** World length of one CSS pixel at a world point, for a constant on-screen size. */
      const pixel = (at: THREE.Vector3) => {
        const camera = context.camera(), height = canvas.clientHeight || 1;
        if ((camera as THREE.OrthographicCamera).isOrthographicCamera) { const ortho = camera as THREE.OrthographicCamera; return (ortho.top - ortho.bottom) / ortho.zoom / height; }
        const perspective = camera as THREE.PerspectiveCamera;
        return 2 * Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2) * perspective.position.distanceTo(at) / height;
      };
      const place = () => {
        let id: string | null = null;
        try { id = options.target(); } catch (error) { context.reportError(error); }
        const object = id ? context.nodeObject(id) : null;
        if (!id || !object) { ring.visible = false; shownFor = null; return; }
        box.setFromObject(object);
        if (box.isEmpty()) { ring.visible = false; shownFor = null; return; }
        object.getWorldPosition(centre);
        box.getSize(size);
        const unit = pixel(centre);
        ring.position.set(centre.x, box.min.y + 0.02, centre.z); ring.scale.setScalar(Math.max(Math.hypot(size.x, size.z) / 2 + 14 * unit, 34 * unit));
        ring.visible = true; shownFor = id;
        ringMaterial.opacity = hover || active ? 1 : 0.8;
      };
      const stopFrames = context.onFrame(place);

      const onRing = (event: PointerEvent): boolean => {
        if (!ring.visible) return false;
        aim(event);
        ring.updateMatrixWorld(true);
        const hit = raycaster.intersectObject(ringHit, false)[0];
        if (!hit) return false;
        // The wide grab area passes behind the node: when the node is in front, only the drawn ring counts, so a press on the
        // node itself still drags it.
        const object = shownFor ? context.nodeObject(shownFor) : null, nodeHit = object ? raycaster.intersectObject(object, true)[0] : undefined;
        return !(nodeHit && nodeHit.distance < hit.distance && !raycaster.intersectObject(ring, false).length);
      };
      const angleOf = (point: THREE.Vector3, pivot: THREE.Vector3) => Math.atan2(-(point.z - pivot.z), point.x - pivot.x);
      const fixed = (value: number) => Number(value.toFixed(6)) || 0;

      const compute = (event: PointerEvent): Vec3 | null => {
        if (!active) return null;
        aim(event);
        const hit = raycaster.ray.intersectPlane(active.plane, new THREE.Vector3());
        if (!hit) return null;
        const step = event.shiftKey ? 0 : options.rotationStep?.() ?? Math.PI / 12;
        const turned = active.startRotation[1] + angleOf(hit, active.pivot) - active.startAngle, yaw = step > 0 ? Math.round(turned / step) * step : turned;
        return [active.startRotation[0], fixed(Math.atan2(Math.sin(yaw), Math.cos(yaw))), active.startRotation[2]];
      };
      const finish = (phase: 'end' | 'cancel', event?: PointerEvent) => {
        if (!active) return;
        const current = active, rotation = phase === 'end' && event ? compute(event) ?? undefined : undefined; active = null;
        cancelAnimationFrame(current.frame);
        if (container.hasPointerCapture?.(current.pointerId)) container.releasePointerCapture(current.pointerId);
        if (current.moved) report(phase === 'cancel' ? { phase, id: current.id } : { phase, id: current.id, rotation });
      };

      const down = (event: PointerEvent) => {
        if (active || event.button !== 0 || !shownFor || !onRing(event)) return;
        const node = options.node(shownFor);
        if (!node) return;
        event.stopImmediatePropagation(); event.preventDefault();
        container.setPointerCapture?.(event.pointerId);
        const pivot = ring.position.clone(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -pivot.y);
        const start = raycaster.ray.intersectPlane(plane, new THREE.Vector3()) ?? raycaster.intersectObject(ringHit, false)[0].point;
        active = { id: shownFor, pointerId: event.pointerId, plane, pivot, startAngle: angleOf(start, pivot), startRotation: (node.rotation ?? [0, 0, 0]) as Vec3, moved: false, frame: 0, last: null };
      };
      const move = (event: PointerEvent) => {
        if (!active) {
          const next = !event.buttons && onRing(event);
          if (next !== hover) { hover = next; container.style.cursor = next ? 'grab' : ''; }
          return;
        }
        if (event.pointerId !== active.pointerId) return;
        event.stopImmediatePropagation();
        active.moved = true; active.last = event;
        if (active.frame) return;
        active.frame = requestAnimationFrame(() => {
          if (!active?.last) return;
          active.frame = 0;
          const rotation = compute(active.last);
          if (rotation) report({ phase: 'move', id: active.id, rotation });
        });
      };
      const up = (event: PointerEvent) => { if (active && event.pointerId === active.pointerId) { event.stopImmediatePropagation(); finish('end', event); } };
      const cancel = (event: PointerEvent) => { if (active && event.pointerId === active.pointerId) finish('cancel'); };
      const key = (event: KeyboardEvent) => { if (active && event.key === 'Escape') { event.preventDefault(); finish('cancel'); } };
      const listeners: [EventTarget, string, EventListener, boolean][] = [
        [container, 'pointerdown', down as EventListener, true], [container, 'pointermove', move as EventListener, true],
        [container, 'pointerup', up as EventListener, true], [container, 'pointercancel', cancel as EventListener, true],
        [container, 'lostpointercapture', cancel as EventListener, true], [window, 'keydown', key as EventListener, true],
      ];
      for (const [target, type, listener, capture] of listeners) target.addEventListener(type, listener, capture);
      return () => {
        finish('cancel');
        stopFrames();
        for (const [target, type, listener, capture] of listeners) target.removeEventListener(type, listener, capture);
        container.style.cursor = '';
        context.scene.remove(ring);
        for (const geometry of [ringGeometry, ringHitGeometry]) geometry.dispose();
        for (const material of [ringMaterial, hitMaterial]) material.dispose();
      };
    },
  };
}

/** The plugin and the capture function of `createEditorCapturePlugin`. */
export interface EditorCapture {
  /** Pass it in the renderer's `plugins`. */
  plugin: RendererPlugin;
  /**
   * Draws the current frame and returns it as a PNG data URL (`data:image/png;base64,...`), at the canvas's pixel size.
   * HTML overlays such as node labels are not part of the image. Throws until the renderer has set the plugin up.
   */
  capture(): string;
}

/**
 * Captures the editor's view as an image, for the bridge command `opsorama editor capture`. It draws one frame and reads the
 * canvas in the same task, so the renderer needs no `preserveDrawingBuffer`.
 */
export function createEditorCapturePlugin(): EditorCapture {
  let context: Parameters<RendererPlugin['setup']>[0] | null = null;
  return {
    plugin: { name: 'editor-capture', setup(value) { context = value; return () => { context = null; }; } },
    capture() {
      if (!context) throw new Error('The view cannot be captured before the renderer is ready. Wait for SceneRenderer.loaded, then capture again.');
      context.renderer.render(context.scene, context.camera());
      return context.renderer.domElement.toDataURL('image/png');
    },
  };
}
