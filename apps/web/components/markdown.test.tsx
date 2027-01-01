import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Markdown } from './markdown';

const html = (source: string) => renderToStaticMarkup(<Markdown>{source}</Markdown>);

test('글 아래의 목록과 하위 목록을 그린다', () => {
  const out = html('배경:\n- 하나\n  - 둘');
  expect(out).toContain('<p>배경:</p>');
  expect(out).toMatch(/<ul>\s*<li>하나\s*<ul>\s*<li>둘<\/li>/);
});

test('줄을 한 번만 바꿔도 줄바꿈이 남는다', () => {
  expect(html('첫 줄\n둘째 줄')).toMatch(/첫 줄<br\/>\s*둘째 줄/);
});

test('범위에 쓴 ~는 취소선이 아니고, ~~만 취소선이다', () => {
  const range = html('1~2일, 3~4건');
  expect(range).toContain('1~2일, 3~4건');
  expect(range).not.toContain('<del>');
  expect(html('~~취소~~')).toContain('<del>취소</del>');
});

test('적어 넣은 HTML은 글자로만 보인다', () => {
  const out = html('<script>alert(1)</script> <b onclick="x()">굵게</b>\n\n<iframe src="https://example.com"></iframe>');
  expect(out).not.toMatch(/<(script|b|iframe)[\s>]/);
  expect(out).toContain('&lt;script&gt;');
});

test('위험한 주소는 링크가 되지 않고 글자만 남는다', () => {
  const out = html('[눌러](javascript:alert(1)) [자료](data:text/html,x)');
  expect(out).not.toContain('<a');
  expect(out).toContain('눌러');
  expect(out).toContain('자료');
});

test('이미지는 그리지 않고 링크로 보인다', () => {
  const out = html('![화면](https://example.com/a.png) ![](https://example.com/b.png)');
  expect(out).not.toContain('<img');
  expect(out).toContain('<a href="https://example.com/a.png" target="_blank" rel="noopener noreferrer">화면</a>');
  expect(out).toContain('<a href="https://example.com/b.png" target="_blank" rel="noopener noreferrer">https://example.com/b.png</a>');
});

test('링크와 글에 적은 주소는 새 창으로 연다', () => {
  expect(html('[일감](https://example.com)')).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">일감</a>');
  expect(html('https://example.com/x 참고')).toContain('<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">');
});

test('각주로 가는 링크는 같은 화면에서 움직인다', () => {
  const out = html('글[^1]\n\n[^1]: 덧붙임');
  expect(out).toMatch(/<a href="#[^"]+"(?![^>]*target)/);
  expect(out).toContain('각주');
  expect(out).not.toContain('Footnotes');
});

test('제목은 h3부터 그린다', () => {
  const out = html('# 하나\n## 둘\n### 셋\n#### 넷\n###### 여섯');
  expect(out).toContain('<h3>하나</h3>');
  expect(out).toContain('<h4>둘</h4>');
  expect(out).toContain('<h5>셋</h5>');
  expect(out).toContain('<h6>넷</h6>');
  expect(out).toContain('<h6>여섯</h6>');
  expect(out).not.toMatch(/<h[12]/);
});

test('표는 옆으로 넘길 수 있는 틀에 넣는다', () => {
  const out = html('| 가 | 나 |\n|---|---|\n| 1 | 2 |');
  expect(out).toMatch(/<div class="overflow-x-auto"><table>/);
  expect(out).toContain('<th>가</th>');
  expect(out).toContain('<td>2</td>');
});

test('체크 목록은 누를 수 없는 체크 상자로 보인다', () => {
  const out = html('- [x] 끝\n- [ ] 남음');
  expect(out.match(/<input[^>]*type="checkbox"[^>]*>/g)).toHaveLength(2);
  expect(out.match(/<input[^>]*disabled=""[^>]*>/g)).toHaveLength(2);
  expect(out.match(/<input[^>]*checked=""[^>]*>/g)).toHaveLength(1);
});

test('코드는 기호를 그대로 둔다', () => {
  expect(html('`a ~ b **c**`')).toContain('<code>a ~ b **c**</code>');
  expect(html('```\n- 목록 아님\n```')).toMatch(/<pre><code>- 목록 아님\n<\/code><\/pre>/);
});
