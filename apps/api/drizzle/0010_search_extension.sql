-- 제목과 설명에 든 글자로 업무를 찾는 인덱스(다음 마이그레이션)에 쓴다.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
