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

test('문장부호로 끝난 굵게·기울임·취소선은 조사가 붙어도 그린다', () => {
  expect(html('**마감(금요일)**까지 끝낸다')).toContain('<strong>마감(금요일)</strong>까지 끝낸다');
  expect(html('**중요:**입니다')).toContain('<strong>중요:</strong>입니다');
  expect(html('**"따옴표"**는')).toContain('<strong>&quot;따옴표&quot;</strong>는');
  expect(html('*기울임(괄호)*도')).toContain('<em>기울임(괄호)</em>도');
  expect(html('~~취소(괄호)~~도')).toContain('<del>취소(괄호)</del>도');
});

test('곱셈 기호나 밑줄이 든 이름은 꾸미지 않는다', () => {
  expect(html('2 * 3 * 4')).not.toContain('<em>');
  expect(html('snake_case_name 과 a*b*c')).not.toContain('<em>snake');
  expect(html('snake_case_name')).toContain('snake_case_name');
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

test('위험한 주소의 이미지는 글자만 남는다', () => {
  const out = html('![그림](javascript:alert(1))');
  expect(out).not.toContain('<a');
  expect(out).toContain('그림');
});

test('링크 안의 이미지는 바깥 링크만 남긴다', () => {
  const out = html('[![배지](https://img.example/b.svg)](https://ci.example) [![](https://img.example/c.svg)](https://ci.example/c)');
  expect(out.match(/<a /g)).toHaveLength(2);
  expect(out).toContain('<a href="https://ci.example" target="_blank" rel="noopener noreferrer">배지</a>');
  expect(out).toContain('<a href="https://ci.example/c" target="_blank" rel="noopener noreferrer">https://img.example/c.svg</a>');
});

test('글에 적은 주소 뒤에 붙은 조사는 링크에 넣지 않는다', () => {
  expect(html('자세한 건 https://example.com/docs를 참고')).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">https://example.com/docs</a>를 참고');
  expect(html('https://example.com에서 본다')).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">https://example.com</a>에서 본다');
  expect(html('www.example.com에서 본다')).toContain('<a href="http://www.example.com" target="_blank" rel="noopener noreferrer">www.example.com</a>에서 본다');
});

test('조사를 뗀 주소 끝의 문장부호와 짝 없는 괄호도 링크에 넣지 않는다', () => {
  expect(html('자세한 내용(https://example.com/a)은 여기')).toContain('>https://example.com/a</a>)은 여기');
  expect(html('https://example.com/a.를 본다')).toContain('>https://example.com/a</a>.를 본다');
  expect(html('https://en.wikipedia.org/wiki/Foo_(bar)를 본다')).toContain('<a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">https://en.wikipedia.org/wiki/Foo_(bar)</a>를 본다');
});

test('꺾쇠나 대괄호로 적은 링크는 한글이 든 주소를 그대로 둔다', () => {
  expect(html('<https://example.com/한글>')).toContain('href="https://example.com/%ED%95%9C%EA%B8%80"');
  expect(html('[문서](https://example.com/한글)')).toContain('href="https://example.com/%ED%95%9C%EA%B8%80"');
});

test('통째로 적은 HTML 덩어리는 줄바꿈과 들여쓰기를 그대로 보인다', () => {
  const out = html('앞 글\n\n<div>\n  <p>안</p>\n</div>\n\n뒤 글');
  expect(out).toContain('<p class="whitespace-pre-wrap">&lt;div&gt;\n  &lt;p&gt;안&lt;/p&gt;\n&lt;/div&gt;</p>');
  expect(out).toContain('<p>뒤 글</p>');
});

test('링크와 글에 적은 주소는 새 창으로 연다', () => {
  expect(html('[일감](https://example.com)')).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">일감</a>');
  expect(html('https://example.com/x 참고')).toContain('<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">');
});

test('각주로 가는 링크는 같은 화면에서 움직인다', () => {
  const out = html('글[^1]\n\n[^1]: 덧붙임');
  const links = out.match(/<a [^>]*>/g) ?? [];
  expect(links).toHaveLength(2);
  for (const link of links) {
    expect(link).toMatch(/href="#/);
    expect(link).not.toContain('target');
  }
  expect(out).toContain('aria-label="본문으로"');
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
