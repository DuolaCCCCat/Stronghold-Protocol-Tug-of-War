export function ratio(value, max = 1) {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.min(1, Math.max(0, value / max));
}

export function fillStyle(value, max, offset = 0) {
  const x = ratio(offset, max);
  const scale = Math.min(1 - x, ratio(value, max));
  return { transform: (x ? 'translateX(' + (x * 100) + '%) ' : '') + 'scaleX(' + scale + ')' };
}

// Every segment has the full track as its reference box, including its offset.
export function segments(channels, amounts, peak) {
  let offset = 0;
  return channels.map(([key,, color]) => {
    const value = amounts[key];
    const style = fillStyle(value, peak, offset);
    if (Number.isFinite(value) && value > 0) offset += value;
    return { ...style, background: color };
  });
}
