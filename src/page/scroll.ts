/** Scroll measures (src/browser/page-scroll.ts). */

export interface Measure {
  top: number;
  height: number;
  nodes: number;
}

function measureFrom(el: Element | null): Measure {
  let pane: Element = document.scrollingElement ?? document.documentElement;
  for (let e = el; e; e = e.parentElement) {
    if (
      /auto|scroll|overlay/.test(getComputedStyle(e).overflowY) &&
      e.scrollHeight > e.clientHeight + 1
    ) {
      pane = e;
      break;
    }
  }
  return {
    top: pane.scrollTop,
    height: pane.scrollHeight,
    nodes: document.getElementsByTagName("*").length,
  };
}

/** The page's scroll: top, height, element count. */
export function page(): Measure {
  return measureFrom(null);
}

/** The pane that scrolls for `el` (itself or its nearest scrolling parent), else the page. */
export function paneOf(el: Element): Measure {
  return measureFrom(el);
}
