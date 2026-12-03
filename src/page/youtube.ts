/** YouTube (src/browser/flows/youtube-transcript.ts): the watch page's player and transcript panel. */

const SEGMENT = "transcript-segment-view-model, ytd-transcript-segment-renderer";

/** The transcript panel's rows: clock text and words. */
export function segments(): { at: string; text: string }[] {
  return [...document.querySelectorAll(SEGMENT)].map((s) => ({
    at: (s.querySelector("[class*=Timestamp], .segment-timestamp")?.textContent || "").trim(),
    text: (s.querySelector("[role=text], .segment-text")?.textContent || "")
      .replace(/\s+/g, " ")
      .trim(),
  }));
}

/**
 * One tick: end an ad (seek to its end, else Skip), turn captions on, open the transcript panel
 * (outside the player: no wait on the ad). Answers the player state (youtube-transcript `Tick`).
 */
export function nudge(): {
  ad: boolean;
  skip: boolean;
  seek: boolean;
  wall: boolean;
  captions: boolean;
  ccOn: boolean;
  rows: number;
  open: boolean;
  unavailable: boolean;
} {
  const skip = document.querySelector<HTMLElement>(
    ".ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button, .ytp-ad-skip-button-container button, button[id^=skip-button]",
  );
  if (skip) skip.click();
  const ad = !!document.querySelector(".ad-showing");
  // the ad plays in the main <video>: jump it to its end
  const v = document.querySelector<HTMLVideoElement>("#movie_player video.html5-main-video");
  let seek = false;
  if (
    ad &&
    v &&
    Number.isFinite(v.duration) &&
    v.duration > 0 &&
    v.currentTime < v.duration - 0.25
  ) {
    v.currentTime = v.duration;
    seek = true;
  }
  const cc = document.querySelector<HTMLElement>(".ytp-subtitles-button");
  if (cc && cc.getAttribute("aria-pressed") === "false") cc.click();
  const rows = document.querySelectorAll(SEGMENT).length;
  let open = false;
  if (!rows) {
    document.querySelector<HTMLElement>("#description-inline-expander #expand")?.click();
    const t = [
      ...document.querySelectorAll<HTMLElement>(
        "ytd-video-description-transcript-section-renderer button, button",
      ),
    ].find((b) => /show transcript/i.test(b.textContent || ""));
    t?.click();
    open = !!t;
  }
  return {
    ad,
    skip: !!skip,
    seek,
    // YouTube's ad-blocker wall
    wall: !!document.querySelector("ytd-enforcement-message-view-model"),
    captions: !!cc,
    ccOn: cc?.getAttribute("aria-pressed") === "true",
    rows,
    open,
    unavailable: !!document.querySelector("ytd-player-error-message-renderer, .ytp-error"),
  };
}
