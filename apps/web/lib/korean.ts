/** 받침에 맞춰 로/으로를 붙인다. 예: 완료로, 진행 중으로 */
export function ro(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const final = code < 0 || code > 11171 ? 0 : code % 28;
  // ㄹ 받침(8)에는 "로"가 붙는다.
  return word + (final && final !== 8 ? '으로' : '로');
}
