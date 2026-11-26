import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const htmlPath = path.resolve(process.cwd(), 'index.html');
const htmlContent = fs.readFileSync(htmlPath, 'utf8');

// index.html에서 순수 데이터 및 로직 부분만 안전하게 추출하여 VM에서 로드
function loadPureEngineFromHtml() {
  const scriptMatch = htmlContent.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'index.html에 인라인 <script> 태그가 존재해야 합니다.');
  const fullScript = scriptMatch[1];

  // 섹션 4(SoundEngine) 이전의 순수 데이터 & 퍼즐 로직만 분리하여 DOM 없이 평가
  const splitIdx = fullScript.indexOf('const SoundEngine =');
  assert.ok(splitIdx > 0, '순수 로직 섹션을 찾을 수 있어야 합니다.');
  const pureCode = fullScript.slice(0, splitIdx) + '\nmodule.exports = { ZODIACS, CONSTELLATIONS, getZodiacFromDate, edgeKey, analyzeEulerianGraph, findEulerianTrailFrom, computeHintSuggestion, computePlayfieldBounds };';

  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(pureCode, sandbox);
  return sandbox.module.exports;
}

const engine = loadPureEngineFromHtml();

test('단일 HTML 파일 제약 조건: 외부 라이브러리/이미지/폰트 URL이 없어야 함', () => {
  assert.equal(/<script[^>]+src=/i.test(htmlContent), false, '외부 스크립트 태그 금지');
  assert.equal(/<link[^>]+href=["']https?:/i.test(htmlContent), false, '외부 CSS/폰트 링크 금지');
  assert.equal(/<img[^>]+src=["']https?:/i.test(htmlContent), false, '외부 이미지 태그 금지');
  assert.equal(/url\(["']?https?:/i.test(htmlContent), false, '외부 CSS url() 금지');
});

test('황도 12궁 데이터 및 생일 -> 별자리 매핑 경계값 검증', () => {
  assert.equal(engine.ZODIACS.length, 12, '황도 12궁은 정확히 12개여야 합니다.');
  const ids = new Set(engine.ZODIACS.map((z) => z.id));
  assert.equal(ids.size, 12, '모든 별자리 ID는 고유해야 합니다.');

  const cases = [
    [3, 21, 'aries'],
    [4, 19, 'aries'],
    [4, 20, 'taurus'],
    [5, 20, 'taurus'],
    [5, 21, 'gemini'],
    [6, 21, 'gemini'],
    [6, 22, 'cancer'],
    [7, 22, 'cancer'],
    [7, 23, 'leo'],
    [8, 15, 'leo'],
    [8, 22, 'leo'],
    [8, 23, 'virgo'],
    [9, 22, 'virgo'],
    [9, 23, 'libra'],
    [10, 22, 'libra'],
    [10, 23, 'scorpius'],
    [11, 22, 'scorpius'],
    [11, 23, 'sagittarius'],
    [12, 21, 'sagittarius'],
    [12, 22, 'capricornus'],
    [12, 31, 'capricornus'],
    [1, 1, 'capricornus'],
    [1, 19, 'capricornus'],
    [1, 20, 'aquarius'],
    [2, 18, 'aquarius'],
    [2, 19, 'pisces'],
    [3, 20, 'pisces']
  ];

  for (const [m, d, expected] of cases) {
    assert.equal(engine.getZodiacFromDate(m, d), expected, `${m}월 ${d}일은 ${expected}여야 합니다.`);
  }
});

test('15개 별자리 스테이지 모두 연결 그래프이며 오일러 한붓그리기 가능해야 함', () => {
  assert.ok(engine.CONSTELLATIONS.length >= 15, '최소 15개 별자리(황도 12궁 + 북두칠성 + 카시오페이아 + 오리온)가 내장되어야 합니다.');

  const names = engine.CONSTELLATIONS.map((c) => c.name);
  assert.ok(names.includes('카시오페이아자리'), '카시오페이아자리 포함 필수');
  assert.ok(names.includes('북두칠성'), '북두칠성 포함 필수');
  assert.ok(names.includes('오리온자리'), '오리온자리 포함 필수');

  for (const z of engine.ZODIACS) {
    assert.ok(
      engine.CONSTELLATIONS.some((c) => c.zodiacId === z.id),
      `황도 12궁 스테이지 누락: ${z.name}`
    );
  }

  for (const c of engine.CONSTELLATIONS) {
    // 중복 간선 검사
    const edgeSet = new Set();
    for (const [u, v] of c.edges) {
      assert.notEqual(u, v, `${c.name}: 자기 자신으로 향하는 간선 금지`);
      assert.ok(u >= 0 && u < c.stars.length && v >= 0 && v < c.stars.length, `${c.name}: 유효한 별 인덱스`);
      const k = engine.edgeKey(u, v);
      assert.equal(edgeSet.has(k), false, `${c.name}: 중복 간선 발견 (${k})`);
      edgeSet.add(k);
    }

    // 오일러 한붓그리기 가능 여부 수학적 검증
    const analysis = engine.analyzeEulerianGraph(c.stars.length, c.edges);
    assert.equal(analysis.connected, true, `${c.name}: 모든 별이 하나로 연결되어 있어야 합니다.`);
    assert.equal(
      analysis.isEulerian,
      true,
      `${c.name}: 홀수 차수 정점이 ${analysis.oddVertices.length}개(${analysis.oddVertices.join(',')})로 한붓그리기 불가`
    );
  }
});

test('힌트 솔버(computeHintSuggestion)가 15개 전 스테이지를 한붓그리기로 처음부터 끝까지 완주함', () => {
  for (const c of engine.CONSTELLATIONS) {
    const visited = new Set();
    let currentStar = null;

    for (let step = 0; step < c.edges.length; step++) {
      const hint = engine.computeHintSuggestion(c, visited, currentStar);
      assert.ok(hint, `${c.name} step ${step}: 힌트가 null이면 안 됩니다.`);
      assert.equal(hint.needsUndo, false, `${c.name} step ${step}: 정상 경로에서 needsUndo가 false여야 합니다.`);

      if (currentStar !== null) {
        assert.equal(hint.from, currentStar, `${c.name} step ${step}: 현재 별(${currentStar})에서 연속 연결되어야 합니다.`);
      }
      const key = engine.edgeKey(hint.from, hint.to);
      assert.equal(visited.has(key), false, `${c.name} step ${step}: 이미 지난 간선을 중복 추천하면 안 됩니다.`);
      visited.add(key);
      currentStar = hint.to;
    }

    assert.equal(visited.size, c.edges.length, `${c.name}: 모든 간선이 정확히 한 번씩 완주되어야 합니다.`);
  }
});

test('반응형 캔버스 스케일링: 데스크톱(1440x900)과 모바일(390x844)에서 모든 별이 화면 안전 영역 안에 위치함', () => {
  const viewports = [
    { name: 'Desktop', w: 1440, h: 900, minY: 96, maxY: 820 },
    { name: 'Mobile', w: 390, h: 844, minY: 96, maxY: 700 }
  ];

  for (const vp of viewports) {
    const b = engine.computePlayfieldBounds(vp.w, vp.h);
    for (const c of engine.CONSTELLATIONS) {
      for (const s of c.stars) {
        const px = b.offsetX + s.x * b.size;
        const py = b.offsetY + s.y * b.size;
        assert.ok(px >= 24 && px <= vp.w - 24, `${vp.name} ${c.name}: X좌표(${px.toFixed(1)})가 화면 경계 내부여야 함`);
        assert.ok(py >= vp.minY && py <= vp.maxY, `${vp.name} ${c.name}: Y좌표(${py.toFixed(1)})가 HUD/하단 도크를 침범하면 안 됨`);
      }
    }
  }
});

test('15개 별자리 모두 전설 제목, 계절/대표별 정보, 상세한 한국어 전설 이야기를 보유해야 함', () => {
  for (const c of engine.CONSTELLATIONS) {
    assert.equal(typeof c.seasonStar, 'string', `${c.name}: seasonStar 문자열 필수`);
    assert.ok(c.seasonStar.trim().length >= 8, `${c.name}: 계절/대표별 설명이 충분해야 합니다.`);
    assert.equal(typeof c.legendTitle, 'string', `${c.name}: legendTitle 문자열 필수`);
    assert.ok(c.legendTitle.trim().length >= 6, `${c.name}: 전설 제목이 충분해야 합니다.`);
    assert.equal(typeof c.legendStory, 'string', `${c.name}: legendStory 문자열 필수`);
    assert.ok(c.legendStory.trim().length >= 100, `${c.name}: 전설 이야기가 충분히 풍부해야 합니다. (현재 ${c.legendStory.trim().length}자)`);
  }
});
