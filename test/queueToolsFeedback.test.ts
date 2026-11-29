import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VNode } from 'preact';
const harness = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, effects: [] as Array<() => void>, read: vi.fn(), maintain: vi.fn() }));
vi.mock('preact/hooks', () => ({
  useState(initial: unknown) { const i = harness.cursor++; harness.slots[i] ??= { value: initial }; return [harness.slots[i].value, (value: unknown) => { harness.slots[i].value = typeof value === 'function' ? value(harness.slots[i].value) : value; }]; },
  useRef(initial: unknown) { const i = harness.cursor++; return harness.slots[i] ??= { current: initial }; },
  useId() { return `test-${harness.cursor++}`; },
  useLayoutEffect() { harness.cursor++; },
  useEffect(setup: () => void | (() => void), dependencies: unknown[]) { const i = harness.cursor++, prior = harness.slots[i]; if (prior && dependencies.every((value, index) => Object.is(value, prior.dependencies[index]))) return; const slot = { dependencies, cleanup: undefined as void | (() => void) }; harness.slots[i] = slot; harness.effects.push(() => { prior?.cleanup?.(); slot.cleanup = setup(); }); }
}));
vi.mock('../webview-src/dashboard/cliMessageQueue', () => ({ readCliQueueStatuses: harness.read, maintainCliQueues: harness.maintain }));
import { QueueToolsMenuItem } from '../webview-src/dashboard/queueTools';
function nodes(value: unknown): VNode<any>[] { if (Array.isArray(value)) return value.flatMap(nodes); if (!value || typeof value !== 'object' || !('props' in value)) return []; const node = value as VNode<any>; return [node, ...(node.props.open === false ? [] : nodes(node.props.children))]; }
function text(value: unknown): string { if (Array.isArray(value)) return value.map(text).join(''); if (typeof value === 'string') return value; return value && typeof value === 'object' && 'props' in value ? text((value as VNode<any>).props.children) : ''; }
function render() { harness.cursor = 0; const result = nodes(QueueToolsMenuItem()); harness.effects.splice(0).forEach(effect => effect()); return result; }
async function flush() { for (let i = 0; i < 8; i++) await Promise.resolve(); }
beforeEach(() => { vi.useFakeTimers(); harness.slots = []; harness.effects = []; harness.read.mockReset(); harness.maintain.mockReset(); });
afterEach(() => { for (const slot of harness.slots) slot?.cleanup?.(); vi.useRealTimers(); });
it('shows incomplete enumeration as an error rather than an empty or successful queue result', async () => {
  const error = new Error('Saved queues could not be fully inspected.');
  harness.read.mockRejectedValue(error); harness.maintain.mockRejectedValue(error);
  render().find(node => node.type === 'button' && text(node.props.children) === 'Tools')!.props.onClick();
  render().find(node => node.type === 'button' && text(node.props.children).includes('Queue status'))!.props.onClick();
  render(); await flush();
  let view = render();
  expect(view.some(node => node.props.role === 'alert' && text(node.props.children).includes('could not be fully inspected'))).toBe(true);
  expect(view.some(node => text(node.props.children) === 'No saved message queues.')).toBe(false);
  view.find(node => node.type === 'button' && text(node.props.children) === 'Fix queues')!.props.onClick(); await flush();
  view = render();
  expect(view.some(node => node.props.class === 'queue-tools-notice is-error' && text(node.props.children).includes('Queue operation failed'))).toBe(true);
  expect(view.some(node => node.props.class === 'queue-tools-notice is-success')).toBe(false);
});
