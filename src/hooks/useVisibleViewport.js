import { useEffect } from 'react';

// One listener per authenticated application, independent of data fetching.
// visualViewport follows the keyboard on browsers where 100vh does not.
export default function useVisibleViewport() {
  useEffect(() => {
    const style = document.documentElement.style;
    const keys = [
      '--visible-viewport-height',
      '--visible-viewport-top',
      '--keyboard-inset',
    ];
    const previous = keys.map((key) => style.getPropertyValue(key));
    const viewport = window.visualViewport;
    let frame;
    const update = () => {
      const height = viewport?.height ?? window.innerHeight;
      const top = viewport?.offsetTop ?? 0;
      style.setProperty(keys[0], `${height}px`);
      style.setProperty(keys[1], `${top}px`);
      style.setProperty(
        keys[2],
        `${Math.max(0, window.innerHeight - height - top)}px`
      );
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('resize', schedule);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
      keys.forEach((key, i) =>
        previous[i]
          ? style.setProperty(key, previous[i])
          : style.removeProperty(key)
      );
    };
  }, []);
}
