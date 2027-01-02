/** 아직 저장하거나 보내지 못한 글. 다른 업무를 보고 와도 남게 업무별로 둔다. 다른 사람이 로그인하면 보이지 않게 로그인하고 로그아웃할 때 비운다. */
export const unsent = new Map<string, string>();
