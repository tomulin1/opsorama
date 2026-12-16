'use client';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { QUALITY_LEVELS, type QualityLevel, type SceneStore } from '@opsorama/core';
import type { RendererPlugin } from '@opsorama/three';

/** Each viewport edits its own store. Only offer plugin effects the scene actually mounted. */
export function HudGraphics({ store, plugins }: { store: SceneStore; plugins?: readonly RendererPlugin[] }) {
  const [open, setOpen] = useState(false), id = useId();
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const read = () => store.getSnapshot().settings;
  const settings = useSyncExternalStore(store.subscribe, read, read);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  const low = settings.quality === 'low';
  const toggle = (key: 'ambientOcclusion' | 'roomReflections' | 'contactShadows' | 'shadows', label: string, disabled = false) =>
    <label>{label}<input type="checkbox" checked={!disabled && settings[key]} disabled={disabled}
      onChange={event => store.configure({ [key]: event.target.checked })} /></label>;
  const contact = plugins?.some(plugin => plugin.name === 'contact-shadows');
  const reflections = plugins?.some(plugin => plugin.name === 'room-environment');
  return <div ref={root} className="hud-graphics">
    <button ref={button} type="button" aria-label="Graphics" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <SlidersHorizontal size={15} aria-hidden="true" /><span>Graphics</span>
    </button>
    {open && <div className="hud-graphics-menu" id={id} role="group" aria-label="Graphics settings">
      <label>Quality<select value={settings.quality} onChange={event => store.configure({ quality: event.target.value as QualityLevel })}>
        {QUALITY_LEVELS.map(level => <option key={level} value={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}
      </select></label>
      {toggle('ambientOcclusion', 'Ambient occlusion', low)}
      {reflections && toggle('roomReflections', 'Room reflections', low)}
      {toggle('shadows', 'Shadows')}
      {contact && toggle('contactShadows', 'Contact shadows', !settings.shadows)}
      {low && <p>Choose Balanced or High to use ambient occlusion{reflections ? ' and reflections' : ''}.</p>}
      {contact && !settings.shadows && <p>Enable shadows to use contact shadows.</p>}
    </div>}
  </div>;
}
