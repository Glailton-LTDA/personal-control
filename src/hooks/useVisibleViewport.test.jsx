import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import useVisibleViewport from './useVisibleViewport';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.documentElement.removeAttribute('style');
});
const read = (key) => document.documentElement.style.getPropertyValue(key);
function setup(viewport) {
  vi.useFakeTimers();
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('requestAnimationFrame', (cb) => setTimeout(cb, 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  return renderHook(useVisibleViewport);
}
it('follows keyboard height and viewport pan, coalesces updates and restores previous values', () => {
  const viewport = new EventTarget();
  viewport.height = 800;
  viewport.offsetTop = 0;
  document.documentElement.style.setProperty('--keyboard-inset', '12px');
  const { unmount } = setup(viewport);
  expect(read('--visible-viewport-height')).toBe('800px');
  viewport.height = 320;
  viewport.offsetTop = 40;
  viewport.dispatchEvent(new Event('resize'));
  viewport.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(16);
  expect(read('--visible-viewport-height')).toBe('320px');
  expect(read('--visible-viewport-top')).toBe('40px');
  expect(read('--keyboard-inset')).toBe('440px');
  viewport.dispatchEvent(new Event('resize'));
  unmount();
  vi.runAllTimers();
  expect(read('--keyboard-inset')).toBe('12px');
  expect(read('--visible-viewport-height')).toBe('');
  viewport.dispatchEvent(new Event('scroll'));
  vi.runAllTimers();
  expect(read('--visible-viewport-height')).toBe('');
});
it('works without visualViewport and removes window listeners on unmount', () => {
  const { unmount } = setup(undefined);
  expect(read('--visible-viewport-height')).toBe('800px');
  window.innerHeight = 500;
  window.dispatchEvent(new Event('resize'));
  vi.runAllTimers();
  expect(read('--visible-viewport-height')).toBe('500px');
  expect(read('--keyboard-inset')).toBe('0px');
  unmount();
  window.dispatchEvent(new Event('resize'));
  vi.runAllTimers();
  expect(read('--visible-viewport-height')).toBe('');
});
