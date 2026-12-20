/** Captchas (src/browser/captcha): DataDome's slider frame, read from its own DOM. */

/** A canvas's RGBA pixels, base64: Node decodes them (gap.ts). */
export interface CanvasPixels {
  width: number;
  height: number;
  rgba: string;
}

export interface DataDomeState {
  /** `simple`: slide to the target box at the end; `puzzle`: carry the piece into its gap. */
  mode: "simple" | "puzzle";
  /** What /captcha/check said: the frame marks it `captcha-success` or `captcha-error`. */
  result: "success" | "error" | null;
  /** The puzzle's width in CSS px (DataDome's `options.width`, the canvas's width). */
  width: number;
  /** CSS px per canvas px. */
  scale: number;
  /** Simple: the target box's left, from the track's left, CSS px. */
  target: number | null;
  /** Timed out (60 s): a Retry link in place of the slider. */
  retry: boolean;
  /** Puzzle: the background and the piece, once both are drawn; null before. */
  bg: CanvasPixels | null;
  piece: CanvasPixels | null;
}

function pixelsOf(c: HTMLCanvasElement | undefined): CanvasPixels | null {
  if (!c?.width || !c.height) return null;
  const data = c.getContext("2d")?.getImageData(0, 0, c.width, c.height).data;
  if (!data) return null;
  let bin = "";
  for (let i = 0; i < data.length; i += 0x8000)
    bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return { width: c.width, height: c.height, rgba: btoa(bin) };
}

/** DataDome's challenge, from inside its frame: `el` is `#captcha__element`. */
export function dataDomeState(el: Element): DataDomeState {
  const doc = el.ownerDocument;
  const simple = !!doc.querySelector("#captcha__frame.simple");
  const [bg, block] = [...doc.querySelectorAll<HTMLCanvasElement>("#captcha__puzzle canvas")];
  const track = doc.querySelector(".sliderContainer")?.getBoundingClientRect();
  const goal = doc.querySelector(".sliderTarget")?.getBoundingClientRect();
  const width = bg?.width || track?.width || 280;
  const shown = bg?.getBoundingClientRect().width;
  return {
    mode: simple ? "simple" : "puzzle",
    result: el.classList.contains("captcha-success")
      ? "success"
      : el.classList.contains("captcha-error")
        ? "error"
        : null,
    width,
    scale: shown && bg?.width ? shown / bg.width : 1,
    target: simple && track && goal?.width ? goal.left - track.left : null,
    retry: !!doc.querySelector(".retryLink"),
    bg: simple ? null : pixelsOf(bg),
    piece: simple ? null : pixelsOf(block),
  };
}
