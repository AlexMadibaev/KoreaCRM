import { useEffect } from 'react';

// iOS/Android can leave 100vh unchanged when the keyboard opens. Dialogs must
// use the actual visible rectangle so their submit and close controls stay reachable.
export function useVisualViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty('--pos-visible-height', `${viewport?.height ?? window.innerHeight}px`);
      root.style.setProperty('--pos-visible-top', `${viewport?.offsetTop ?? 0}px`);
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      root.style.removeProperty('--pos-visible-height');
      root.style.removeProperty('--pos-visible-top');
    };
  }, []);
}
