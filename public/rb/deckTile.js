// The editor samples the same built-in floor that is revealed when an override is erased.
export function deckTile(left, top, w, h, workshop, i, j) {
  const edge = j === 0 || j === h - 1;
  const col = left + i + 0.5, row = top + j + 0.5;
  let name = 'concrete', rot = 0;
  if (i < workshop) {
    name = 'steel';
  } else if (workshop && (i === workshop || i === w - 1)) {
    // The rails enclose the ten soldier columns on both teams.
    name = edge ? 'concreteStripe' : 'concreteRailL';
    rot = i === workshop ? 0 : 180;
  } else if (edge) {
    name = 'concreteRailT';
    rot = j ? 180 : 0;
  } else if (!workshop) {
    if (Math.abs(col) > 38 && Math.abs(row) < 4) {
      const local = i < 10 ? i : i - (w - 10);
      name = local === 0 ? 'plateL' : local === 9 ? 'plateR' : 'plateM';
    } else if (Math.abs(row) === 4.5 && (i % 8 === 3 || i % 8 === 4)) {
      name = 'concreteArrow';
      rot = col < 0 ? 90 : 270;
    } else if (Math.abs(row) === 5.5 && i % 12 === 0) {
      name = 'hatch';
    }
  }
  return { id: name, x: left + i, z: top + j, rotation: rot };
}
