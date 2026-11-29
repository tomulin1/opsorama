import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString as renderReact } from 'react-dom/server';
import { createSSRApp, defineComponent, effectScope, h } from 'vue';
import { renderToString as renderVue } from 'vue/server-renderer';
import { pollingSource, pushSource, staticSource } from '@opsorama/core/data';
import { manualSource } from '@opsorama/core/data/testing';
import { useDataset as useReactDataset, useSource as useReactSource } from '@opsorama/react/data';
// Vue composables, aliased so the React hook lint rules do not apply to them.
import { useDataset as vueDataset, useSource as vueSource } from '@opsorama/vue/data';

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('React data hooks', () => {
  it('render the initial value on the server without starting the source', async () => {
    const load = vi.fn(async () => 5);
    function Orders() {
      const source = useReactSource(() => pollingSource(load, { interval: 1000, initial: 3 }));
      const count = useReactDataset(source, snapshot => snapshot.value);
      const connection = useReactDataset(source).connection;
      return createElement('p', null, `${count} orders, ${connection}`);
    }
    expect(renderReact(createElement(Orders))).toContain('3 orders, live');
    expect(load).not.toHaveBeenCalled();
  });

  it('rejects an invalid throttle', () => {
    function Probe() { useReactDataset(staticSource(1), undefined, { throttle: -1 }); return null; }
    expect(() => renderReact(createElement(Probe))).toThrow(/throttle must be/);
  });
});

describe('Vue data composables', () => {
  it('render the initial value on the server without starting the source', async () => {
    const load = vi.fn(async () => 5);
    const Orders = defineComponent({
      setup() {
        const source = vueSource(() => pollingSource(load, { interval: 1000, initial: 3 }));
        const count = vueDataset(source, snapshot => snapshot.value);
        return () => h('p', `${count.value} orders`);
      },
    });
    expect(await renderVue(createSSRApp(Orders))).toContain('3 orders');
    expect(load).not.toHaveBeenCalled();
  });

  it('follow the source in an effect scope and stop listening and dispose when the scope ends', async () => {
    const scope = effectScope(), source = manualSource<number>({ initial: 1 });
    let created: ReturnType<typeof manualSource<number>> | undefined;
    const [value, connection] = scope.run(() => {
      created = vueSource(() => manualSource<number>());
      return [vueDataset(source, snapshot => snapshot.value), vueDataset(source, snapshot => snapshot.connection)];
    })!;
    expect(source.running).toBe(true);
    source.publish(2); await flush();
    expect(value.value).toBe(2);
    source.fail('down'); await flush();
    expect([value.value, connection.value]).toEqual([2, 'stale']);
    scope.stop();
    source.publish(9); await flush();
    expect(value.value).toBe(2);
    expect(() => created!.subscribe(() => {})).toThrow(/disposed/);
  });

  it('throttle updates leading and trailing', async () => {
    vi.useFakeTimers();
    try {
      const scope = effectScope(), source = pushSource<number>({ initial: 0 });
      const value = scope.run(() => vueDataset(source, snapshot => snapshot.value, { throttle: 100 }))!;
      source.publish(1); await flush();
      expect(value.value).toBe(1);
      source.publish(2); await flush();
      source.publish(3); await flush();
      expect(value.value).toBe(1);
      vi.advanceTimersByTime(100);
      expect(value.value).toBe(3);
      scope.stop();
    } finally { vi.useRealTimers(); }
  });
});
