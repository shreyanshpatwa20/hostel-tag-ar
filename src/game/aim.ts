// Where the crosshair lands in a captured photo, and whether that spot is on a person.

export type Box = { x: number; y: number; w: number; h: number };

export type AimView = {
  /** Screen size. */
  W: number;
  H: number;
  /** Crosshair on screen. */
  cx: number;
  cy: number;
  /** Photo size (any orientation; the app is landscape so the long side is width). */
  photoW: number;
  photoH: number;
  /** Extra magnification applied to the preview around the screen centre (1 or 1.5). */
  zoom: number;
};

/**
 * The preview fills the screen ("cover") and is then scaled by `zoom` around
 * the screen centre. Undo both to find the crosshair in the photo, 0–1.
 */
export function crosshairInPhoto(v: AimView): { x: number; y: number } {
  const pw = Math.max(v.photoW, v.photoH);
  const ph = Math.min(v.photoW, v.photoH);
  const sx = v.W / 2 + (v.cx - v.W / 2) / v.zoom;
  const sy = v.H / 2 + (v.cy - v.H / 2) / v.zoom;
  const scale = Math.max(v.W / pw, v.H / ph);
  const dw = pw * scale;
  const dh = ph * scale;
  return { x: (sx + (dw - v.W) / 2) / dw, y: (sy + (dh - v.H) / 2) / dh };
}

/** True if the point is on any person, allowing a small margin around each box. */
export function onAPerson(pt: { x: number; y: number }, people: Box[], margin = 0.04): boolean {
  return people.some((b) => pt.x >= b.x - margin && pt.x <= b.x + b.w + margin && pt.y >= b.y - margin && pt.y <= b.y + b.h + margin);
}
