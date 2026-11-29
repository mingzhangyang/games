/**
 * 中国跳棋棋盘几何 —— 六角星 121 孔。
 *
 * 坐标系：行 r = 0..16（行数 1,2,3,4,13,12,11,10,9,10,11,12,13,4,3,2,1），
 * 每行的孔按半格步进居中，x2 为「两倍水平坐标」保证整数（x = x2 / 2）。
 * 相邻关系天然是六角格：同一行 ±2，上下相邻行 ±1。
 * 渲染层只用归一化比例，几何事实只在这里定义一次。
 */

export const ROW_COUNTS = [1, 2, 3, 4, 13, 12, 11, 10, 9, 10, 11, 12, 13, 4, 3, 2, 1];
/** 行间距相对水平孔距的比例（正六边形格点）。 */
export const ROW_Y = Math.sqrt(3) / 2;
export const HOLE_COUNT = ROW_COUNTS.reduce((sum, n) => sum + n, 0);
/** 六个阵营；N/S 为上下尖角，NE/SE/SW/NW 为四个侧翼。 */
export const CAMPS = ['N', 'NE', 'SE', 'S', 'SW', 'NW'];
export const OPPOSITE = { N: 'S', S: 'N', NE: 'SW', SW: 'NE', SE: 'NW', NW: 'SE' };
export const CAMP_SIZE = 10;

/** 归一化画布单位：水平 13 格宽，垂直 16 行 + 两个半格留白。 */
export const BOARD_W = 13;
export const BOARD_H = 16 * ROW_Y + 1;

export const HOLES = (() => {
    const holes = [];
    for (let r = 0; r < ROW_COUNTS.length; r++) {
        const count = ROW_COUNTS[r];
        for (let i = 0; i < count; i++) {
            const x2 = 2 * i - (count - 1);
            let camp = null;
            if (r <= 3) camp = 'N';
            else if (r >= 13) camp = 'S';
            else if (r <= 7) {
                const edge = 8 - r;
                if (i < edge) camp = 'NW';
                else if (i >= count - edge) camp = 'NE';
            } else {
                const edge = r - 8;
                if (i < edge) camp = 'SW';
                else if (i >= count - edge) camp = 'SE';
            }
            holes.push({
                i: holes.length, r, x2, x: x2 / 2, y: r * ROW_Y, camp,
                nx: (x2 / 2 + BOARD_W / 2) / BOARD_W,
                ny: (r * ROW_Y + 0.5) / BOARD_H,
            });
        }
    }
    return holes;
})();

const INDEX = new Map(HOLES.map(hole => [`${hole.r}:${hole.x2}`, hole.i]));
/** 六个方向：同行左右，以及上下相邻行的斜向。 */
const STEPS = [[0, 2], [0, -2], [1, 1], [1, -1], [-1, 1], [-1, -1]];
export const ADJACENT = HOLES.map(({ r, x2 }) => STEPS.map(([dr, dx]) => {
    const key = `${r + dr}:${x2 + dx}`;
    return INDEX.has(key) ? INDEX.get(key) : -1;
}));

export const CAMPS_HOLES = Object.fromEntries(CAMPS.map(camp => [
    camp,
    HOLES.filter(hole => hole.camp === camp).map(hole => hole.i),
]));

export const CAMP_OF = HOLES.map(hole => hole.camp);

/** 盘心（x=0，y 取 17 行高度的中点），用于量「哪一孔最靠近营尖」。 */
const CENTER_Y = 8 * ROW_Y;

/**
 * 每个阵营最靠外的那一孔（离盘心最远）。
 * 阵营是个 10 孔三角：贴棋盘内部的一端只有 1 个孔，外端有 4 个 ——
 * 填营必须从外端往里填，否则先占住营口就把尖角永久堵死了。
 */
export const CAMP_TIPS = Object.fromEntries(CAMPS.map(camp => {
    let tip = CAMPS_HOLES[camp][0];
    let best = -1;
    for (const i of CAMPS_HOLES[camp]) {
        const d = HOLES[i].x * HOLES[i].x + (HOLES[i].y - CENTER_Y) ** 2;
        if (d > best) { best = d; tip = i; }
    }
    return [camp, tip];
}));

/** 以营尖为源的距离场（忽略占位）：营内越靠外越小，AI 靠它偏好「先填深处」。 */
export const DIST_TO_TIP = Object.fromEntries(CAMPS.map(camp => {
    const dist = new Int16Array(HOLE_COUNT).fill(-1);
    const queue = [CAMP_TIPS[camp]];
    dist[CAMP_TIPS[camp]] = 0;
    for (let head = 0; head < queue.length; head++) {
        const from = queue[head];
        for (const to of ADJACENT[from]) {
            if (to < 0 || dist[to] !== -1) continue;
            dist[to] = dist[from] + 1;
            queue.push(to);
        }
    }
    return [camp, dist];
}));

/** 从某阵营出发的步数场（忽略棋子占位），供 AI 评估推进量。 */
export const DIST_FROM_CAMP = Object.fromEntries(CAMPS.map(camp => {
    const dist = new Int16Array(HOLE_COUNT).fill(-1);
    const queue = [];
    for (const i of CAMPS_HOLES[camp]) { dist[i] = 0; queue.push(i); }
    for (let head = 0; head < queue.length; head++) {
        const from = queue[head];
        for (const to of ADJACENT[from]) {
            if (to < 0 || dist[to] !== -1) continue;
            dist[to] = dist[from] + 1;
            queue.push(to);
        }
    }
    return [camp, dist];
}));

/** 棋盘外轮廓的 12 个顶点（星形：6 个尖 + 六边形 6 个顶点），单位同 HOLES.xy。 */
const STAR_VERTICES = [
    [0, -0.5], [2, 4 * ROW_Y], [6, 4 * ROW_Y], [4, 8 * ROW_Y], [6, 12 * ROW_Y], [2, 12 * ROW_Y],
    [0, 16 * ROW_Y + 0.5], [-2, 12 * ROW_Y], [-6, 12 * ROW_Y], [-4, 8 * ROW_Y], [-6, 4 * ROW_Y], [-2, 4 * ROW_Y],
];

/** viewBox 坐标（左上角为原点）下的星形点串。 */
export const STAR_POINTS = STAR_VERTICES
    .map(([x, y]) => `${(x + BOARD_W / 2).toFixed(3)},${(y + 0.5).toFixed(3)}`)
    .join(' ');

export function isCamp(hole, camp) {
    return CAMP_OF[hole] === camp;
}

/** 阵营内某玩家的棋子数。 */
export function countInCamp(board, camp, player) {
    let count = 0;
    for (const i of CAMPS_HOLES[camp]) if (board[i] === player) count++;
    return count;
}
