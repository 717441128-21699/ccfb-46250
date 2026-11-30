/** 全局物理与判定常量（宽度单位为该格最大可落宽度的比例 0..1） */

/** 一只脚需要的最小宽度：落地瞬间该格宽度 >= 该值才算安全 */
export const FOOT_WIDTH = 0.34;

/** 一次起跳从离地到落地的耗时（秒），真实舞者的空中时间 */
export const FLIGHT_TIME = 0.26;

/** 被夹脚后的原地停顿时间（秒） */
export const STUN_TIME = 0.45;

/** 电脑舞者预留的反应/安全余量（秒），不同性格在此基础上浮动 */
export const CPU_BASE_MARGIN = 0.07;

/** 回放与录像的采样帧率（Hz） */
export const REPLAY_FPS = 60;

/** 每成功穿过一格得分 */
export const SCORE_PER_CELL = 100;

/** 每次夹脚扣分（不低于 0） */
export const SCORE_PENALTY = 50;

/** 落在安全窗口正中区域算“完美”的比例（窗口中部 50%） */
export const PERFECT_WINDOW_FRACTION = 0.5;
