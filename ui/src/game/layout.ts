/** Fixed positions on the 1600x1000 stage. */

export interface Point {
  x: number;
  y: number;
}

/** Centre and radii of the table rail (see .table-rail in styles.css). */
const TABLE = { cx: 800, cy: 530, rx: 730, ry: 380 };

const ANGLES: Record<number, number[]> = {
  1: [270],
  2: [222, 318],
  3: [198, 270, 342],
  4: [192, 240, 300, 348],
  5: [190, 228, 270, 312, 350],
};

/** Opponent seats spread along the top arc of the rail, left to right. */
export function seatPositions(opponents: number): Point[] {
  return (ANGLES[opponents] ?? ANGLES[5]).map((deg) => {
    const a = (deg * Math.PI) / 180;
    return { x: TABLE.cx + TABLE.rx * Math.cos(a), y: TABLE.cy + TABLE.ry * Math.sin(a) + 18 };
  });
}

export const HUMAN_SEAT: Point = { x: 800, y: 905 };
export const DECK_CENTER: Point = { x: 713, y: 373 };
export const DISCARD_CENTER: Point = { x: 920, y: 373 };
export const POT_CENTER: Point = { x: 800, y: 360 };
/** Roughly where a newly drawn card lands in the hand. */
export const HAND_CENTER: Point = { x: 800, y: 642 };
