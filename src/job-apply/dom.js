// Shared page helpers for the flows.

/** Blur a focused number box: the humanized wheel scroll steps its value (2028 → 2023 in 5 ticks; ProCogia 12-01). */
export const blurNumber = (fp) =>
  fp.page
    .evaluate(() => {
      const a = document.activeElement;
      if (a?.type === "number") a.blur();
    })
    .catch(() => {});
