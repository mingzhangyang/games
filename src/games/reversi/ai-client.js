/**
 * AI 调度：把 pickAiMove 放进 Web Worker，困难档最长 2.2s 的搜索不再冻住页面。
 * Worker 不可用（旧内核、CSP、加载失败）时退回主线程同步搜索 —— 慢，但能下完。
 */
import { pickAiMove } from './reversi-ai.js';

export function createReversiAi({
    spawn = () => new Worker(new URL('./reversi-worker.js', import.meta.url), { type: 'module' }),
} = {}) {
    let worker = null;
    let broken = false;
    let nextId = 0;
    let pending = null;   // { id, args, resolve }

    const settle = move => {
        const request = pending;
        pending = null;
        request?.resolve(move);
    };

    function fallBack() {
        broken = true;
        worker?.terminate();
        worker = null;
        if (pending) settle(pickAiMove(...pending.args));
    }

    function ensureWorker() {
        if (worker || broken) return worker;
        try {
            worker = spawn();
            worker.onmessage = ({ data }) => {
                if (data.id === pending?.id) settle(data.move);
            };
            worker.onerror = event => {
                event.preventDefault?.();
                fallBack();
            };
        } catch {
            broken = true;
        }
        return worker;
    }

    /** 作废进行中的搜索：直接换掉 Worker，免得下一手排在旧搜索后面 */
    function cancel() {
        if (!pending) return;
        worker?.terminate();
        worker = null;
        settle(null);
    }

    return {
        cancel,
        /** 解析为 { i, flips }；无子可落或被 cancel 时为 null */
        pick(board, color, level) {
            cancel();
            return new Promise(resolve => {
                pending = { id: ++nextId, args: [board, color, level], resolve };
                const target = ensureWorker();
                if (target) target.postMessage({ id: pending.id, board, color, level });
                else settle(pickAiMove(board, color, level));
            });
        },
    };
}
