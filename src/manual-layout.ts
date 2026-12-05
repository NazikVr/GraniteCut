import type { Cut, Placement, Rectangle } from './cutting';
import { unitsPerMillimeter } from './cutting';

export function canPlace(
  part: Placement, layout: Placement[], width: number, height: number, kerf: number,
) {
  const units = (value: number) => Math.round(value * unitsPerMillimeter);
  const x = units(part.x);
  const y = units(part.y);
  const right = x + units(part.width);
  const bottom = y + units(part.height);
  const gap = units(kerf);
  return x >= 0 && y >= 0 && right <= units(width) && bottom <= units(height)
    && layout.every((other) => other.id === part.id
      || right + gap <= units(other.x) || units(other.x + other.width) + gap <= x
      || bottom + gap <= units(other.y) || units(other.y + other.height) + gap <= y);
}

interface ManualCutPlan {
  cuts: Cut[];
  offcuts: Rectangle[];
}

export function manualCutPlan(parts: Placement[], width: number, height: number, kerf: number) {
  const units = (value: number) => Math.round(value * unitsPerMillimeter);
  const gap = units(kerf);
  const rectangles = parts.map(({ x, y, width, height }) => ({
    x: units(x), y: units(y), width: units(width), height: units(height),
  }));
  const failed = new Set<string>();
  const axes = [['x', 'width', 'vertical'], ['y', 'height', 'horizontal']] as const;

  function trim(part: Rectangle, block: Rectangle): ManualCutPlan | null {
    const cuts: Cut[] = [];
    const offcuts: Rectangle[] = [];
    const current = { ...block };
    for (const [axis, size, direction] of axes) {
      const near = part[axis] - current[axis];
      const far = current[axis] + current[size] - part[axis] - part[size];
      if ((near !== 0 && near < gap) || (far !== 0 && far < gap)) return null;
      if (near > 0) {
        if (near > gap) offcuts.push({ ...current, [size]: near - gap });
        cuts.push({ ...current, [axis]: part[axis] - gap, [size]: gap, axis: direction });
        current[axis] += near;
        current[size] -= near;
      }
      if (far > 0) {
        const position = part[axis] + part[size];
        cuts.push({ ...current, [axis]: position, [size]: gap, axis: direction });
        if (far > gap) offcuts.push({ ...current, [axis]: position + gap, [size]: far - gap });
        current[size] -= far;
      }
    }
    return { cuts, offcuts };
  }

  function check(group: Rectangle[], block: Rectangle): ManualCutPlan | null {
    if (group.length === 0) return { cuts: [], offcuts: [block] };
    if (group.length === 1) return trim(group[0], block);
    const key = [block.x, block.y, block.width, block.height].join(':');
    if (failed.has(key)) return null;
    // Спершу відрізаємо порожні смуги по краях блоку, щоб залишок був суцільним.
    for (const [axis, size, direction] of axes) {
      let start = Infinity;
      let end = -Infinity;
      for (const part of group) {
        start = Math.min(start, part[axis]);
        end = Math.max(end, part[axis] + part[size]);
      }
      const far = block[axis] + block[size] - end;
      if (far >= gap) {
        const inner = check(group, { ...block, [size]: end - block[axis] });
        if (inner) {
          return {
            cuts: [{ ...block, [axis]: end, [size]: gap, axis: direction }, ...inner.cuts],
            offcuts: far > gap
              ? [...inner.offcuts, { ...block, [axis]: end + gap, [size]: far - gap }]
              : inner.offcuts,
          };
        }
      }
      const near = start - block[axis];
      if (near >= gap) {
        const inner = check(group, { ...block, [axis]: start, [size]: block[size] - near });
        if (inner) {
          return {
            cuts: [{ ...block, [axis]: start - gap, [size]: gap, axis: direction }, ...inner.cuts],
            offcuts: near > gap
              ? [...inner.offcuts, { ...block, [size]: near - gap }]
              : inner.offcuts,
          };
        }
      }
    }
    for (const [axis, size, direction] of axes) {
      const positions = new Set(group.flatMap((part) => [part[axis] + part[size], part[axis] - gap]));
      for (const position of positions) {
        const before = group.filter((part) => part[axis] + part[size] <= position);
        const after = group.filter((part) => !before.includes(part) && part[axis] >= position + gap);
        if (!before.length || !after.length || before.length + after.length !== group.length) continue;
        const boundary = position + gap;
        const first = check(before, { ...block, [size]: position - block[axis] });
        if (!first) continue;
        const second = check(after, { ...block, [axis]: boundary, [size]: block[axis] + block[size] - boundary });
        if (second) {
          return {
            cuts: [
              { ...block, [axis]: position, [size]: gap, axis: direction },
              ...first.cuts,
              ...second.cuts,
            ],
            offcuts: [...first.offcuts, ...second.offcuts],
          };
        }
      }
    }
    failed.add(key);
    return null;
  }

  const plan = check(rectangles, { x: 0, y: 0, width: units(width), height: units(height) });
  if (!plan) return null;
  function toMillimeters<T extends Rectangle>(rectangle: T): T {
    return {
      ...rectangle,
      x: rectangle.x / unitsPerMillimeter,
      y: rectangle.y / unitsPerMillimeter,
      width: rectangle.width / unitsPerMillimeter,
      height: rectangle.height / unitsPerMillimeter,
    };
  }
  return { cuts: plan.cuts.map(toMillimeters), offcuts: plan.offcuts.map(toMillimeters) };
}
