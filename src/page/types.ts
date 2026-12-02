/** Data that crosses between Node and the page: JSON only, no DOM types (both projects import it). */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}
