/**
 * @opsorama/editor: framework-free editing sessions over Opsorama scene definitions. Every change is a JSON operation,
 * committed in validated all-or-nothing transactions with undo, redo, multi-selection and previews. People, AI models and
 * file reloads use the same operations. No DOM, Three.js, React or Vue imports. See docs/SCENE_EDITOR.md.
 */
export { EDITOR_RULES, EditorError, type EditorProblem, type EditorRule } from './problems';
export { diffNodes, type AddOperation, type NodeChanges, type NodeFieldChanges, type RemoveOperation, type RenameOperation, type SceneOperation, type SettingsOperation, type UpdateOperation } from './operations';
export { createEditorSession, type EditorDocument, type EditorHistoryEntry, type EditorOrigin, type EditorPreview, type EditorResult, type EditorSession, type EditorSessionOptions, type EditorSnapshot, type EditorTransaction } from './session';
export { dragMoves, editorViewNodes, type DragItem, type EditorDragMove } from './view';
export { alignOperations, arrayOperations, distributeOperations, groupOperations, MAX_ARRAY_COPIES, placeOnFloor, reparentOperations, ungroupOperations, uniqueNodeId, worldPose, type ArrayLayout, type FloorPlacement, type GroundAxis, type GroundPose } from './arrange';
export { changesSettings, EDITOR_BRIDGE_PROTOCOL, operationNodeIds, type BridgeApplyRequest, type BridgeApplyResult, type BridgeDocument, type BridgeEvent, type BridgeReply, type BridgeRequest, type BridgeState, type BridgeUpdate } from './bridge';
