/**
 * `--level` 解析：`--level 2,5,10,Q,K,A` / `--level all`。
 */

/** 2..A 的全部 13 个等级。 */
export const ALL_LEVELS: readonly number[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

/** `--level` 的默认值：2、5、10、Q、K、A。 */
export const DEFAULT_LEVELS: readonly number[] = [2, 5, 10, 12, 13, 14];

/** J/Q/K/A 与牌点同序（11..14），大小写不敏感。 */
const LEVEL_LETTERS: Record<string, number> = { J: 11, Q: 12, K: 13, A: 14 };

/**
 * 解析 `--level`：`all` = 2..A；否则逗号分隔（数字 2..14 或 J/Q/K/A）。
 * 去重、升序；非法项报错并指出该项。
 */
export function parseLevels(spec: string): number[] {
  const trimmed = spec.trim();
  if (trimmed === '') throw new Error('--level 不能为空（可用 2,5,10,Q,K,A 或 all）');
  if (trimmed.toLowerCase() === 'all') return [...ALL_LEVELS];

  const out = new Set<number>();
  for (const raw of trimmed.split(',')) {
    const token = raw.trim();
    if (token === '') throw new Error(`--level 含空项: 「${spec}」`);
    const letter = LEVEL_LETTERS[token.toUpperCase()];
    if (letter !== undefined) {
      out.add(letter);
      continue;
    }
    if (!/^\d+$/.test(token)) {
      throw new Error(`--level 非法等级: ${token}（可用 2..14、J/Q/K/A，或 all）`);
    }
    const lv = Number(token);
    if (lv < 2 || lv > 14) throw new Error(`--level 等级超出 2..14: ${token}`);
    out.add(lv);
  }
  return [...out].sort((a, b) => a - b);
}
