/** 한글을 조합하는 중에 누른 Enter. Safari는 조합을 끝내는 Enter를 keyCode 229로만 알려 준다. */
export const isComposingEnter = (e: { key: string; keyCode: number; isComposing: boolean }) =>
  e.key === 'Enter' && (e.isComposing || e.keyCode === 229);
