/* NEXT JOB 비공개 웹 베타 — app.js
 * - 외부 요청 0 · API 키 0 · 모든 상태는 이 브라우저 localStorage/sessionStorage에만 저장
 * - 판정: 로컬 규칙 R0~R10 을 그대로 옮긴 0토큰 판정
 * - 데이터: beta_jobs.json (2026-12-25 실측 43공고 스냅샷, beta_jobs.js 래퍼로 로드) + data/live_jobs.js (v8.6 실시간 공식 OpenAPI 목록 1,583건 — active_jobs.json 빌드)
 */
(function (global) {
  'use strict';

  var DATA = global.NEXTJOB_DATA || null;

  // =====================================================================
  // 1. 순수 코어 (DOM 없이 Node 테스트에서도 호출 가능)
  // =====================================================================
  var AVAILABLE = '지원 가능';
  var CONDITIONAL = '조건부 지원 가능';
  var REJECT = '지원 불가';
  var HOLD = '판정 보류';
  var LICENSE_GUARD_MESSAGE = 'R0: 원문에 법정 면허·자격 요건이 있으나 필수 조건에 면허·자격이 없어 판정 보류(원문 확인 필요)';
  // v8.2 — 전문면허직(PRO_LICENSE)은 일반 자격증·스펙업과 완전히 분리한다.
  // v8.3 — 개별 행에는 반복 문구·배지·링크를 두지 않고 중립 대시 '—'만(임의 판정 금지).
  //        안내는 공고 카드 펼침 상단 .pro-note 한 곳에 한 번 + '원문 보기 ↗' 링크 1개만 둔다.
  var PRO_DASH = '—';
  var PRO_DASH_ARIA = '원문 확인 필요';
  var PRO_DASH_NOTE = '— 표시는 원문 확인 필요';
  var PRO_DETAIL_BODY = '세부 요건(전문의 과목·임상경력 등)이 많아 임의 판정하지 않아요.';
  var PRO_NOTE_LEAD = '— 표시는 원문 확인이 필요해요. ' + PRO_DETAIL_BODY;
  var PRO_LINK_LABEL = '원문 보기 ↗';
  function isProUnit(u) { return !!u && u.license_flag === 'PRO_LICENSE'; }
  // v8.5.1 — 근무조건 보기: 빈 칸은 반복 문구 대신 중립 대시 '—' 1개(.pro-dash 재사용), 안내는 상자 상단에 1회만.
  var WC_DASH_ARIA = '원문 공고 확인 필요';
  // v8.5.3 — '공고문 자동 추출' 같은 기계적 문구를 빼고 '— 표시는 원문 확인 필요'만 둔다.
  var WC_HEAD_NOTE = PRO_DASH + ' 표시는 원문 확인 필요';
  // 원문에서 뽑은 줄머리에 이미 글머리 기호(• ※ ○ □ ❍ ▢ ◦ * · - ㅇ 등)가 붙어 있어 CSS 점과 겹친다.
  // 표시할 때만 줄머리 기호를 떼어 낸다 — 저장 데이터·숫자는 절대 바꾸지 않는다.
  var WC_BULLET_RE = /^[\s·•○□※\-*❍▢◦❑▪⁃ㆍ･∙‧․⚪∘〇Ÿ]+/;
  var WC_BULLET_WORD_RE = /^(?:m|ㅇ)\s+/;
  function cleanWcBullet(t) {
    var s = String(t == null ? '' : t);
    var out = s.replace(WC_BULLET_RE, '');
    if (out === s) out = s.replace(WC_BULLET_WORD_RE, '');
    return out || s;
  }
  // v8.5.2 — 근무조건 보기: 좌측 라벨과 겹치는 접두어('접수기간 :', '(접수방법)', '가. 접수기간:' 등)만
  // 표시할 때 떼고 값만 보여준다. 라벨이 아닌 접두어와 본문·숫자·날짜·이메일은 1글자도 바꾸지 않는다.
  var WC_LABEL_WORDS = {
    employment: ['고용형태', '신분', '채용형태'],
    salary: ['보수수준', '보수', '급여수준', '급여', '임용초임연봉', '초임연봉', '연봉', '근무형태및보수수준'],
    workplace: ['근무기관소재지', '근무장소', '근무기관', '근무지역', '근무지', '소재지'],
    work_hours: ['근무시간', '근무형태', '근로시간', '근무조건', '근무일'],
    contract_period: ['계약기간', '근무기간', '임용기간', '임기'],
    apply_period: ['공고및지원서접수기간', '공고및접수기간', '지원서접수기간', '원서접수기간', '접수기간'],
    apply_method: ['지원서접수방법', '원서접수방법', '온라인접수방법', '접수방법', '제출방법'],
    contact: ['문의처', '문의']
  };
  function wcLabelPattern(label) {
    var out = '';
    for (var i = 0; i < label.length; i++) {
      var ch = label.charAt(i);
      if (i) out += '\\s*';
      if (ch === '·') out += '[·ㆍ∙‧]';
      else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return out;
  }
  var WC_LABEL_RE_CACHE = {};
  function wcLabelRes(key) {
    if (Object.prototype.hasOwnProperty.call(WC_LABEL_RE_CACHE, key)) return WC_LABEL_RE_CACHE[key];
    var labels = (WC_LABEL_WORDS[key] || []).slice().sort(function (a, b) { return b.length - a.length; });
    if (!labels.length) { WC_LABEL_RE_CACHE[key] = null; return null; }
    var alt = labels.map(wcLabelPattern).join('|');
    var num = '(?:(?:[가-힣]\\.|\\d+[.)]?)\\s+)?';   // 문서 항목 번호(가. · 2. · 4) · 2))는 라벨 바로 앞일 때만 함께 뗀다
    WC_LABEL_RE_CACHE[key] = {
      paren: new RegExp('^' + num + '\\s*[\\(\\[（]\\s*(?:' + alt + ')\\s*[\\)\\]）]\\s*[:：·ㆍ∙‧\\-–]?\\s*'),
      plain: new RegExp('^' + num + '\\s*(?:' + alt + ')\\s*[:：·ㆍ∙‧\\-–]\\s*')
    };
    return WC_LABEL_RE_CACHE[key];
  }
  function cleanWcText(key, t) {
    var c = cleanWcBullet(t);
    var res = wcLabelRes(key);
    if (!res) return c;
    var m = res.paren.exec(c) || res.plain.exec(c);
    if (!m) return c;
    var rest = c.slice(m[0].length).replace(/^[\s:：·ㆍ∙‧\-–]+/, '').trim();
    return rest || c;
  }
  // v8.5.2 — '접수 이메일' 보조 링크는 접수방법 텍스트에 실제로 추출된 이메일 주소가 있을 때만 붙인다(가짜 금지).
  var WC_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  function applyEmailOf(p) {
    var items = (p && p.work_conditions && p.work_conditions.apply_method) || [];
    for (var i = 0; i < items.length; i++) {
      var m = WC_EMAIL_RE.exec(String(items[i] || ''));
      if (m) return m[0];
    }
    return '';
  }
  var EDU_ORDER = ['학력무관', '초졸', '중졸', '고졸', '전문대졸', '대졸', '석사', '박사'];
  var EDUS = ['초졸', '중졸', '고졸', '전문대졸', '대졸', '석사', '박사'];
  var REGION_OPTIONS = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
  // v8.7.4.11 — 희망지역 복수 선택(전남·광주 분리 포함 17개 시·도 전부 독립 선택지).
  //   저장 정본은 profile.regions 배열 · 기존 단일 문자열 profile.region 은 '첫 번째 지역'(하위 호환 · 온보딩/프리셋/구버전 localStorage).
  function sanitizeRegionList(arr) {
    var out = [];
    if (!Array.isArray(arr)) return out;
    for (var i = 0; i < arr.length; i++) {
      var r = String(arr[i] == null ? '' : arr[i]).trim();
      if (REGION_OPTIONS.indexOf(r) !== -1 && out.indexOf(r) === -1) out.push(r);
    }
    return out;
  }
  function profileRegions(p) {
    if (!p) return [];
    var list = sanitizeRegionList(p.regions);
    if (list.length) return list;
    // 구버전 저장값(단일 문자열 region) → 배열 1개로 이월
    if (p.region && REGION_OPTIONS.indexOf(p.region) !== -1) return [p.region];
    return [];
  }
  function profileRegionLabel(p) {
    if (!p) return '지역 미입력';
    if (p.region_flexible) return '지역 무관';
    var rs = profileRegions(p);
    return rs.length ? rs.join('·') : '지역 미입력';
  }
  // v8.7.4.13 — 허용 고용형태 칩 6종(정규직~인턴). '전공의'는 의료 수련직(alio 병원 데이터)이라 일반 고용형태 칩에서 제외.
  //   저장된 예전 프로필에 '전공의'가 남아 있으면 loadProfile 정리 단계에서 이 목록 기준으로 걸러진다(크래시 없음).
  var EMP_FAMILIES = ['정규직', '무기계약직', '공무직', '기간제', '계약직', '인턴'];
  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  // 온보딩(v8.1) — 초간단 1장에서 고른 값으로 내 조건 탭과 같은 profile을 만든다.
  // - 희망 지역: 17개 시·도 중 하나 또는 '상관없음 · 전국'(= region_flexible, 내 조건 탭의 '지역 무관(전국 지원)').
  // - 학력: 내 조건 탭과 같은 EDUS 값만. - 자격증: CERTS(certificates)에 실제로 있는 표준 명칭만(테스트 대조).
  var ONBOARDING_REGION_ALL = 'ALL';
  var ONBOARDING_CERT_CHIPS = ['운전면허', '컴퓨터활용능력1급', '컴퓨터활용능력2급', '한국사능력검정 1급', '전기기능사', '지게차운전기능사'];
  var ONBOARDING_EMPLOYMENT = ['정규직', '무기계약직', '공무직'];
  function onboardingProfile(sel, base) {
    sel = sel || {}; base = base || {};
    // v8.7.4.11 — 희망지역 복수 선택(sel.regions 배열) + 구버전 sel.region(단일 문자열 · ALL) 함께 지원
    var regionAll = sel.all === true || sel.region === ONBOARDING_REGION_ALL;
    var regs = regionAll ? [] : sanitizeRegionList(sel.regions);
    if (!regionAll && !regs.length && sel.region && REGION_OPTIONS.indexOf(sel.region) !== -1) regs = [sel.region];
    var region = regionAll ? '서울' : (regs[0] || '서울');
    return {
      presetId: 'custom',
      age: null,                                          // 나이는 묻지 않음 → 연령·정년 제한 미확인(내 조건에서 입력)
      gender: null,                                       // v8.7.4.15 — 성별은 묻지 않음 → 미선택 중립(남성/여성 임의 기본값 금지)
      military_service: '',                                  // v8.7.4.24 — 병역 복무기간은 내 조건에서(남성 선택 시 노출)
      education: EDUS.indexOf(sel.education) !== -1 ? sel.education : (base.education || '대졸'),
      region: REGION_OPTIONS.indexOf(region) !== -1 ? region : '서울',
      regions: regs,
      region_flexible: regionAll,
      employment_allowed: ONBOARDING_EMPLOYMENT.slice(),
      licenses: sel.none ? [] : (sel.certs || []).filter(function (x) { return typeof x === 'string' && x; }),
      experience_years: 0,
      disability: '없음',
      veteran: '없음',
      major: ''
    };
  }
  function onboardingReady(sel) {
    sel = sel || {};
    var regs = sanitizeRegionList(sel.regions);
    var all = sel.all === true || sel.region === ONBOARDING_REGION_ALL;
    var legacyOne = sel.region && sel.region !== ONBOARDING_REGION_ALL && REGION_OPTIONS.indexOf(sel.region) !== -1;
    if (!all && !regs.length && !legacyOne) return false;
    if (EDUS.indexOf(sel.education) === -1) return false;
    return sel.none === true || (sel.certs || []).length > 0;
  }

  function verdictTone(status) {
    if (status === AVAILABLE) return 'avail';
    if (status === CONDITIONAL) return 'cond';
    if (status === HOLD) return 'hold';
    return 'reject';
  }
  function verdictShort(status) {
    if (status === AVAILABLE) return '지원 가능';
    if (status === CONDITIONAL) return '조건부';
    if (status === HOLD) return '보류';
    return '지원 불가';
  }

  function eduRank(edu) {
    // p0/judge.py _edu_rank 와 동일 규칙
    var e = String(edu || '').trim();
    if (!e) return 0;
    if (e.indexOf('무관') !== -1 || e.indexOf('불문') !== -1 || (e.indexOf('제한') !== -1 && e.indexOf('없') !== -1)) return 0;
    var best = 0;
    for (var i = 0; i < EDU_ORDER.length; i++) {
      var name = EDU_ORDER[i];
      if (name === '학력무관') continue;
      if (e.indexOf(name) !== -1) best = Math.max(best, i);
    }
    return best;
  }

  function licNorm(s) {
    return String(s || '').toLowerCase().replace(/[\s·\-]+/g, '');
  }

  function licenseMatch(requiredText, heldList) {
    // p0/judge.py _license_match 와 동일: 정규화 부분문자열 양방향
    var nreq = licNorm(requiredText);
    var held = heldList || [];
    for (var i = 0; i < held.length; i++) {
      var nh = licNorm(held[i]);
      if (!nh) continue;
      if (nreq.indexOf(nh) !== -1 || nh.indexOf(nreq) !== -1) return true;
    }
    return false;
  }

  function isSpecialCertName(name) {
    // 특수교사 계열 자격증(교원자격 10종) 판별 — 이름 규칙으로만 알아본다.
    var n = licNorm(name);
    if (n.indexOf('특수') === -1) return false;
    return n.indexOf('정교사') !== -1 || n.indexOf('특수학교') !== -1;
  }

  function naraMatchTerms(p) {
    // 교육청·학교 공고(나라일터)와 특수교사 자격증의 '목록 매칭' 키워드 — 판정이 아니다.
    // 공고 직무·교과·제목에 '특수' 키워드가 있는지만 본다(응시자격 판단 아님).
    var terms = [];
    function add(t) { if (t && terms.indexOf(t) === -1) terms.push(t); }
    var job = String((p && p.job) || '');
    var subs = (p && p.subjects) || [];
    var title = String((p && p.title) || '');
    if (job === '특수교사') add('특수교사');
    else if (job === '특수교육강사') add('특수교육강사');
    if (subs.indexOf('특수취업지원관') !== -1 || title.indexOf('특수취업지원관') !== -1) add('특수취업지원관');
    if (subs.indexOf('특수') !== -1) add('특수 교과');
    if (!terms.length && title.indexOf('특수') !== -1) add('특수');
    return terms;
  }

  function _res(status, reason, failed) {
    return { status: status, reason: reason, failed_rules: failed || [] };
  }

  function judgeRules(unit, profile) {
    // p0/judge.py _judge_unit_rules (R0~R10) 1:1 이식.
    // 조건 텍스트 파생 속성(attrs)은 빌드 시 p0.judge.derive_attrs 로 계산해 unit.attrs 에 저장돼 있다.
    var a = unit.attrs || {};
    var conds = unit.conditions || [];

    // --- R0: 판단 불가 → 판정 보류
    if (!unit.employment_type || (!conds.length && !a.no_limits)) {
      return _res(HOLD, 'R0: 고용형태 또는 자격요건 근거를 원문에서 확정할 수 없음', ['R0']);
    }
    var fam = unit.employment_family;
    if (!fam || fam === '기타') return _res(HOLD, 'R0: 고용형태를 분류할 수 없음(판정 보류)', ['R0']);
    var region = unit.region || [];
    if (!region.length) return _res(HOLD, 'R0: 근무지역을 원문에서 확정할 수 없음(판정 보류)', ['R0']);
    if (!conds.length && !a.no_limits) return _res(HOLD, 'R0: 자격요건 근거가 없음(판정 보류)', ['R0']);

    var flags = a.conditional_flags || [];

    // --- R1: 고용형태
    var allowed = profile.employment_allowed || [];
    if (flags.indexOf('정규직 전환 조건부') !== -1) {
      return _res(CONDITIONAL, 'R1: 정규직 전환 조건부 — 조건부 지원 가능', ['R1']);
    }
    if (allowed.indexOf(fam) === -1) {
      return _res(REJECT, "R1: 고용형태 '" + unit.employment_type + "'(" + fam + ')가 허용 목록 [' + allowed.join(', ') + '] 밖', ['R1']);
    }

    // --- R2: 성별 제한
    var g = a.gender || '무관';
    if ((g === '남성' || g === '여성') && g !== profile.gender) {
      return _res(REJECT, 'R2: 성별 제한(' + g + ')이 프로필(' + profile.gender + ')과 다름', ['R2']);
    }

    // --- R3: 장애인·보훈 제한경쟁
    if (a.veteran_only && profile.veteran !== '취업지원대상자') {
      return _res(REJECT, 'R3: 보훈(취업지원대상자) 제한경쟁 단위 — 자격 없음', ['R3']);
    }
    if (a.disability_only && profile.disability === '없음') {
      return _res(REJECT, 'R3: 장애인 제한경쟁 단위 — 해당 자격 없음', ['R3']);
    }

    // --- R4: 지역
    var regs = region.map(String);
    var nationwide = regs.some(function (r) { return r.indexOf('전국') !== -1 || r.indexOf('재택') !== -1 || r.indexOf('원격') !== -1; });
    if (!nationwide) {
      var homes = profileRegions(profile);
      var flexible = !!profile.region_flexible;
      var matched = flexible || (homes.length > 0 && regs.some(function (r) { return homes.some(function (h) { return r.indexOf(h) !== -1; }); }));
      if (!matched) {
        return _res(REJECT, 'R4: 근무지 ' + '[' + regs.map(function (r) { return "'" + r + "'"; }).join(', ') + '] — 희망지역(' + (homes.join('·') || '미입력') + ') 아님', ['R4']);
      }
    }

    // --- R5: 연령·정년
    var age = profile.age;
    var amin = a.age_min, amax = a.age_max, ret = a.retirement_age;
    if (amin != null && age != null && age < amin) return _res(REJECT, 'R5: 연령 하한 만 ' + amin + '세 이상 — 프로필 ' + age + '세', ['R5']);
    if (ret != null && age != null && age > ret) return _res(REJECT, 'R5: 정년 만 ' + ret + '세 초과 — 프로필 ' + age + '세', ['R5']);
    if (amax != null && age != null && age > amax) return _res(REJECT, 'R5: 연령 상한 만 ' + amax + '세 이하 — 프로필 ' + age + '세', ['R5']);

    // --- R6: 학력
    var eduMin = a.education_min || '학력무관';
    if (eduRank(eduMin) > eduRank(String(profile.education || ''))) {
      return _res(REJECT, "R6: 요구 학력 '" + eduMin + "' > 프로필 '" + profile.education + "'", ['R6']);
    }

    // --- R7: 경력
    var expReq = a.experience_years;
    if (expReq && !a.experience_excused_by_education) {
      var have = profile.experience_years || 0;
      if (have < expReq) return _res(REJECT, 'R7: 필수 경력 ' + expReq + '년 이상 — 프로필 ' + have + '년', ['R7']);
    }

    // --- R8: 자격·면허·전공
    var licensesReq = a.licenses_required || [];
    if (licensesReq.length) {
      var held = profile.licenses || [];
      var matchedFlags = licensesReq.map(function (req) { return licenseMatch(req, held); });
      var satisfied = matchedFlags.some(Boolean); // license_logic 기본 ANY
      if (!satisfied) {
        if (a.license_acquirable_by_appointment) return _res(CONDITIONAL, 'R8: 자격·면허를 임용일까지 취득 조건부 — 조건부 지원 가능', ['R8']);
        return _res(REJECT, 'R8: 필수 자격·면허 미보유(' + licensesReq[0].slice(0, 40) + '…)', ['R8']);
      }
    }
    var majorReq = a.major_required || [];
    if (majorReq.length) {
      var myMajor = String(profile.major || '');
      var okMajor = !!myMajor && majorReq.some(function (m) {
        return licNorm(m).indexOf(licNorm(myMajor)) !== -1 || licNorm(myMajor).indexOf(licNorm(m)) !== -1;
      });
      if (!okMajor) return _res(REJECT, 'R8: 필수 전공(' + majorReq[0] + ') 미보유', ['R8']);
    }

    // --- R9: 조건부 사유
    if (flags.length) {
      return _res(CONDITIONAL, 'R9: 근무조건 조건부(' + flags.join(', ') + ') — 조건부 지원 가능', ['R9']);
    }

    // --- R10: 우대 조건 미충족은 판정을 바꾸지 않는다
    return _res(AVAILABLE, 'R9·R10: 필수 요건 충족, 단순 우대요건은 판정에 영향 없음', []);
  }

  function judgeUnit(unit, profile) {
    // p0/judge.py judge_unit = rules + M2 면허 가드(_apply_license_guard)
    var r = judgeRules(unit, profile);
    if (unit.license_guard && (r.status === AVAILABLE || r.status === CONDITIONAL)) {
      return _res(HOLD, LICENSE_GUARD_MESSAGE, ['R0']);
    }
    return r;
  }

  // ---------- 쉬운 말 1줄 근거 (정확한 판정 결과를 비개발자 한국어로) ----------
  function cleanLicenseLabel(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    var hadDriveLic = /운전\s*면허/.test(t);
    t = t.replace(/^[「『][^」』]+[」』]\s*(?:에 따른|에 의한)\s*/, '');
    t = t.replace(/^(?:국가기술자격법(?:상|에 의한)?|철도안전법에 의한)\s*/, '');
    t = t.replace(/^[^:]{1,24}:\s*/, '');
    t = t.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(/\s*(?:또는|이상|및|·)\s*/g, '|').split('|')[0].trim();
    t = t.replace(/\s*(?:면허증?|자격증)\s*(?:를|을)?\s*(?:소지|보유|제출|취득)[\s\S]*$/, '');
    t = t.replace(/\s*(?:소지자|보유자|제출자|취득자|경력자|기장)[\s\S]*$/, '');
    t = t.replace(/\s*(?:자격증|면허증?)$/, '');
    t = t.replace(/[\s,:;·]+$/, '').trim();
    if (hadDriveLic && /운전$/.test(t)) t += '면허';
    if (hadDriveLic && /^1종 보통$/.test(t)) t = '1종 보통 운전면허';
    if (/^(공고일|지원|응시)/.test(t) || t.length < 2) t = '원문 자격요건';
    if (t.length > 18) t = t.slice(0, 17).trim() + '…';
    return t;
  }

  function easyReason(unit, profile, verdict) {
    // 판정 결과(status·failed_rules)를 원문 용어 없이 그대로 풀어쓴 1줄 근거.
    if (!verdict) return '';
    var a = unit.attrs || {};
    var status = verdict.status;
    var rule = (verdict.failed_rules || [])[0];

    if (status === AVAILABLE) {
      var parts = [];
      var regs = unit.region || [];
      var nation = regs.some(function (r) { return /전국|재택|원격/.test(String(r)); });
      if (nation) parts.push('전국 모집');
      else if (profile.region_flexible) parts.push('지역 무관');
      else parts.push(profile.region + ' 근무지 일치');
      var eduMin = a.education_min || '학력무관';
      parts.push(eduMin === '학력무관' ? '학력 무관' : eduMin + ' 이상 충족');
      var expReq = a.experience_years;
      parts.push((expReq && !a.experience_excused_by_education) ? '경력 ' + expReq + '년 충족' : '경력 무관');
      var lic = a.licenses_required || [];
      if (lic.length) {
        var held = profile.licenses || [], hit = null;
        for (var i = 0; i < held.length && !hit; i++) {
          for (var j = 0; j < lic.length; j++) {
            if (licenseMatch(lic[j], [held[i]])) { hit = held[i]; break; }
          }
        }
        parts.push((hit || cleanLicenseLabel(lic[0])) + ' 보유');
      }
      return parts.join(' · ');
    }

    if (status === CONDITIONAL) {
      if (rule === 'R1') return '정규직 전환 조건부';
      if (rule === 'R8') return '자격·면허를 임용일까지 취득하면 지원 가능';
      if (rule === 'R9') {
        var fl = a.conditional_flags || [];
        return '근무조건 조건부' + (fl.length ? '(' + fl.join(', ') + ')' : '');
      }
      return '조건부 지원 가능 · 원문 확인';
    }

    if (status === HOLD) {
      var reason = verdict.reason || '';
      if (reason.indexOf('면허') !== -1) return '면허·자격 요건 원문 확인 필요';
      if (reason.indexOf('고용형태') !== -1) return '고용형태 원문 확인 필요';
      if (reason.indexOf('근무지역') !== -1) return '근무지역 원문 확인 필요';
      if (reason.indexOf('자격요건') !== -1) return '자격요건 원문 확인 필요';
      return '원문 확인 필요';
    }

    // REJECT — 실패한 규칙을 쉬운 말로
    if (rule === 'R1') return '고용형태 조건 제외 · ' + (unit.employment_type || unit.employment_family || '');
    if (rule === 'R2') return '성별 제한 · ' + (a.gender || '') + '만 지원 가능';
    if (rule === 'R3') return a.veteran_only ? '보훈 취업지원대상자만 지원 가능' : '장애인만 지원 가능';
    if (rule === 'R4') {
      var rs = unit.region || [];
      var shown = rs.slice(0, 3).join('·') + (rs.length > 3 ? ' 외' : '');
      return '지역 불일치(' + shown + '만 가능)';
    }
    if (rule === 'R5') {
      if (a.age_min != null) return '연령 미달(만 ' + a.age_min + '세 이상)';
      if (a.retirement_age != null) return '정년 초과(만 ' + a.retirement_age + '세 기준)';
      if (a.age_max != null) return '연령 상한 초과(만 ' + a.age_max + '세 이하)';
      return '연령 기준 미달';
    }
    if (rule === 'R6') return '학력 기준 미달(' + (a.education_min || '') + ' 이상 필요)';
    if (rule === 'R7') return '경력 부족(' + a.experience_years + '년 이상 필요)';
    if (rule === 'R8') {
      var lic2 = a.licenses_required || [], maj = a.major_required || [];
      if (lic2.length) return '필수 면허 미보유(' + cleanLicenseLabel(lic2[0]) + ')';
      if (maj.length) return '필수 전공 미보유(' + maj[0] + ')';
      return '자격요건 미충족';
    }
    return verdict.reason || '';
  }

  function plainRuleReason(reason) {
    return String(reason || '').replace(/^R\d+:\s*/, '');
  }

  function easyShortLabel(status) {
    if (status === AVAILABLE) return '가능';
    if (status === CONDITIONAL) return '조건부';
    if (status === HOLD) return '보류';
    return '불가';
  }
  // v8.5.3 — 판정 요약 줄: 라벨은 굵게(<b>), 근거는 괄호로 묶어 라벨에 속한 근거임을 분명히 한다.
  //   예) <b>가능</b> (대구 근무지 일치 · 학력 무관 · 경력 무관) · <b>불가</b> (고용형태 조건 제외 · 기간제)
  function easySummaryHtml(status, reason) {
    return '<b>' + esc(easyShortLabel(status)) + '</b> (' + esc(reason || '') + ')';
  }

  // ---------- 날짜 ----------
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function todayStr(d) {
    var dt = d || new Date();
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }
  function parseDateStr(s) {
    var p = String(s || '').split('-').map(Number);
    return Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1);
  }
  function dayDiff(dateStr, fromStr) {
    return Math.round((parseDateStr(dateStr) - parseDateStr(fromStr)) / 86400000);
  }
  function addDaysStr(dateStr, n) {
    var ms = parseDateStr(dateStr) + n * 86400000;
    var d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function weekdayKo(dateStr) {
    var ms = parseDateStr(dateStr);
    return WEEKDAYS[new Date(ms).getUTCDay()];
  }
  function fmtDateKo(dateStr) {
    if (!dateStr) return '마감일 미상';
    var p = dateStr.split('-');
    return p[0] + '.' + p[1] + '.' + p[2] + ' (' + weekdayKo(dateStr) + ')';
  }
  function ddayInfo(dateStr, today) {
    if (!dateStr) return { days: null, label: '미상', tone: 'far', past: false };
    var t = today || todayStr();
    var days = dayDiff(dateStr, t);
    if (days > 0) return { days: days, label: 'D-' + days, tone: days <= 7 ? 'soon' : 'far', past: false };
    if (days === 0) return { days: 0, label: 'D-DAY', tone: 'today', past: false };
    return { days: days, label: '마감', tone: 'past', past: true };
  }

  // ---------- .ics (RFC 5545) ----------
  function icsEscape(s) {
    return String(s == null ? '' : s)
      .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n');
  }
  function utf8Len(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    return unescape(encodeURIComponent(s)).length;
  }
  function foldLine(line) {
    if (utf8Len(line) <= 75) return line;
    var out = '';
    var cur = '';
    var curBytes = 0;
    var first = true;
    var limit = first ? 75 : 74; // 이어지는 줄은 맨 앞 공백(1바이트) 포함 75바이트
    var chars = Array.from(line);
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      var b = utf8Len(ch);
      if (curBytes + b > limit) {
        out += cur + '\r\n ';
        cur = '';
        curBytes = 0;
        first = false;
        limit = 74;
      }
      cur += ch;
      curBytes += b;
    }
    return out + cur;
  }
  // v8.7.4.10 — 날짜 + 분(minute-of-day) → KST 벽시계 타임스탬프 YYYYMMDDTHHMMSS (자정 넘김은 날짜 증가로 처리)
  function icsWallStamp(dateStr, minOfDay) {
    var y = parseInt(dateStr.slice(0, 4), 10), mo = parseInt(dateStr.slice(5, 7), 10), da = parseInt(dateStr.slice(8, 10), 10);
    var dt = new Date(Date.UTC(y, mo - 1, da, 0, 0, 0));
    dt.setUTCMinutes(dt.getUTCMinutes() + minOfDay);
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return dt.getUTCFullYear() + p2(dt.getUTCMonth() + 1) + p2(dt.getUTCDate()) + 'T' + p2(dt.getUTCHours()) + p2(dt.getUTCMinutes()) + '00';
  }
  function buildICS(items, dtstamp) {
    var stamp = dtstamp || (todayStr().replace(/-/g, '') + 'T000000Z');
    var list = items || [];
    // v8.7.4.10 — 마감 시각(HH:MM)이 있는 항목은 종일(VALUE=DATE) 대신 KST 시각 일정으로 내보낸다.
    var hasTimed = false;
    for (var ti = 0; ti < list.length; ti++) {
      var t0 = list[ti] || {};
      if (/^\d{2}:\d{2}$/.test(String(t0.time || '')) && /^\d{4}-\d{2}-\d{2}$/.test(String(t0.date || ''))) { hasTimed = true; break; }
    }
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//NEXT JOB//Private Beta 2026-12-25//KO',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:NEXT JOB 마감일 (비공개 베타)',
      'X-WR-TIMEZONE:Asia/Seoul'
    ];
    if (hasTimed) {
      // Asia/Seoul 고정 +0900 (DST 없음) — iPhone·Google 캘린더가 TZID 시각을 정확히 해석하도록 최소 VTIMEZONE
      lines.push('BEGIN:VTIMEZONE');
      lines.push('TZID:Asia/Seoul');
      lines.push('BEGIN:STANDARD');
      lines.push('DTSTART:19700101T000000');
      lines.push('TZOFFSETFROM:+0900');
      lines.push('TZOFFSETTO:+0900');
      lines.push('TZNAME:KST');
      lines.push('END:STANDARD');
      lines.push('END:VTIMEZONE');
    }
    var count = 0;
    for (var i = 0; i < list.length; i++) {
      var it = list[i] || {};
      var ds = String(it.date || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) continue;
      var d = ds.replace(/-/g, '');
      var next = addDaysStr(ds, 1).replace(/-/g, '');
      var tm = String(it.time || '').match(/^(\d{2}):(\d{2})$/);
      var timed = false, startMin = 0;
      if (tm) {
        var hh = parseInt(tm[1], 10), mi = parseInt(tm[2], 10);
        if ((hh >= 0 && hh <= 23 && mi >= 0 && mi <= 59) || (hh === 24 && mi === 0)) {
          startMin = hh * 60 + mi;   // 24:00 → 다음 날 00:00
          timed = true;
        }
      }
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + String(it.uid || ('evt-' + count + '-' + d)) + '@nextjob.beta');
      lines.push('DTSTAMP:' + stamp);
      if (timed) {
        lines.push('DTSTART;TZID=Asia/Seoul:' + icsWallStamp(ds, startMin));
        lines.push('DTEND;TZID=Asia/Seoul:' + icsWallStamp(ds, startMin + 30));   // 마감 시각 +30분 슬롯
      } else {
        lines.push('DTSTART;VALUE=DATE:' + d);
        lines.push('DTEND;VALUE=DATE:' + next);
      }
      lines.push('SUMMARY:' + icsEscape(it.title || 'NEXT JOB 마감'));
      if (it.description) lines.push('DESCRIPTION:' + icsEscape(it.description));
      if (it.url) lines.push('URL:' + String(it.url).replace(/[\r\n]/g, ''));
      lines.push('END:VEVENT');
      count++;
    }
    lines.push('END:VCALENDAR');
    return lines.map(foldLine).join('\r\n') + '\r\n';
  }

  // ---------- 피드백 리포트 (외부 전송 0, 복사용 텍스트) ----------
  function buildFeedbackReport(ctx) {
    var L = [];
    L.push('[NEXT JOB 비공개 베타 피드백]');
    L.push('시각: ' + ctx.nowKst);
    L.push('앱: ' + ctx.version + ' · 데이터: 2026-12-25 실측 43공고 스냅샷 (이미지 공고 7건 제외)');
    L.push('내 조건: ' + ctx.profileSummary);
    L.push('화면: ' + ctx.screen);
    if (ctx.posting) {
      L.push('공고: ' + ctx.posting.id + ' · ' + ctx.posting.org + ' — ' + ctx.posting.title);
      L.push('공고 URL: ' + ctx.posting.url);
      if (ctx.posting.deadline && ctx.posting.deadline.date) {
        L.push('마감일(알리오 채용기간): ' + ctx.posting.deadline.date + (ctx.posting.deadline.time ? ' ' + ctx.posting.deadline.time : ''));
      }
    }
    if (ctx.unit) {
      L.push('모집단위: ' + ctx.unit.name + ' [' + ctx.unit.key + ']');
      L.push('고용형태: ' + ctx.unit.employment_type + ' · 근무지: ' + (ctx.unit.region || []).join(', ') + ' · 인원: ' + (ctx.unit.headcount == null ? '미상' : ctx.unit.headcount + '명'));
      L.push('원문 근거: ' + (ctx.unit.evidence.file || '') + ' p.' + (ctx.unit.evidence.page == null ? '?' : ctx.unit.evidence.page) + ' — "' + ctx.unit.evidence.quote + '"');
      if (ctx.unit.license_flag !== 'NONE') {
        L.push('면허 필터: ' + ctx.unit.license_flag + ' (' + (ctx.unit.license_matched || []).join(', ') + ')');
      }
    }
    if (ctx.verdict) L.push('화면 판정: ' + ctx.verdict.status + ' — ' + ctx.verdict.reason);
    if (ctx.status) L.push('저장 상태: ' + (ctx.status === 'saved' ? '관심 저장' : ctx.status === 'applied' ? '지원 공고' : '없음'));
    L.push('이상한 점 메모: ' + (ctx.memo && String(ctx.memo).trim() ? String(ctx.memo).trim() : '(비어 있음)'));
    return L.join('\n');
  }

  // ---------- 스펙업 추천 (v7) ----------
  // 자격증 1개를 더 땄을 때 기존 '지원 불가' → '지원 가능'(또는 '조건부')로 새로 바뀌는
  // 모집단위를 실데이터(unit.attrs · judgeUnit)로 즉석 계산한다. 가짜 숫자·하드코딩 추천 0건.
  // - 후보는 자격증 사전(certs)의 표준 명칭만 쓰고, 판정은 홈과 같은 judgeUnit을 그대로 재실행한다.
  // - 전문면허직 배제: 사전 group '전문면허' 자격증은 후보에서 빼고, 단위도 기본 표시 집합만 센다.
  // - opts.isShown(unit)으로 집계 대상을 정한다. 기본값은 홈 기본 표시(license_flag==='NONE')라
  //   '+N곳'이 홈의 '지원 가능' 카운트 증가분과 정확히 같다.
  function profileWithLicense(profile, name) {
    var p = {}, k;
    for (k in profile) if (Object.prototype.hasOwnProperty.call(profile, k)) p[k] = profile[k];
    p.licenses = (profile.licenses || []).concat([name]);
    return p;
  }
  function specupCompute(units, certs, profile, opts) {
    opts = opts || {};
    var isShown = typeof opts.isShown === 'function' ? opts.isShown : function (u) { return u.license_flag === 'NONE'; };
    var curReject = [], i, j;
    for (i = 0; i < (units || []).length; i++) {
      var u = units[i];
      if (!isShown(u)) continue;
      var req = (u.attrs && u.attrs.licenses_required) || [];
      if (!req.length) continue;              // 면허 요건이 없으면 자격증 추가로 판정이 바뀌지 않는다
      if (judgeUnit(u, profile).status !== REJECT) continue;
      curReject.push(u);
    }
    if (!curReject.length) return { total: 0, items: [] };
    var held = profile.licenses || [];
    var out = [];
    var list = (certs || []).filter(function (c) { return c && c.name; });
    for (i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.group === '전문면허') continue;   // 전문면허직 배제 원칙
      if (held.indexOf(c.name) !== -1) continue;   // 이미 똑같은 명칭으로 보유
      // 이미 보유한 자격증이 요건을 충족하는 단위는 현재 판정이 REJECT가 아니라 curReject에 없으므로,
      // 시뮬레이션 자체가 '새로 열리는 단위 0건'이면 자동으로 후보에서 빠진다(과거 보유분과의 중복 추천 방지).
      var np = profileWithLicense(profile, c.name);
      var opened = [];
      for (j = 0; j < curReject.length; j++) {
        var after = judgeUnit(curReject[j], np);
        if (after.status === AVAILABLE || after.status === CONDITIONAL) opened.push({ key: curReject[j].key, status: after.status });
      }
      if (!opened.length) continue;
      out.push({ name: c.name, group: c.group || '', count: opened.length, opened: opened });
    }
    // 연 곳 많은 순 → 짧은 명칭 순 → 사전 순
    out.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      if (a.name.length !== b.name.length) return a.name.length - b.name.length;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    // 같은 모집단위 집합을 여는 중복 후보(예: '운전면허' vs '1종 대형 운전면허')는 한 번만
    var seen = {}, dedup = [];
    for (i = 0; i < out.length; i++) {
      var it = out[i];
      var sig = it.opened.map(function (x) { return x.key; }).sort().join('|');
      if (seen[sig]) continue;
      seen[sig] = 1;
      it.sig = sig;
      dedup.push(it);
    }
    return { total: dedup.length, items: dedup };
  }

  // ---------- v8.7.4.8 스펙업 실시간 — 마감 전 판독 공고 기준 즉석 계산 (순수 코어 · DOM 없음) ----------
  //   · 기존 specupCompute(43공고 스냅샷 beta_jobs.js UNITS)와 달리, 실시간 홈 기본 목록과 '완전히 같은 모수'를 쓴다:
  //       general 트랙 · parsed_digest 있음 · 품질 컷(확인됨 5/9↑) · 마감 전(!liveDeadlinePast).
  //   · 판정은 홈 카드와 100% 같은 pvVerdict(pvDigestReq(d, job), profile) 경로를 그대로 재실행한다.
  //   · 집계: 현재 ✗ 조건 미달인 공고 중 자격증 1개를 추가했을 때 홈 기본 목록(지원 가능/확인 필요)에 새로 나타나는 공고만 센다.
  //       → '+N곳' = 자격증 추가 후 홈 기본 목록 표시 건수 증가분과 정확히 같다(불변식).
  //   · 후보: CERTS 중 전문면허 그룹 제외 · 이미 보유한 자격증 제외 · 같은 공고 집합을 여는 중복 후보는 한 번만.
  function specupLivePool(jobs, digest, opts) {
    opts = opts || {};
    var now = opts.now || kstNow();
    var out = [];
    for (var i = 0; i < (jobs || []).length; i++) {
      var j = jobs[i];
      if (!j || (j.track && j.track !== 'general')) continue;
      var d = digest && digest[j.id];
      if (!d) continue;
      if ((d[PV_DI.OK] | 0) < QUALITY_CUT_MIN) continue;
      if (liveDeadlinePast(j, now, digest)) continue;
      out.push(j);
    }
    return out;
  }
  function specupLiveCompute(jobs, digest, certs, profile, opts) {
    opts = opts || {};
    var now = opts.now || kstNow();
    var pool = specupLivePool(jobs, digest, { now: now });
    var dist = { avail: 0, check: 0, fail: 0 };
    var failJobs = [];
    for (var i = 0; i < pool.length; i++) {
      var j = pool[i], d = digest[j.id];
      var v = pvVerdict(pvDigestReq(d, j), profile);
      if (v && dist.hasOwnProperty(v.status)) dist[v.status]++;
      if (!v || v.status !== PV_FAIL) continue;
      var lc = null, chks = v.checks || [];
      for (var c0 = 0; c0 < chks.length; c0++) if (chks[c0].key === '필수 자격증') lc = chks[c0];
      if (!lc || lc.r !== 'fail') continue;   // 자격증 추가로 바뀔 수 없는 미달(지역·고용형태·학력 등)은 제외
      failJobs.push({ j: j, items: pvSplit(lc.text || '') });
    }
    if (!failJobs.length || !profile) return { pool: pool.length, total: 0, items: [], dist: dist };
    var held = profile.licenses || [];
    var list = (certs || []).filter(function (c) { return c && c.name; });
    var out = [];
    for (i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.group === '전문면허') continue;   // 전문면허직 배제 원칙
      if (held.indexOf(c.name) !== -1) continue;   // 이미 보유한 자격증 제외
      // 빠른 필터: 이 자격증이 미달 공고의 자격 요건 문구 중 하나에 실제로 걸려야만 판정이 바뀔 수 있다
      var maybe = false;
      for (var f = 0; f < failJobs.length && !maybe; f++) {
        var its = failJobs[f].items;
        for (var t = 0; t < its.length; t++) { if (pvLicenseHeld(its[t], [c.name])) { maybe = true; break; } }
      }
      if (!maybe) continue;
      var np = profileWithLicense(profile, c.name);
      var opened = [], aN = 0, cN = 0;
      for (var k = 0; k < failJobs.length; k++) {
        var x = failJobs[k];
        var v2 = pvVerdict(pvDigestReq(digest[x.j.id], x.j), np);
        if (v2.status === PV_AVAIL || v2.status === PV_CHECK) {
          if (v2.status === PV_AVAIL) aN++; else cN++;
          opened.push({ id: x.j.id, status: v2.status, org: x.j.org || '', title: x.j.title || '', deadline: x.j.deadline || '' });
        }
      }
      if (!opened.length) continue;
      out.push({ name: c.name, group: c.group || '', count: opened.length, avail: aN, check: cN, opened: opened });
    }
    // 연 곳 많은 순 → 짧은 명칭 순 → 사전 순 (기존 specupCompute 와 동일)
    out.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      if (a.name.length !== b.name.length) return a.name.length - b.name.length;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    // 같은 공고 집합을 여는 중복 후보(예: '운전면허' vs '1종 보통 운전면허')는 한 번만
    var seen = {}, dedup = [];
    for (i = 0; i < out.length; i++) {
      var it = out[i];
      var sig = it.opened.map(function (o) { return o.id; }).sort().join('|');
      if (seen[sig]) continue;
      seen[sig] = 1;
      it.sig = sig;
      dedup.push(it);
    }
    return { pool: pool.length, total: dedup.length, items: dedup, dist: dist };
  }

  // =====================================================================
  // v8.6 실시간 공식 OpenAPI 목록 — 순수 헬퍼 (DOM 없이 Node 테스트에서도 호출)
  //   · live_jobs.js(window.NEXTJOB_LIVE)는 cols + rows 압축 배열 → decodeLive 로 객체 배열 복원
  //   · 실시간 목록은 첨부 공고문 판독 전이므로 판정(가능/불가) 로직이 없다(라이브 필터만)
  // =====================================================================
  var LIVE_SOURCES = { alio: '잡알리오', narajob: '나라일터', cleaneye: '클린아이', seoul_edu: '서울교육일자리포털' };
  var LIVE_RULES = { teacher: '교사', pro_license: '전문면허직' };
  var LIVE_PAGE_SIZE = 25;
  function fmtNum(n) {
    var s = String(n == null ? '' : n);
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function decodeLive(raw) {
    if (!raw || !Array.isArray(raw.cols) || !Array.isArray(raw.jobs)) return { meta: {}, cols: [], jobs: [], parsed: {}, parsedIndex: [], parsedDigest: {} };
    var cols = raw.cols, rows = raw.jobs, out = new Array(rows.length);
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], o = {};
      for (var j = 0; j < cols.length; j++) o[cols[j]] = r[j];
      out[i] = o;
    }
    // v8.7 분리 저장: 판독 상세는 live_jobs.js 에 없다(parsed_index = 청크별 key 목록, 실제 레코드는 지연 로드 청크).
    var parsedIndex = Array.isArray(raw.parsed_index) ? raw.parsed_index : [];
    var parsedDigest = (raw.parsed_digest && typeof raw.parsed_digest === 'object' && !Array.isArray(raw.parsed_digest)) ? raw.parsed_digest : {};
    return { meta: raw.meta || {}, cols: cols, jobs: out, parsed: (raw.parsed && typeof raw.parsed === 'object' && !Array.isArray(raw.parsed)) ? raw.parsed : {}, parsedIndex: parsedIndex, parsedDigest: parsedDigest };
  }
  // v8.7.4.5 — 고용형태(emp) 빈칸 보정: 나라일터·서울교육일자리포털 OpenAPI는 고용형태 항목이 없어
  //   제목(title)·구분(cat)에 적힌 문구에서만 보수적으로 추정한다. 이미 emp 가 있으면 절대 덮지 않는다.
  //   추정 근거가 약하면(자원봉사·봉사자 위촉, 정규교원 구분 등) 빈 값 유지 → 상세에 '원문 확인 필요'.
  var EMP_INFER_BASIS = '제목·구분 기준';
  function inferEmp(title, cat) {
    var t = String(title == null ? '' : title).replace(/\s+/g, ' ');
    var c = String(cat == null ? '' : cat).replace(/\s+/g, ' ');
    var s = c + ' ' + t;
    if (!s.trim()) return '';
    // 0) 자원봉사자·봉사자 위촉, 배움터지킴이·안전지킴이 — 근로계약 고용형태가 아님 → 추정하지 않는다
    if (/자원\s*봉사자|봉사자|배움터\s*지킴이|안전\s*지킴이/.test(t)) return '';
    // 1) 기간제 — 가장 흔하고 명시적 · '인턴교사 … 기간제 교사'처럼 인턴과 겹쳐도 기간제 우선
    if (/기간제/.test(s)) return '기간제';
    // 2) 공무직 · 무기계약직 (둘 다 적혀 있으면 공무직)
    if (/공무직/.test(s)) return '공무직';
    if (/무기계약|무기직/.test(s)) return '무기계약직';
    // 3) 임기제(일반·전문·시간선택제·한시임기제)
    if (/임기제/.test(s)) return '임기제';
    // 4) 인턴(청년·체험형·채용형·연구인턴)
    if (/인턴/.test(s)) return '인턴';
    // 5) 시간강사(계약제교원 ＞ 시간강사 구분 포함)
    if (/시간강사/.test(s)) return '시간강사';
    // 6) 대체근로자·대체인력·휴직/결원 대체(강사·교사) — '사립학교사무직원(정규직)' 구분이어도 정규직으로 보지 않는다
    if (/대체근로자|대체인력|대체직원|휴직\s*대체|결원\s*대체|대체[^,]{0,8}(강사|교사)/.test(t)) return '계약직';
    // 7) 계약직 · 촉탁직 · 위촉직 · 강사
    if (/계약직/.test(s)) return '계약직';
    if (/촉탁/.test(s)) return '촉탁직';
    if (/위촉/.test(s)) return '위촉직';
    if (/강사/.test(s)) return '강사';
    // 8) 정규직 — 제목·구분에 '정규직'이 명시된 경우만(정규교원 구분은 '정규직' 문구가 아니라 보류)
    if (/정규직/.test(s)) return '정규직';
    return '';
  }
  function liveEmpOf(j) {
    // 원본 emp 가 있으면 그대로(덮지 않음). 없으면 제목·구분에서 추정 → { text, inferred }
    if (!j) return { text: '', inferred: false };
    var raw = String(j.emp == null ? '' : j.emp).replace(/\s+/g, ' ').trim();
    if (raw) return { text: raw, inferred: false };
    var g = inferEmp(j.title, j.cat);
    return g ? { text: g, inferred: true } : { text: '', inferred: false };
  }
  // v8.7.4.7 — 고용형태 표기 → 허용 목록(EMP_FAMILIES) 버킷 정규화 (순수 헬퍼)
  //   · 실측 원본 emp 16종: 정규직 · 일반정규직 · 비정규직 · 기간제 · 일반계약직 · 전문계약직 · 무기계약직 ·
  //     청년인턴(체험형/채용형) · 인턴 · 비상임 · '정규직,비정규직' 같은 쉼표 조합
  //   · '무기계약직'은 '계약직' 부분 문자열을 포함하므로 먼저 잡는다 · '비정규직'은 정규직이 아니라 기간제·계약직 묶음
  //   · '임기제 · 시간강사 · 촉탁 · 위촉 · 강사'는 EMP_FAMILIES 에 별도 칩이 없어 계약직으로 분류
  //   · '비상임'처럼 어느 칩에도 해당하지 않는 표기는 [] → 분류 불가 → 판정은 '확인 필요'(거부 금지)
  function empBucketsOf(text) {
    var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!s) return [];
    var out = [];
    function add(b) { if (out.indexOf(b) === -1) out.push(b); }
    var parts = s.split(/\s*[,·/]\s*/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      if (/비상임|임원|위원|자문/.test(p)) continue;
      if (/무기\s*계약|무기직/.test(p)) { add('무기계약직'); continue; }
      if (/공무직/.test(p)) { add('공무직'); continue; }
      // v8.7.4.13 — '전공의'는 칩이 없어졌으니 별도 버킷을 만들지 않는다(어느 버킷에도 안 들어가면 판정은 '확인 필요' — 거부 금지). 면허직 포함 ON일 때 병원 수련직이 와도 크래시/오분류 없음.
      if (/전공의|레지던트/.test(p)) continue;
      if (/비정규/.test(p)) { add('기간제'); add('계약직'); }
      if (/(?:^|[^비])정규\s*직/.test(p)) add('정규직');
      if (/기간제|육아\s*휴직\s*대체|대체\s*근로|대체\s*인력/.test(p)) add('기간제');
      if (/계약직|임기제|촉탁|위촉|강사/.test(p)) add('계약직');
      if (/인턴|체험형|채용형/.test(p)) add('인턴');
    }
    return out;
  }
  // v8.7 — 첨부 공고문 판독 결과(parsed) 순수 헬퍼
  var PARSED_FIELD_ORDER = ['모집분야', '채용인원', '학력', '경력', '필수 자격증', '지역', '급여/보수', '근무시간', '접수마감'];
  var PARSED_STATUS = { OK: '확인됨', NEED: '원문 확인 필요', API: 'API 메타로 보완' };
  var PARSED_CHUNK_VERSION = 2;
  var PARSED_CHUNK_PREFIX = 'live_parsed_';
  function parsedChunkFileName(idx) { return PARSED_CHUNK_PREFIX + (idx + 1) + '.js'; }
  function parsedIndexMap(parsedIndex) {
    // parsed_index[[id…], …] → { id: 청크 인덱스 0-based }
    var m = {};
    for (var i = 0; i < (parsedIndex || []).length; i++) {
      var ids = parsedIndex[i] || [];
      for (var j = 0; j < ids.length; j++) m[ids[j]] = i;
    }
    return m;
  }
  function decodeParsedNeed(n) {
    var o = { value: String(n[0]) };
    if (n[1]) o.note = String(n[1]);
    return o;
  }
  function decodeParsedRecord(arr) {
    // v2 축약 레코드 [batch, flags(1=synthetic), notes[], 필드 9개] → 앱이 읽는 구 형태 객체
    if (!Array.isArray(arr) || arr.length !== 3 + PARSED_FIELD_ORDER.length) throw new Error('bad parsed record');
    var flags = arr[1] | 0, rec = { batch: String(arr[0] || '') };
    if (flags & 1) rec.synthetic = true;
    if (Array.isArray(arr[2]) && arr[2].length) rec.notes = arr[2].map(String);
    var fields = {};
    for (var i = 0; i < PARSED_FIELD_ORDER.length; i++) {
      var fr = arr[3 + i] || [], code = fr[0], f = {};
      if (code === 0) {
        if (!Array.isArray(fr[1])) throw new Error('bad confirmed field');
        f.status = PARSED_STATUS.OK;
        f.items = fr[1].map(function (it) { return { value: String(it[0]), quote: String(it[1]) }; });
        if (fr[2] && fr[2].length) f.need = fr[2].map(decodeParsedNeed);
      } else if (code === 2) {
        f.status = PARSED_STATUS.API; f.items = [];
        if (fr[1]) f.api_meta_fallback = String(fr[1]);
      } else if (code === 1) {
        f.status = PARSED_STATUS.NEED; f.items = [];
        if (fr[1] && fr[1].length) f.need = fr[1].map(decodeParsedNeed);
      } else {
        throw new Error('bad parsed field code');
      }
      fields[PARSED_FIELD_ORDER[i]] = f;
    }
    rec.fields = fields;
    return rec;
  }
  function decodeParsedChunk(raw) {
    // live_parsed_N.js 값({v:2, records:{id:[…]}}) → { id: 구 형태 레코드 }
    var out = {};
    if (!raw || raw.v !== PARSED_CHUNK_VERSION || !raw.records || typeof raw.records !== 'object') return out;
    for (var id in raw.records) {
      if (!Object.prototype.hasOwnProperty.call(raw.records, id)) continue;
      try { out[id] = decodeParsedRecord(raw.records[id]); } catch (e) { /* 손상 레코드는 제외 */ }
    }
    return out;
  }
  // =====================================================================
  // v8.7.4 — 첨부 공고문 판독 ↔ 내 조건 1:1 대조 엔진 (순수 코어 · DOM 없음)
  //   · 입력: parsed_digest 항목(19칸 배열) 또는 판독 레코드(상세 시트) + 내 조건 profile
  //   · 원칙: 명시된 요건만 대조 · 제한 미기재(서류 내 제한문구 없음)는 감점 아님
  //           · 직무별 상이·전공 등 단정 불가 → 확인 필요 · 명확한 불일치만 조건 미달
  //   · 3단계 상태: 0 명시됨 / 1 제한 미기재(회색) / 2 원문 직접 확인(주황)
  // =====================================================================
  var QUALITY_CUT_MIN = 5;
  var PV_AVAIL = 'avail', PV_CHECK = 'check', PV_FAIL = 'fail';
  var PV_LABEL = { avail: '지원 가능', check: '확인 필요', fail: '조건 미달' };
  var PV_DI = { NEED: 0, PAY: 1, OK: 2, EV: 3, LIM: 4, TILE: 5, COUNT: 6, PAYCARD: 7, HOURS: 8, UNITS: 9, EDU_T: 10, EDU_X: 11, EXP_T: 12, EXP_X: 13, LIC_T: 14, LIC_X: 15, REG_T: 16, REG_X: 17, REG_SHORT: 18, TIME: 19, HINT: 20 };
  var TIER_STATED = 0, TIER_NORESTRICT = 1, TIER_DIRECT = 2;
  var PV_SEP = ' \u23ce ';
  var PV_RESTRICT = ['학력', '경력', '필수 자격증'];
  var PV_UNCLEAN_RX = /이미지|OCR|스캔|표 레이아웃/;
  // v8.7.4.20 — 직무 분류(11종 · build_live_data.py job_field_of 와 같은 목록) · 카드 좌측 타일 2글자(같은 분류의 짧은 표기)
  //   · 화면의 '직무 필터' 칩과 카드 타일이 같은 분류를 쓴다. '경영·임원'은 고위직(개방형직위·본부장·원장·이사장·감사·센터장·실장 등) 전용.
  var JOB_FIELDS = ['경영·임원', '사무·행정', 'IT·전산', '연구·개발', '시설·기술', '의료·보건', '복지·상담', '문화·예술', '교육·강사', '현장·지원', '기타'];
  var FIELD_TILE = { '경영·임원': '임원', '사무·행정': '행정', 'IT·전산': '전산', '연구·개발': '연구', '시설·기술': '기술', '의료·보건': '의료', '복지·상담': '복지', '문화·예술': '문화', '교육·강사': '교육', '현장·지원': '현장', '기타': '기타' };
  function jobFieldOf(j) { var f = j && j.field; return (typeof f === 'string' && JOB_FIELDS.indexOf(f) !== -1) ? f : '기타'; }
  function jobFieldTile(j) { return FIELD_TILE[jobFieldOf(j)] || '기타'; }
  function sanitizeFeedMode(v) { return v === 'all' ? 'all' : 'match'; }
  // v8.7.4.20 #37531 — 공무직 등급 글자가 직무명에 붙어 있는 표기 보정: '보안직가' → '보안직 가' (단독 등급 글자만 · 문장 속 단어는 건드리지 않음)
  function prettyUnitName(name) {
    var s = String(name || '');
    if (!s) return '';
    return s.replace(/([가-힣]{2,}(?:직|관|원|장))([가나다])(?=$|[\s()\[\]\/·,])/g, '$1 $2');
  }
  function filterJobsByField(jobs, field) {
    var arr = jobs || [];
    if (!field || field === 'all' || JOB_FIELDS.indexOf(field) === -1) return arr.slice();
    var out = [];
    for (var i = 0; i < arr.length; i++) if (jobFieldOf(arr[i]) === field) out.push(arr[i]);
    return out;
  }
  // v8.7.4.19 P0-2 — 지역 판정도 전국 시·군 사전을 쓴다(build_live_data.py _CITY_PROV 와 같은 내용).
  //   · 도시명은 낱말 경계에서 시작하고 '동/로/길/역/읍/면/대로/학교'의 일부가 아닐 때만 인정(구미동→경북 구미 오판 금지)
  //   · '경북대학교·충남대학교'처럼 기관명 앞 시·도 글자는 지역이 아니다.
  var PV_CITY_PROV = {
    // 경북
    '포항':'경북', '경주':'경북', '김천':'경북', '안동':'경북', '구미':'경북', '영주':'경북', '영천':'경북', '상주':'경북', '문경':'경북', '경산':'경북', '의성':'경북', '청송':'경북', '영양':'경북', '영덕':'경북', '청도':'경북', '고령':'경북', '성주':'경북', '칠곡':'경북', '예천':'경북', '봉화':'경북', '울진':'경북',
    // 대구
    '군위':'대구', '달성':'대구', '달서':'대구', '수성':'대구',
    // 경기
    '수원':'경기', '성남':'경기', '용인':'경기', '고양':'경기', '부천':'경기', '안산':'경기', '안양':'경기', '화성':'경기', '평택':'경기', '남양주':'경기', '의정부':'경기', '시흥':'경기', '파주':'경기', '김포':'경기', '광명':'경기', '하남':'경기', '오산':'경기', '이천':'경기', '여주':'경기', '양주':'경기', '포천':'경기', '동두천':'경기', '과천':'경기', '군포':'경기', '의왕':'경기', '양평':'경기', '가평':'경기', '연천':'경기', '구리':'경기',
    // 강원
    '춘천':'강원', '원주':'강원', '강릉':'강원', '동해':'강원', '태백':'강원', '속초':'강원', '삼척':'강원', '화천':'강원', '철원':'강원', '양구':'강원', '인제':'강원', '홍천':'강원', '횡성':'강원', '평창':'강원', '정선':'강원', '영월':'강원',
    // 충북
    '청주':'충북', '충주':'충북', '제천':'충북', '보은':'충북', '옥천':'충북', '영동':'충북', '증평':'충북', '진천':'충북', '괴산':'충북', '음성':'충북', '단양':'충북',
    // 충남
    '천안':'충남', '공주':'충남', '보령':'충남', '아산':'충남', '서산':'충남', '논산':'충남', '계룡':'충남', '당진':'충남', '금산':'충남', '부여':'충남', '서천':'충남', '청양':'충남', '홍성':'충남', '예산':'충남', '태안':'충남',
    // 전북
    '전주':'전북', '군산':'전북', '익산':'전북', '정읍':'전북', '남원':'전북', '김제':'전북', '완주':'전북', '진안':'전북', '무주':'전북', '장수':'전북', '임실':'전북', '순창':'전북', '고창':'전북', '부안':'전북',
    // 전남
    '목포':'전남', '여수':'전남', '순천':'전남', '나주':'전남', '광양':'전남', '담양':'전남', '곡성':'전남', '구례':'전남', '고흥':'전남', '보성':'전남', '화순':'전남', '장흥':'전남', '강진':'전남', '해남':'전남', '영암':'전남', '무안':'전남', '함평':'전남', '영광':'전남', '장성':'전남', '완도':'전남', '진도':'전남', '신안':'전남',
    // 경남
    '창원':'경남', '진주':'경남', '통영':'경남', '사천':'경남', '김해':'경남', '밀양':'경남', '거제':'경남', '양산':'경남', '의령':'경남', '함안':'경남', '창녕':'경남', '하동':'경남', '남해':'경남', '함양':'경남', '거창':'경남', '합천':'경남', '산청':'경남',
    // 제주
    '서귀포':'제주'
  };
  var PV_PROV_SHORT = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
  var PV_PROV_LONG = { '서울특별시': '서울', '부산광역시': '부산', '대구광역시': '대구', '인천광역시': '인천', '광주광역시': '광주', '대전광역시': '대전', '울산광역시': '울산', '세종특별자치시': '세종', '경기도': '경기', '강원특별자치도': '강원', '강원도': '강원', '충청북도': '충북', '충청남도': '충남', '전북특별자치도': '전북', '전라북도': '전북', '전라남도': '전남', '경상북도': '경북', '경상남도': '경남', '제주특별자치도': '제주', '제주도': '제주' };
  var PV_UNIV_RX = /(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)\s*(?:대학교|대학)/g;

  function parsedRecordUnclean(rec) {
    if (!rec) return true;
    if (rec.synthetic) return true;
    var notes = rec.notes || [];
    for (var i = 0; i < notes.length; i++) if (PV_UNCLEAN_RX.test(String(notes[i] || ''))) return true;
    return false;
  }
  function parsedFieldTier(rec, fn) {
    // 0 명시됨 / 1 제한 미기재(서류 내 제한문구 없음) / 2 원문 직접 확인
    var f = (rec && rec.fields && rec.fields[fn]) || {};
    var st = f.status;
    if (st === PARSED_STATUS.OK) return TIER_STATED;
    if (st === PARSED_STATUS.API) return TIER_DIRECT;
    if (f.need && f.need.length) return TIER_DIRECT;
    if (PV_RESTRICT.indexOf(fn) !== -1 && !parsedRecordUnclean(rec)) return TIER_NORESTRICT;
    return TIER_DIRECT;
  }
  function parsedFieldNote(rec, fn) {
    // '원문 직접 확인'인 항목에 붙는 짧은 이유(추출 실패 원인) — 확인된 데이터의 메모에서만 만든다.
    var f = (rec && rec.fields && rec.fields[fn]) || {};
    if (f.status === PARSED_STATUS.API) return 'API 목록 정보로 보완';
    if (f.need && f.need.length) {
      for (var i = 0; i < f.need.length; i++) {
        var n = f.need[i].note || '';
        if (/인용|접지|연속 일치/.test(n)) return '표 셀 인용 불일치 — 원문 확인';
        if (n) return n.length > 22 ? n.slice(0, 21) + '…' : n;
      }
      return '근거 문장 확인 실패 — 원문 확인';
    }
    if (rec && rec.synthetic) return '첨부 공고문 없음 — API 요약문만';
    var notes = (rec && rec.notes) || [];
    for (var j = 0; j < notes.length; j++) {
      var t = String(notes[j] || '');
      if (/이미지/.test(t)) return '일부 페이지 이미지 — 원문 확인';
      if (/OCR|스캔/.test(t)) return '스캔 PDF OCR 복구 — 원문 확인';
      if (/표 레이아웃/.test(t)) return '표 레이아웃 — 원문 확인';
      if (/잘못 잡혔|오매핑/.test(t) && fn === '근무시간') return '표기 오매핑 정정';
    }
    return '';
  }
  function parsedConfirmedCount(rec) {
    var c = 0, fields = (rec && rec.fields) || {};
    for (var i = 0; i < PARSED_FIELD_ORDER.length; i++) { var f = fields[PARSED_FIELD_ORDER[i]]; if (f && f.status === PARSED_STATUS.OK) c++; }
    return c;
  }
  function parsedQualityPass(rec) { return parsedConfirmedCount(rec) >= QUALITY_CUT_MIN; }

  function pvSplit(txt) {
    var s = String(txt == null ? '' : txt);
    return s ? s.split(PV_SEP) : [];
  }
  function pvProvsIn(text) {
    var s = String(text || ''), out = [];
    if (!s) return out;
    s = s.replace(PV_UNIV_RX, ' ');   // '경북대학교'의 '경북'은 기관명 — 지역 아님
    for (var lng in PV_PROV_LONG) {
      if (Object.prototype.hasOwnProperty.call(PV_PROV_LONG, lng) && s.indexOf(lng) !== -1) {
        var sh = PV_PROV_LONG[lng];
        if (out.indexOf(sh) === -1) out.push(sh);
        s = s.split(lng).join(' ');
      }
    }
    // '서울시 강서구'처럼 특별시·광역시를 줄여 쓴 표기
    for (var mi = 0; mi < 7; mi++) {
      var metro = ['서울', '부산', '대구', '인천', '대전', '울산', '세종'][mi];
      s = s.split(metro + '시').join(metro + ' ');
    }
    for (var i = 0; i < PV_PROV_SHORT.length; i++) if (pvProvTokenAt(s, PV_PROV_SHORT[i]) >= 0 && out.indexOf(PV_PROV_SHORT[i]) === -1) out.push(PV_PROV_SHORT[i]);
    for (var city in PV_CITY_PROV) {
      if (!Object.prototype.hasOwnProperty.call(PV_CITY_PROV, city)) continue;
      if (pvCityTokenAt(s, city) < 0) continue;
      var p = PV_CITY_PROV[city];
      if (out.indexOf(p) === -1) out.push(p);
    }
    return out;
  }
  function pvProvTokenAt(seg, prov) {
    // 시·도 짧은 이름도 '대구대로·경북대학로' 같은 도로명·학교명의 일부는 지역이 아니다.
    var from = 0, i;
    while ((i = seg.indexOf(prov, from)) !== -1) {
      from = i + 1;
      if (i > 0 && /[가-힣]/.test(seg.charAt(i - 1))) continue;
      var rest = seg.slice(i + prov.length);
      if (rest.indexOf('대로') === 0 || rest.indexOf('대학교') === 0 || rest.indexOf('대학로') === 0 || rest.indexOf('대교') === 0) continue;
      return i;
    }
    return -1;
  }
  function pvCityTokenAt(seg, city) {
    // 도시명이 낱말 경계에서 시작하고 '동/로/길/역/읍/면/대로/학교'의 일부가 아닐 때만 위치를 돌려준다(없으면 -1).
    var from = 0, i;
    while ((i = seg.indexOf(city, from)) !== -1) {
      from = i + 1;
      if (i > 0 && /[가-힣]/.test(seg.charAt(i - 1))) continue;
      var rest = seg.slice(i + city.length);
      if (rest.indexOf('대로') === 0 || rest.indexOf('학교') === 0) continue;
      if (rest && '동로길역읍면'.indexOf(rest.charAt(0)) !== -1) continue;
      return i;
    }
    return -1;
  }
  function pvProvsFromShort(regShort) {
    // 카드 지역 표기('경기 파주' · '대구 남구·대구 중구' · '전국' · '재택') → 시·도 목록
    var s = String(regShort || '').trim(), out = [];
    if (!s) return out;
    if (/재택|원격/.test(s)) return ['재택'];
    if (/전국/.test(s)) return ['전국'];
    var parts = s.split('·');
    for (var i = 0; i < parts.length; i++) {
      var toks = parts[i].replace(/\s+/g, ' ').trim().split(' ');
      for (var k = 0; k < toks.length; k++) {
        if (PV_PROV_SHORT.indexOf(toks[k]) !== -1) {
          if (out.indexOf(toks[k]) === -1) out.push(toks[k]);
          break;
        }
        if (toks[k] === '전남광주') {
          if (out.indexOf('전남') === -1) out.push('전남');
          if (out.indexOf('광주') === -1) out.push('광주');
          break;
        }
      }
    }
    return out;
  }
  function pvRegionProvs(text, regShort, jobReg) {
    // v8.7.4.19 P0-2 — 원문 주소에 시·도가 없으면 정규화 표기(regShort) → API 지역(job.reg) 순으로 폴백한다.
    var provs = pvProvsIn(text);
    if (provs.length) return provs;
    provs = pvProvsFromShort(regShort);
    if (provs.length) return provs;
    var rg = String(jobReg || '').trim();
    if (!rg) return [];
    if (rg === '전국' || rg === '해외') return [rg];
    if (rg === '전남광주') return ['전남', '광주'];
    return PV_PROV_SHORT.indexOf(rg) !== -1 ? [rg] : [];
  }

  function pvEduRank(edu) {
    // 내 조건 학력(초졸1 … 박사7) 순위 — 43공고 판정의 eduRank 와 달리 '전문대졸'을 '대졸'보다 아래로 정확히 센다.
    var e = String(edu || '').trim();
    if (!e) return 0;
    if (EDU_ORDER.indexOf(e) !== -1) return EDU_ORDER.indexOf(e);
    if (/박사/.test(e)) return 7;
    if (/석사/.test(e)) return 6;
    if (/전문대|초대졸/.test(e)) return 4;
    if (/학사|대졸|대학교/.test(e)) return 5;
    if (/고졸|고등학교/.test(e)) return 3;
    if (/중졸/.test(e)) return 2;
    if (/초졸/.test(e)) return 1;
    if (/무관|불문|제한/.test(e)) return 0;
    return 0;
  }

  // ---- 학력 한 대안 판정 ----
  function pvEduAlt(alt, profile) {
    var s = String(alt || '').trim();
    if (!s) return { r: 'need' };
    if (/학력\s*[·ㆍ,]?\s*경력\s*무관|학력\s*무관|학력\s*제한\s*(?:이\s*)?없|학력\s*불문|학력제한\s*없음|학벌\s*[·ㆍ]?\s*성별\s*제한\s*없음|전공\s*무관/.test(s)) return { r: 'ok', any: true, label: '학력 무관' };
    var hasMajor = /관련\s*학과|관련\s*전공|해당\s*학과|학과를?\s*졸업|전공자|관련\s*계통|관련\s*학부|관련\s*분야\s*(?:의\s*)?(?:학사|석사|박사|학위|학과|전공)|관련분야\s*(?:학사|석사|박사|학위)/.test(s);
    var up = s.match(/(석사|학사|박사|전문대|대졸|고졸)\s*학?위?\s*(?:소지자?)?\s*이하/);
    var upRank = up ? ({ '박사': 7, '석사': 6, '학사': 5, '대졸': 5, '전문대': 4, '고졸': 3 })[up[1]] : null;
    var t = s.replace(/전문대학|전문대|초대졸/g, ' §전문대§ ');
    var rank = 0;
    var rx = [['박사', 7, /박사/], ['석사', 6, /석사/], ['학사', 5, /학사|대졸|대학교|4년제|대학\s*(?:이상|졸업|과정)/], ['전문대', 4, /§전문대§|2·3년제|2,3년제/], ['고졸', 3, /고등학교|고졸/], ['중졸', 2, /중학교|중졸/], ['초졸', 1, /초등학교|초졸/]];
    for (var i = 0; i < rx.length; i++) if (rx[i][2].test(t)) { rank = rx[i][1]; break; }
    if (rank) {
      if (upRank != null) return { r: 'threshold', rank: rank, upper: upRank, needRank: rank, label: up[0] + ' → ' + rx.filter(function (x) { return x[1] === rank; })[0][0] + '학위 이하' };
      return { r: 'threshold', rank: rank, needRank: rank, major: hasMajor, label: rx.filter(function (x) { return x[1] === rank; })[0][0] + '학위' };
    }
    if (hasMajor) return { r: 'need', major: true };
    return { r: 'need' };
  }
  function pvTextTrunc(t) { return /…$/.test(String(t || '')); }   // 다이제스트 요건 텍스트가 길이 제한으로 잘린 경우 → 미달 단정 금지
  // v8.7.4.21 — 시우님 확정 원칙(#37703): 조건을 1개라도 입력했으면(맞춤 조건) 비워 둔 학력·경력·자격증은 '없음'으로 계산한다.
  //   · 조건이 하나도 없는 빈 프로필이면 종전처럼 판정하지 않는다(전체 공고 보기).
  //   · 나이·지역·성별·장애/보훈은 이 엄격 기준을 적용하지 않는다(과잉 탈락 금지).
  var PV_MISSING_LABEL = {
    edu: '학력 미입력 — 무관 공고만 표시',
    exp: '경력 미입력 — 신입·무관 공고만 표시',
    lic: '필수 자격증 미보유'
  };
  function pvStrictMissing(profile) { return !!(profile && !isBlankProfile(profile)); }
  function pvEduItem(text, profile) {
    var alts = String(text || '').split(/\s*또는\s*|\s*\/\s*/);
    var anyOk = null, need = null, fail = null;
    var myRank = pvEduRank(String(profile.education || ''));
    var eduBlank = myRank === 0;
    var strictEdu = eduBlank && pvStrictMissing(profile);   // v8.7.4.21 — 일부만 입력했으면 학력 미입력 = 없음(학력 제한 공고는 조건 미달)
    var myMajor = String(profile.major || '');
    for (var i = 0; i < alts.length; i++) {
      var a = pvEduAlt(alts[i], profile);
      if (a.r === 'ok') { if (!anyOk) anyOk = a; continue; }
      if (a.r === 'need') { if (!need) need = { why: a.major ? '전공 요건 — 원문 확인' : '학력 요건 — 원문 확인' }; continue; }
      // threshold — 학력 제한이 명시된 대안
      if (eduBlank) {
        if (strictEdu) { if (!fail) fail = { label: PV_MISSING_LABEL.edu, missing: true }; continue; }
        if (a.major && !myMajor) { if (!need) need = { why: '전공 요건 — 원문 확인', major: true }; continue; }
        if (!need) need = { why: '학력 미입력' };
        continue;
      }
      if (a.major && !myMajor) { if (!need) need = { why: '전공 요건 — 원문 확인', major: true }; continue; }
      if (a.upper != null) {
        if (myRank <= a.upper) { if (!anyOk) anyOk = { label: a.label }; }
        else if (!fail) fail = { label: a.label, needRank: a.needRank };
        continue;
      }
      if (myRank >= a.rank) { if (!anyOk) anyOk = { label: a.label }; }
      else if (!fail) fail = { label: a.label, needRank: a.rank };
    }
    if (anyOk) return { r: 'ok', label: anyOk.any ? '무관' : (anyOk.label || '충족') };
    if (need && !fail) return { r: 'need', why: need.why };
    if (eduBlank && !fail) return { r: 'need', why: '학력 미입력' };
    if (fail && pvTextTrunc(text)) return { r: 'need', why: '학력 요건 일부만 확인 — 원문 확인' };
    if (fail) return { r: 'fail', label: fail.label, needRank: fail.needRank, myRank: myRank, missing: !!fail.missing };
    return { r: 'need', why: '학력 요건 — 원문 확인' };
  }

  // ---- 경력 한 항목 ----
  function pvExpItem(text) {
    var s = String(text || '');
    if (/경력\s*무관|경력무관|경력\s*제한\s*(?:이\s*)?없|경력\s*불문/.test(s)) return { r: 'ok', any: true, label: '무관' };
    if (/최대\s*\d+\s*년\s*까지\s*경력\s*인정|경력\s*불인정/.test(s)) return { r: 'need', why: '경력 인정 기준 — 원문 확인' };
    // v8.7.4.6 — '실무경력·직무경력·근무경력·업무경력·전무경력' 안의 '무경력' 부분 문자열 오매칭 방지:
    //              앞 글자가 한글이 아닐 때(문자열 시작·공백·기호)만 '무경력'으로 본다.
    //              또 '6개월 이상' 같은 개월 단위 요건이 있으면 신입 가능으로 단정하지 않는다.
    if (/(?:^|[^가-힣])무경력|신입\s*(?:채용|가능|지원)/.test(s) && !/\d+(?:\.\d+)?\s*(?:년|개월)\s*이상/.test(s)) return { r: 'ok', any: true, label: '신입 가능' };
    if (/\d+\s*년\s*(?:미만|이하)/.test(s) && !/\d+\s*년\s*이상/.test(s)) return { r: 'need', why: '경력 상한 요건 — 원문 확인' };
    var ys = [], m;
    var rx = /(\d+(?:\.\d+)?)\s*년\s*이상/g;
    while ((m = rx.exec(s))) ys.push(parseFloat(m[1]));
    var rxm = /(\d+)\s*개월\s*이상/g;
    while ((m = rxm.exec(s))) ys.push(parseInt(m[1], 10) / 12);
    if (!ys.length) return { r: 'need', why: '경력 요건 — 원문 확인' };
    // v8.7.4.10 — 복수 경력 수치(AND 합성)에서 Math.min 을 쓰면 낮은 쪽만 보고 오판한다.
    //   예) "실무경력 3년 이상 및 관리경력 1년 이상" → ys=[3,1] → Math.min=1년(1~2년도 통과 오판)
    //   · 명시적 OR 나열(또는·이거나·혹은·중 하나·중 1·택 1)이고 AND 표현이 없을 때만 택1 최솟값 인정
    //   · AND 표현(및·그리고·모두·동시에·각각·겸비)이거나 OR 표시 없는 복수 수치(예: "석사 1년 이상, 학사 3년 이상")는
    //     어느 쪽이 필수인지 단정하지 않고 확인 필요로 둔다(보수적 — 거짓 PASS 금지).
    if (ys.length >= 2) {
      // '9급 및 9급상당' 같은 등급 병칭은 AND 합성이 아니다
      var expAnd = /및|그리고|모두|동시에|각각|겸비/.test(s.replace(/\d+급\s*및\s*\d+급\s*상당/g, ' '));
      // 택1 나열인지: '또는' 류가 수치 문턱과 이어져 있을 때만 OR 선택으로 본다.
      //   ('공무원 또는 민간 경력 10년 이상 … 4년 이상' 처럼 명사 병렬의 '또는'은 택1로 보지 않는다)
      var expOrAlt = /(?:또는|이거나|혹은|중\s*하나|중\s*1|택\s*1|택\s*하나)[^\u23ce]{0,8}?\d|이상[^\u23ce]{0,12}?(?:또는|이거나|혹은)|\d\s*(?:년|개월)[^\u23ce]{0,8}(?:또는|이거나|혹은)/.test(s);
      if (expOrAlt && !expAnd) return { r: 'threshold', minY: Math.min.apply(null, ys) };
      return { r: 'need', why: '복수 경력 요건 — 원문 확인' };
    }
    return { r: 'threshold', minY: ys[0] };
  }
  function pvExpItemResolved(text, profile) {
    var it = pvExpItem(text);
    if (it.r !== 'threshold') return it;
    var have = profile.experience_years;
    if (have == null || have === '') {
      // v8.7.4.21 — 일부만 입력한 프로필: 경력 미입력 = 없음 → 명시된 경력 요구(1년·3년·7~10년+ 등)는 조건 미달
      if (pvStrictMissing(profile)) return { r: 'fail', missing: true, label: PV_MISSING_LABEL.exp };
      return { r: 'need', why: '경력 미입력' };
    }
    var haveN = Number(have) || 0;
    var mine = (Math.round(it.minY * 10) / 10) + '년 이상';
    if (haveN >= it.minY) return { r: 'ok', label: it.minY < 1 ? Math.round(it.minY * 12) + '개월 이상 충족' : mine + ' 충족', years: it.minY };
    if (pvTextTrunc(text)) return { r: 'need', why: '경력 요건 일부만 확인 — 원문 확인' };
    return { r: 'fail', needY: it.minY, label: it.minY < 1 ? Math.round(it.minY * 12) + '개월 이상' : mine, have: haveN };
  }

  // v8.7.4.20 — 고위직(경영·임원) 고경력 요건 한눈 요약(#37428).
  //   '석사학위 이하 10년 이상 … / 박사학위 소지자 7년 이상 …' 처럼 여러 대안이 나열된 경력 문구에서
  //   급수(3급·4급·5급)·상임임원·임원급·부교수·책임자 같은 '특수 자격 대안'을 뺀 일반 경력 대안만 골라,
  //   대안별 최대 연수를 뽑는다(예: 본부장 → 10년·7년 → 7~10년+). 그 중 가장 낮은 값이 5년 이상일 때만 {min,max}.
  //   → 경력 미입력이어도 '고경력 7~10년+'가 바로 보이고, 입력한 경력이 이 하한보다 낮으면(0~6년) 조건 미달로 떨어진다.
  function pvSeniorInfo(text) {
    var s = String(text || '');
    if (!s.trim()) return null;
    var items = pvSplit(s), itemMax = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !it.trim()) continue;
      if (/…\s*$|\.{3}\s*$/.test(it.trim())) continue;   // 잘린 문구는 개수·연수를 단정하지 않는다
      if (/\d+\s*급|상임임원|임원급|부교수|교수|책임자|연구원급|교장|변호사|회계사|세무사|노무사|변리사|기술사/.test(it)) continue;
      var ys = [], m, rx = /(\d+(?:\.\d+)?)\s*년\s*이상/g;
      while ((m = rx.exec(it))) ys.push(parseFloat(m[1]));
      if (!ys.length) continue;
      itemMax.push(Math.max.apply(null, ys));
    }
    if (!itemMax.length) return null;
    var lo = Math.min.apply(null, itemMax), hi = Math.max.apply(null, itemMax);
    if (lo < 5) return null;
    return { min: lo, max: hi };
  }
  function pvSeniorLabel(info) {
    if (!info) return '';
    return '고경력 ' + info.min + (info.max > info.min ? '~' + info.max : '') + '년+';
  }

  // ---- 자격증 보유 매칭 ----
  function pvLicenseHeld(text, licenses) {
    var nt = licNorm(text);
    if (!nt) return '';
    var list = licenses || [];
    for (var i = 0; i < list.length; i++) {
      var h = String(list[i] || ''), nh = licNorm(h);
      if (!nh) continue;
      if (nt.indexOf(nh) !== -1) return h;
      // 운전면허: '자동차운전면허 1종보통' ↔ '운전면허 1종 보통'
      var dm = nh.match(/운전면허?(\d종(?:보통|대형|소형|특수))|(\d종(?:보통|대형|소형|특수))운전면허/);
      if (dm && /운전\s*면허|면허/.test(nt) && nt.indexOf(dm[1] || dm[2]) !== -1) return h;
      // 급수: 사회복지사 2급 보유 → '사회복지사 1급 이상'도 충족
      var gm = nh.match(/^(.+?)(\d)급$/);
      if (gm) {
        var gi = nt.indexOf(licNorm(gm[1]));
        if (gi !== -1) {
          var after = nt.slice(gi);
          var rm = after.match(/(\d)급/);
          if (rm && Number(gm[2]) <= Number(rm[1])) return h;
        }
      }
      // 기술사·기능장·기사·산업기사·기능사 계열: 보유 등급이 요구 등급 이상이면 충족
      var lv = { '기능사': 1, '산업기사': 2, '기사': 3, '기능장': 4, '기술사': 5 };
      var hm = nh.match(/^(.+?)(기능사|산업기사|기사|기능장|기술사)$/);
      if (hm) {
        var re2 = new RegExp(hm[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(기능사|산업기사|기사|기능장|기술사)');
        var rq = nt.match(re2);
        if (rq && lv[hm[2]] >= lv[rq[1]]) return h;
      }
    }
    return '';
  }
  function pvLicLabel(text) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    var cut = s.split(' 중 ')[0].split(' 또는 ')[0].trim();
    s = cut || s;
    return s.length > 24 ? s.slice(0, 23).trim() + '…' : s;
  }
  // v8.7.4.10 — 'A 및 B' · 'A와 B 모두' 처럼 명시적 AND 로 묶인 필수 자격 나열을 항목별로 쪼갠다(AND 표시가 없으면 null = 기존 택1 취급).
  function pvLicAndParts(t) {
    var s = String(t || '');
    if (!/및|그리고|모두|동시에|각각|겸비|[+＋]/.test(s)) return null;
    var parts = s.split(/\s*(?:및|그리고|동시에|각각|겸비|[+＋])\s*/).filter(function (x) { return !!x.trim(); });
    if (parts.length < 2 && /(?:모두|둘\s*다)/.test(s)) {
      // "간호사 면허와 정신건강간호사 자격 모두" · "A, B 모두 보유" — 꼬리 '모두/둘 다' 앞의 나열을 쪼갠다
      parts = s.replace(/\s*(?:모두|둘\s*다)(?:\s*(?:소지|취득|보유|자격|면허)(?:자|증)?)?\s*$/, ' ')
        .replace(/\s*(?:모두|둘\s*다)\s*/g, ' ')
        .split(/\s*,\s*|\s*(?:와|과)\s+/).filter(function (x) { return !!x.trim(); });
    }
    if (parts.length < 2) return null;
    return parts.map(function (x) { return String(x).replace(/\s*(?:모두|둘\s*다)\s*/g, ' ').replace(/^[\s,]+|[\s,]+$/g, ''); }).filter(Boolean);
  }
  // v8.7.4.10 — AND 합성 항목의 개별 조각 대조: 보유 명칭마다 pvLicenseHeld 로 먼저 보고,
  //   보유 명칭이 더 긴 한글 단어의 꼬리로만 들어간 경우(예: '간호사' ⊂ '정신건강간호사')는 그 명칭으로는 불충족으로 본다.
  function pvLicPartHeld(part, licenses) {
    var list = licenses || [];
    var txt = String(part || '').replace(/\s+/g, ' ');
    for (var li = 0; li < list.length; li++) {
      var h = String(list[li] || '');
      if (!h.trim()) continue;
      if (!pvLicenseHeld(part, [h])) continue;
      var chars = Array.from(h.replace(/\s+/g, ''));
      var pat = '';
      for (var i = 0; i < chars.length; i++) pat += (i ? '\\s*' : '') + chars[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      var re = new RegExp(pat, 'g'), m, found = false, okAny = false;
      while ((m = re.exec(txt))) {
        found = true;
        var prev = m.index > 0 ? txt.charAt(m.index - 1) : '';
        if (!/[가-힣]/.test(prev)) { okAny = true; break; }
      }
      if (!found || okAny) return h;   // 급수·기술사 계열 등 특수 규칙 일치거나 독립 단어 일치 → 인정
    }
    return '';
  }
  // 한 항목 판정 반환: { r:'ok'|'any'|'fail'|'need'|'miss', matched? }
  function pvLicItemCheck(t, licenses) {
    var s = String(t || '');
    if (/자격\s*제한\s*(?:이\s*)?없|자격증?\s*무관|면허\s*제한\s*없/.test(s)) return { r: 'any' };
    if (pvTextTrunc(s)) return { r: 'need' };
    var parts = pvLicAndParts(s);
    if (parts) {
      // AND 합성 — 한쪽만 일치해도 ok 로 통과시키면 오판(예: '정보처리기사 및 SQLD 보유' 에 정보처리기사만 보유)
      var hits = 0, firstHit = '', miss = [], k;
      for (k = 0; k < parts.length; k++) {
        var hp = pvLicPartHeld(parts[k], licenses);
        if (hp) { hits++; if (!firstHit) firstHit = hp; } else miss.push(parts[k]);
      }
      if (/또는|이거나|혹은|중\s*1|중\s*하나|택\s*1|택\s*하나|\s\/\s/.test(s)) {
        // '및' 과 '또는' 이 섞인 항목 — 어느 쪽이 필수인지 단정하지 않는다
        return hits === parts.length ? { r: 'ok', matched: firstHit } : { r: 'need' };
      }
      if (hits === parts.length) return { r: 'ok', matched: firstHit };
      if (hits > 0) {
        // 일부만 보유 — 빠진 쪽이 자격 명칭으로 읽히면 명확한 미보유, 문구가 섞였으면(예: '운전가능자') 확인 필요
        var licLike = /면허|자격|자격증|기사|기능사|산업기사|기술사|기능장|소지|보유|취득|[A-Z]{2,}/;
        var allLic = true;
        for (k = 0; k < miss.length; k++) if (!licLike.test(miss[k])) { allLic = false; break; }
        return { r: allLic ? 'fail' : 'need' };
      }
      return { r: 'miss' };
    }
    var hit = pvLicenseHeld(s, licenses);
    if (hit) return { r: 'ok', matched: hit };
    return { r: 'miss' };
  }
  // v8.7.4.19 P0-3 — 필수 자격증 항목 정리: 같은 문구 반복은 한 번만(요건 개수 부풀림 방지)
  function pvLicUniqItems(items) {
    var out = [], seen = {};
    for (var i = 0; i < (items || []).length; i++) {
      var t = String(items[i] == null ? '' : items[i]);
      var k = t.replace(/\s+/g, ' ').trim();
      if (!k || seen[k]) continue;
      seen[k] = 1;
      out.push(t);
    }
    return out;
  }
  function pvLicItemsResult(items, profile, units) {
    // v8.7.4.19 P0-3 — ① 같은 문구 중복 제거 후 개수를 센다 ② 고유 항목이 1개면 units가 커도 perUnit 금지
    //   ③ 모든 고유 항목이 명확히 미달이고 OR·택1 단서가 없으면 fail(예: 방사선사 1항목·3직무 → 조건 미달)
    // v8.7.4.21 — 일부만 입력한 프로필에서 자격증이 비어 있으면 '필수 자격증 미보유'로 조건 미달(확인 필요 아님)
    items = pvLicUniqItems(items);
    var missingLic = pvStrictMissing(profile) && !((profile && profile.licenses) || []).length;
    var oks = [], miss = [], needWhy = '', trunc = false;
    for (var i = 0; i < items.length; i++) {
      var t = items[i];
      var c = pvLicItemCheck(t, profile.licenses || []);
      if (c.r === 'any') return { r: 'ok', any: true, label: '자격 제한 없음' };
      if (missingLic) { miss.push(t); continue; }
      if (c.r === 'ok') oks.push(c.matched || '');
      else if (c.r === 'need') { if (!needWhy) needWhy = '복수 필수 자격 요건 — 원문 확인'; }
      else miss.push(t);
      if (pvTextTrunc(t)) trunc = true;
    }
    if (missingLic && miss.length) return { r: 'fail', missing: true, label: PV_MISSING_LABEL.lic };
    var multi = items.length >= 2;               // 직무별(단위별) 택1 구조를 따질 수 있는 건 항목이 2개 이상일 때뿐
    if (oks.length && !miss.length && !needWhy) return { r: 'ok', matched: oks[0], label: oks[0] ? (oks[0] + ' 보유') : '자격 충족' };
    if (oks.length) {
      if (multi && units && units >= items.length) return { r: 'ok', matched: oks[0], label: oks[0] ? (oks[0] + ' 보유') : '자격 충족' };
      if (multi && units && units > items.length) return { r: 'need', perUnit: true, why: '직무 ' + units + '개별 자격 요건 상이 — 직무 선택 후 대조' };
      return { r: 'need', why: '복수 자격 요건 중 일부만 일치 — 원문 확인' };
    }
    if (trunc) return { r: 'need', why: '자격 요건 일부만 확인 — 원문 확인' };
    if (needWhy) return { r: 'need', why: needWhy };
    if (multi && units && units > items.length) return { r: 'need', perUnit: true, why: '직무 ' + units + '개별 자격 요건 상이 — 직무 선택 후 대조' };
    // fallback: 직무별이 아니면 첫 항목 라벨로 미보유 사유
    return { r: 'fail', label: pvLicLabel(items[0]) };
  }

  // ---- 지역 ----
  function pvRegionCheck(text, profile, regShort, jobReg) {
    if (profile.region_flexible) return { r: 'ok', label: '지역 무관' };
    var s = String(text || '');
    if (/재택|원격/.test(s)) return { r: 'ok', label: '재택 근무' };
    if (/전\s*지역|전국|16개\s*시/.test(s) && !/최초\s*근무지/.test(s)) return { r: 'ok', label: '전국' };
    var provs = pvRegionProvs(s, regShort, jobReg);
    if (!provs.length) return { r: 'need', why: '근무지 확인 필요' };
    if (provs.indexOf('전국') !== -1) return { r: 'ok', label: '전국' };
    if (provs.indexOf('재택') !== -1) return { r: 'ok', label: '재택 근무' };
    var mine = profileRegions(profile);
    if (!mine.length) return { r: 'need', why: '지역 미입력' };
    for (var hi = 0; hi < mine.length; hi++) if (provs.indexOf(mine[hi]) !== -1) return { r: 'ok', label: provs.join('·') };
    if (pvTextTrunc(s)) return { r: 'need', why: '근무지 확인 필요' };
    return { r: 'fail', label: '지역 불일치 — ' + provs.join('·') + ' 근무' };
  }

  function pvMineText(key, profile) {
    if (key === '학력') return profile.education || '미입력';
    if (key === '경력') return (profile.experience_years == null || profile.experience_years === '') ? '미입력' : (profile.experience_years + '년');
    if (key === '필수 자격증') return (profile.licenses || []).join(', ') || '보유 없음';
    if (key === '지역') return profileRegionLabel(profile);
    if (key === '성별') return profile.gender || '미입력';
    if (key === '연령') {
      // v8.7.4.24 — 남성 프로필에 병역 복무기간을 입력했으면 내 조건 값에 함께 표시한다
      var ageTx = profile.age == null ? '미입력' : (profile.age + '세');
      var msTx = pvMilitaryServiceOf(profile);
      return msTx ? (ageTx + ' · 병역 ' + pvMilitaryLabel(msTx)) : ageTx;
    }
    return '';
  }

  // v8.7.4.7 — 제목 기반 특별전형(장애인 · 보훈 · 취업지원대상자) 판정 필터 (순수 헬퍼 · Core 노출)
  //   · 기관명·사업명·직무명에 든 '장애인/보훈'은 오탐이므로 먼저 지운다:
  //     한국장애인고용공단 · 한국장애인개발원 · 장애인종합복지관 · 장애인체육회 · 장애인활동지원 · 발달장애인지원센터 ·
  //     장애인복지과장(직위명) · 대구보훈병원 · 보훈요양원 · 국가보훈부 · 보훈심사위원회 · 한국보훈복지의료공단
  //   · '장애인 우선/우대' · '구분모집 포함'은 거부하지 않고 확인 필요(일반 지원 가능 여부 원문 확인)
  //   · 명시적 제한 트랙(괄호 표기 · 장애인 제한경쟁/전형/특별채용/구분모집/근로자/연주단 · 보훈 제한 ·
  //     취업지원대상자 제한경쟁 · 국가유공자 전형)만 미달 — 내 조건이 대상자면 충족
  //   · 반환: null(해당 없음) 또는 { key:'대상 제한', r:'fail'|'need'|'ok', label|why }
  function pvTitleTrackCheck(title, profile) {
    var raw = String(title == null ? '' : title);
    if (!raw) return null;
    var dis = !!(profile && profile.disability === '있음');
    var vet = !!(profile && profile.veteran === '취업지원대상자');

    // ---- 장애인 ----
    var d = raw
      .replace(/한국\s*장애인\s*(?:고용\s*공단|개발원|문화\s*예술원|체육회|복지진흥원)/g, ' ')
      .replace(/장애인\s*고용\s*공단/g, ' ')
      .replace(/장애인\s*(?:종합\s*)?복지관/g, ' ')
      .replace(/장애인\s*복지\s*(?:과|국|팀|센터|정책|서비스)?/g, ' ')
      .replace(/장애인\s*체육회/g, ' ')
      .replace(/장애인\s*활동\s*지원/g, ' ')
      .replace(/장애인\s*자립\s*(?:센터|생활|지원)?/g, ' ')
      .replace(/장애인\s*표준\s*사업장/g, ' ')
      .replace(/장애인\s*(?:주간|거주)\s*(?:시설|보호)?/g, ' ')
      .replace(/장애인\s*보호\s*작업장/g, ' ')
      .replace(/발달\s*장애인\s*(?:지원)?\s*(?:센터)?/g, ' ')
      .replace(/장애\s*아동/g, ' ')
      .replace(/비\s*장애인/g, ' ')
      .replace(/중증\s*장애인\s*지원/g, ' ');
    if (/장애인?\s*(?:우선|우대)/.test(d)) {
      return dis ? { key: '대상 제한', r: 'ok', label: '장애인 전형 대상 충족' }
        : { key: '대상 제한', r: 'need', why: '장애인 우선 구분 — 일반 지원 가능 여부 원문 확인' };
    }
    var disMatch = false, disSoft = false;
    var pm = d.match(/[\(\[]\s*(?:중증\s*)?장애인[^\)\]]*[\)\]]/);
    if (pm) { if (/우선|우대|가능|포함/.test(pm[0])) disSoft = true; else disMatch = true; }
    var d2 = pm ? d.replace(pm[0], ' ') : d;
    if (!disMatch && !disSoft && /장애인\s*(?:전형|특별\s*전형|제한\s*경쟁|제한\s*채용|제한|특별\s*채용|특별|전용|한정|대상|모집|채용|구분\s*모집|근로자|연주단)/.test(d2)) disMatch = true;
    if (!disMatch && /[-–]\s*(?:중증\s*)?장애인\s*(?=[\(\s]|$)/.test(d)) disMatch = true;
    if (!disMatch && /중증\s*장애인\s*(?:청년|인턴|채용|채용공고)/.test(d)) disMatch = true;
    // v8.7.4.19 P1-6 — '장애인 청년'(중증 없는 표기)도 장애인 전형이다(비장애 사용자 지원 가능 오판 금지)
    if (!disMatch && /장애인\s*청년/.test(d)) disMatch = true;
    // '장애인'을 줄인 표기(장애전형 · 장애 구분모집 · (장애) · (사무지원(장애)))도 제한 트랙으로 잡는다
    if (!disMatch && !disSoft && /장애\s*(?:전형|특별\s*전형|제한\s*경쟁|제한\s*채용|구분\s*모집)/.test(d2)) disMatch = true;
    if (!disMatch && /[\(\[]\s*장애\s*[\)\]]/.test(d)) disMatch = true;
    if (disMatch) {
      return dis ? { key: '대상 제한', r: 'ok', label: '장애인 전형 대상 충족' }
        : { key: '대상 제한', r: 'fail', label: '장애인 제한경쟁 (대상 아님)' };
    }
    if (disSoft) {
      return dis ? { key: '대상 제한', r: 'ok', label: '장애인 전형 대상 충족' }
        : { key: '대상 제한', r: 'need', why: '장애인 구분모집 포함 — 일반 지원 가능 여부 원문 확인' };
    }

    // ---- 보훈 · 국가유공자 · 취업지원대상자 ----
    var v = raw
      .replace(/한국\s*보훈\s*복지\s*의료\s*공단/g, ' ')
      .replace(/보훈\s*복지\s*의료\s*공단/g, ' ')
      .replace(/보훈\s*(?:병원|요양원|공단|복지관|복지|처|부|청|지청|회관|심사위원회|교육원|기념관?)/g, ' ');
    if (/(?:보훈|취업\s*지원\s*대상자?|국가\s*유공자)\s*(?:우선|우대)/.test(v)) {
      return vet ? { key: '대상 제한', r: 'ok', label: '보훈 취업지원대상자 전형 대상 충족' }
        : { key: '대상 제한', r: 'need', why: '보훈 우대 — 일반 지원 가능 여부 원문 확인' };
    }
    var vetMatch = false, vetSoft = false;
    var vm = v.match(/[\(\[]\s*보훈[^\)\]]*[\)\]]/);
    if (vm) { if (/우선|우대|가점|가능/.test(vm[0])) vetSoft = true; else vetMatch = true; }
    var v2 = vm ? v.replace(vm[0], ' ') : v;
    if (!vetMatch && !vetSoft && /보훈\s*(?:전형|특별\s*전형|제한\s*경쟁|제한\s*채용|제한|특별\s*채용|특별|전용|한정|대상|모집|채용)/.test(v2)) vetMatch = true;
    if (!vetMatch && /취업\s*지원\s*대상자?\s*(?:전형|특별\s*전형|제한\s*경쟁|제한\s*채용|제한|특별\s*채용|특별|전용|한정)/.test(v)) vetMatch = true;
    if (!vetMatch && /국가\s*유공자\s*(?:전형|제한|특별|전용|한정)/.test(v)) vetMatch = true;
    if (vetMatch) {
      return vet ? { key: '대상 제한', r: 'ok', label: '보훈 취업지원대상자 전형 대상 충족' }
        : { key: '대상 제한', r: 'fail', label: '보훈 취업지원대상자 제한경쟁 (대상 아님)' };
    }
    if (vetSoft) {
      return vet ? { key: '대상 제한', r: 'ok', label: '보훈 취업지원대상자 전형 대상 충족' }
        : { key: '대상 제한', r: 'need', why: '보훈 우대 — 일반 지원 가능 여부 원문 확인' };
    }
    return null;
  }

  // v8.7.4.7 — 고용형태 대조(내 조건의 허용 고용형태가 있을 때만). 쉼표 조합은 하나라도 허용 목록에 들면 통과.
  //   · 고용형태가 비었거나 어느 칩에도 해당하지 않으면('비상임' 등) 미달이 아니라 확인 필요
  function pvEmpCheck(job, profile) {
    var allowed = (profile && profile.employment_allowed) || [];
    if (!allowed.length) return null;
    var e = liveEmpOf(job);
    var txt = e.text || '';
    var buckets = empBucketsOf(txt);
    if (!txt || !buckets.length) return { r: 'need', why: '고용형태 원문 확인 필요' };
    for (var i = 0; i < buckets.length; i++) if (allowed.indexOf(buckets[i]) !== -1) return { r: 'ok', label: txt + ' 허용' };
    return { r: 'fail', label: txt + ' (허용 고용형태 밖)' };
  }

  // v8.7.4.19 P1-6 — 연령·특별전형 힌트(다이제스트 20번 칸/판독 레코드)에서 나이 요건을 대조한다.
  //   · '고령친화직·시니어근로자'는 만 50세 이상 기준(나이 미입력이면 확인 필요)
  //   · 명시적 '만 N세 이하/미만'·'만 N~M세'는 나이가 있을 때만 미달 판정, 없으면 확인 필요
  //   · '만 N세 이상'만 있으면 나이를 알 때만 본다(성인 하한은 잡음만 늘린다)
  function pvSpecialHintTokens(text) {
    var s = String(text || ''), toks = [];
    if (!s) return toks;
    if (s.indexOf('고령친화') !== -1) toks.push('고령친화직');
    if (/시니어\s*근로자/.test(s)) toks.push('시니어근로자');
    var m, re = /만?\s*(\d{1,2})\s*세\s*(?:이상)?\s*[~∼\-–]\s*만?\s*(\d{1,2})\s*세\s*(?:이하|미만)?/g;
    var rest = s;
    while ((m = re.exec(s))) {
      rest = rest.split(m[0]).join(' ');
      var a = Number(m[1]), b = Number(m[2]);
      if (a >= 14 && a < b && b <= 80 && toks.indexOf('만 ' + a + '~' + b + '세') === -1) toks.push('만 ' + a + '~' + b + '세');
    }
    var mx = /만?\s*(\d{1,2})\s*세\s*(?:이하|미만)/g;
    while ((m = mx.exec(rest))) {
      var n = Number(m[1]);
      if (n >= 14 && n <= 80 && toks.indexOf('만 ' + n + '세 이하') === -1) toks.push('만 ' + n + '세 이하');
    }
    var mn = /만?\s*(\d{1,2})\s*세\s*이상/g;
    while ((m = mn.exec(rest))) {
      var k = Number(m[1]);
      if (k >= 14 && k <= 80 && toks.indexOf('만 ' + k + '세 이상') === -1) toks.push('만 ' + k + '세 이상');
    }
    return toks;
  }
  // v8.7.4.22 — 연령 숫자 비교: 힌트(원문에서 뽑은 만 N세/범위 토큰)를 해석해 내 나이와 직접 대조한다.
  //   · 만 N세 이하 / N세 이하 / 만 N세 미만 → 상한, 만 N세 이상 / N세 이상 → 하한, 만 N~M세 → 범위
  //   · 상한을 넘으면 '연령 초과 — 만 34세 이하 / 내 나이 36세', 하한에 못 미치면 '연령 미달 — …'
  //   · 나이 미입력이면 상한이 있을 때만 '확인 필요'(하한만 있으면 판정하지 않음)
  //   · 고령친화직·시니어근로자는 원문 숫자가 있으면 숫자를 먼저 쓰고, 없을 때만 만 50세 이상 기준
  function pvAgeHintParse(hint) {
    var s = String(hint || ''), lo = null, hi = null, hasNum = false;
    if (!s) return { lo: null, hi: null, hasNum: false };
    var m, rest = s;
    // 범위: 만 15~34세 / 15세~34세 / 만 15세 이상~34세 이하 / 15세 ~ 34세
    var re = /(?:만\s*)?(\d{1,2})\s*세?\s*(?:이상\s*)?[~∼\-–]\s*(?:만\s*)?(\d{1,2})\s*세(?:\s*(?:이하|미만))?/g;
    while ((m = re.exec(s))) {
      var a = Number(m[1]), b = Number(m[2]);
      if (a >= 14 && a < b && b <= 80) {
        hasNum = true;
        lo = (lo == null) ? a : Math.max(lo, a);
        hi = (hi == null) ? b : Math.min(hi, b);
        rest = rest.split(m[0]).join(' ');
      }
    }
    // 상한: 만 N세 이하 / N세 이하 / 만 N세 미만(미만은 N-1세 이하)
    re = /(?:만\s*)?(\d{1,2})\s*세\s*(이하|미만)/g;
    while ((m = re.exec(rest))) {
      var n = Number(m[1]);
      if (n >= 14 && n <= 80) {
        var bound = m[2] === '미만' ? n - 1 : n;
        hasNum = true;
        hi = (hi == null) ? bound : Math.min(hi, bound);
      }
    }
    // 하한: 만 N세 이상 / N세 이상
    re = /(?:만\s*)?(\d{1,2})\s*세\s*이상/g;
    while ((m = re.exec(rest))) {
      var k = Number(m[1]);
      if (k >= 14 && k <= 80) { hasNum = true; lo = (lo == null) ? k : Math.max(lo, k); }
    }
    return { lo: lo, hi: hi, hasNum: hasNum };
  }
  function pvAgeLabelOf(lo, hi) {
    if (lo != null && hi != null) return '만 ' + lo + '~' + hi + '세';
    if (hi != null) return '만 ' + hi + '세 이하';
    if (lo != null) return '만 ' + lo + '세 이상';
    return '';
  }
  // v8.7.4.23 — 청년(만 34세 이하) 제대군인 병역 연장 예외(제대군인지원에 관한 법률 제16조 · 시행령 제19조).
  //   · 제대군인은 복무기간만큼 응시연령 상한을 연장한다: 1년 미만 +1세 · 1~2년 미만 +2세 · 2년 이상 +3세(최대 만 37세).
  //   · 프로필에 병역/복무기간 입력이 없으므로 35~37세는 '확인 필요'(복무기간 확인), 38세 이상은 '연령 초과'로 판정한다.
  //   · 원문이 연장 예외를 명시적으로 배제하거나 34세가 아닌 상한(35세/36세 등)을 확정한 경우에는 적용하지 않는다.
  var PV_VETERAN_YOUTH_WHY = '청년 기준 만 34세 이하(제대군인 병역 연장 시 1년 미만 +1세 · 1~2년 미만 +2세 · 2년 이상 +3세, 최대 37세) — 복무기간 확인 필요';
  // v8.7.4.24 — 병역 복무기간(military_service) 프로필 필드: 청년(만 34세 이하) 제대군인 병역 연장(+)에 내 복무기간을 반영한다.
  //   · ''(미입력) → 35~37세 '확인 필요'(복무기간 확인) · 'none'(해당 없음) → 연장 없음(만 34세)
  //   · 'under1' +1세(만 35세) · '1to2' +2세(만 36세) · '2plus' +3세(만 37세)
  //   · 성별이 '남성'일 때만 적용한다(여성·미선택이면 값이 있어도 무시 — 숨김 시 판정 영향 0).
  var PV_MILITARY_OPTS = [['', '미입력'], ['none', '해당 없음'], ['under1', '1년 미만'], ['1to2', '1~2년 미만'], ['2plus', '2년 이상']];
  var PV_MILITARY_EXT = { none: 0, under1: 1, '1to2': 2, '2plus': 3 };
  function pvMilitaryLabel(v) {
    for (var i = 0; i < PV_MILITARY_OPTS.length; i++) if (PV_MILITARY_OPTS[i][0] === v) return PV_MILITARY_OPTS[i][1];
    return '미입력';
  }
  function pvMilitaryServiceOf(profile) {
    // 성별 '남성'만 적용(여성·미선택은 값이 남아 있어도 무시)
    if (!profile || profile.gender !== '남성') return '';
    var v = String(profile.military_service || '');
    return Object.prototype.hasOwnProperty.call(PV_MILITARY_EXT, v) ? v : '';
  }
  function pvMilitaryExt(profile) {
    // null = 미입력(확인 필요) · 0 = 해당 없음(연장 0) · 1~3 = +1~3세
    var v = pvMilitaryServiceOf(profile);
    return v === '' ? null : PV_MILITARY_EXT[v];
  }
  function pvMilitaryCap(ext) { return 34 + ext; }
  function pvVeteranExtExcluded(t) {
    var s = String(t || '');
    if (!s) return false;
    if (/(?:제대군인|병역|복무)[^.。;\n]{0,24}(?:연장|가산|우대)[^.。;\n]{0,16}(?:제외|배제|미적용|불가|없음|하지\s*않)/.test(s)) return true;
    if (/제대군인[^.。;\n]{0,12}(?:제외|배제|미적용)/.test(s)) return true;
    return false;
  }
  function pvYouthInternReq(req) {
    var t = String((req && req.title) || '') + ' ' + (req && req.job ? (liveEmpOf(req.job).text || '') : '');
    return /청년\s*(?:인턴|체험형|구직|일자리)/.test(t) && !/고령|시니어/.test(t);
  }
  function pvVeteranYouthCtx(req, hint) {
    // 청년인턴 통상 기준이거나, 힌트(원문 발췌)에 제대군인 연장 문구가 있으면 제대군인 연장 예외 맥락으로 본다.
    var s = String(hint || '');
    var t = String((req && req.title) || '') + ' ' + (req && req.job ? (liveEmpOf(req.job).text || '') : '');
    if (pvVeteranExtExcluded(t + ' ' + s)) return false;
    if (pvYouthInternReq(req)) return true;
    return /제대군인|전역|병역|복무기간/.test(s) && /(?:연장|상한)/.test(s);
  }
  function pvAgeHintCheck(hint, profile, veteranYouth) {
    var s = String(hint || '');
    if (!s) return null;
    var raw = (profile && profile.age != null && profile.age !== '') ? Number(profile.age) : null;
    var age = (raw != null && isFinite(raw) && raw > 0) ? raw : null;
    var b = pvAgeHintParse(s);
    var lo = b.lo, hi = b.hi, label = pvAgeLabelOf(lo, hi);
    var senior = /고령친화직|시니어근로자/.test(s);
    if (!b.hasNum) {
      if (!senior) return null;
      if (age == null) return { r: 'need', why: '고령친화직(시니어) 채용 — 만 50세 이상 기준 확인' };
      if (age >= 50) return { r: 'ok', label: '고령친화직 연령 기준 충족' };
      return { r: 'fail', label: '연령 미달 — 고령친화직(시니어) 만 50세 이상 / 내 나이 ' + age + '세' };
    }
    if (age == null) {
      // 나이를 모를 때는 상한(청년 등)만 확인 필요로 둔다 — 하한만 있으면 판정하지 않는다.
      if (hi != null) return { r: 'need', why: '연령 요건(' + label + ') — 나이 입력 필요' };
      return null;
    }
    // v8.7.4.23 — 청년 만 34세 상한(veteranYouth 맥락)만 제대군인 병역 연장 예외(최대 37세)를 적용한다.
    // v8.7.4.24 — 남성 프로필의 병역 복무기간(military_service)으로 연장 상한을 확정한다.
    if (veteranYouth && hi === 34) {
      if (age <= 34) return { r: 'ok', label: '연령 요건 ' + label + ' 충족' };
      if (age <= 37) {
        var vExt = pvMilitaryExt(profile);
        if (vExt == null) return { r: 'need', why: '청년 기준 ' + label + '(제대군인 병역 연장 시 1년 미만 +1세 · 1~2년 미만 +2세 · 2년 이상 +3세, 최대 37세) — 복무기간 확인 필요' };
        if (vExt === 0) return { r: 'fail', label: '연령 초과 — ' + label + ' / 병역 연장 해당 없음 / 내 나이 ' + age + '세' };
        var vCap = pvMilitaryCap(vExt);
        if (age <= vCap) return { r: 'ok', label: '연령 요건 ' + label + ' 충족(제대군인 병역 연장 +' + vExt + '세 · 만 ' + vCap + '세 이하)' };
        return { r: 'fail', label: '연령 초과 — ' + label + '(제대군인 병역 연장 +' + vExt + '세 · 만 ' + vCap + '세 이하) / 내 나이 ' + age + '세' };
      }
      return { r: 'fail', label: '연령 초과 — ' + label + '(병역 연장 최대 37세) / 내 나이 ' + age + '세' };
    }
    if (hi != null && age > hi) return { r: 'fail', label: '연령 초과 — ' + label + ' / 내 나이 ' + age + '세' };
    if (lo != null && age < lo) return { r: 'fail', label: '연령 미달 — ' + label + ' / 내 나이 ' + age + '세' };
    return { r: 'ok', label: '연령 요건 ' + label + ' 충족' };
  }

  function pvYouthCheck(req, profile, hintUsed) {
    // v8.7.4.19 P1-6 — '청년인턴·체험형 청년'은 청년고용촉진법상 만 34세 이하 대상이 통상이다.
    //   v8.7.4.22 — 나이가 34세를 넘으면 '확인 필요'가 아니라 '✗ 조건 미달'(연령 초과)로 판정한다.
    //   v8.7.4.23 — 제대군인 병역 연장 예외(+1~3세 · 최대 37세): 35~37세는 복무기간 확인 필요, 38세 이상만 조건 미달.
    //   · 원문에 다른 나이 숫자가 있으면 그 숫자를 우선한다(hintUsed 로 pvAgeHintCheck 결과가 덮음)
    //   · 원문이 제대군인 연장 예외를 명시적으로 배제하면 기존 엄격 기준(35세 이상 조건 미달)을 유지한다.
    //   · '청년미래센터·가족돌봄청년지원'처럼 청년을 대상자로 돕는 직원 공고는 잡지 않는다.
    if (hintUsed) return null;
    var t = String(req.title || '') + ' ' + (req.job ? (liveEmpOf(req.job).text || '') : '');
    if (!/청년\s*(?:인턴|체험형|구직|일자리)/.test(t) || /고령|시니어/.test(t)) return null;
    var raw = (profile && profile.age != null && profile.age !== '') ? Number(profile.age) : null;
    var age = (raw != null && isFinite(raw) && raw > 0) ? raw : null;
    if (age == null) return { r: 'need', why: '청년 인턴(만 34세 이하) — 나이 입력하면 바로 대조' };
    if (age <= 34) return { r: 'ok', label: '청년 연령 기준(만 34세 이하) 충족' };
    if (pvVeteranExtExcluded(t)) return { r: 'fail', label: '연령 초과 — 만 34세 이하 / 내 나이 ' + age + '세' };
    if (age <= 37) {
      // v8.7.4.24 — 병역 복무기간: 미입력 확인 필요 · 해당 없음 연장 0 · 1년 미만 +1세 · 1~2년 미만 +2세 · 2년 이상 +3세
      var ext = pvMilitaryExt(profile);
      if (ext == null) return { r: 'need', why: PV_VETERAN_YOUTH_WHY };
      if (ext === 0) return { r: 'fail', label: '연령 초과 — 만 34세 이하 / 병역 연장 해당 없음 / 내 나이 ' + age + '세' };
      var cap = pvMilitaryCap(ext);
      if (age <= cap) return { r: 'ok', label: '청년 연령 기준 충족(제대군인 병역 연장 +' + ext + '세 · 만 ' + cap + '세 이하)' };
      return { r: 'fail', label: '연령 초과 — 만 34세 이하(제대군인 병역 연장 +' + ext + '세 · 만 ' + cap + '세 이하) / 내 나이 ' + age + '세' };
    }
    return { r: 'fail', label: '연령 초과 — 만 34세 이하(병역 연장 최대 37세) / 내 나이 ' + age + '세' };
  }

  function pvChecks(req, profile) {
    // req = { edu:[tier,text], exp:[…], lic:[…], reg:[…], units } · profile = 내 조건
    var checks = [];
    function add(key, fld, res) {
      checks.push({ key: key, tier: fld[0], text: fld[1], r: res.r, label: res.label || '', why: res.why || '', match: res.matched || '', perUnit: !!res.perUnit, minY: res.minY, needY: res.needY, needRank: res.needRank, missing: !!res.missing });
    }
    // 학력
    (function () {
      var f = req.edu || [TIER_DIRECT, ''];
      if (f[0] === TIER_NORESTRICT) return add('학력', f, { r: 'na', label: '서류 내 제한문구 없음' });
      if (f[0] === TIER_DIRECT || !f[1]) return add('학력', f, { r: 'need', why: '학력 원문 확인 필요' });
      var items = pvSplit(f[1]), oks = 0, fails = [], needs = [];
      for (var i = 0; i < items.length; i++) { var r = pvEduItem(items[i], profile); if (r.r === 'ok') oks++; else if (r.r === 'fail') fails.push(r); else needs.push(r); }
      if (fails.length && oks === 0) add('학력', f, { r: 'fail', needRank: fails[0].needRank, missing: !!fails[0].missing, label: fails[0].needRank ? ({ 3: '고졸', 4: '전문대졸', 5: '학사', 6: '석사', 7: '박사' })[fails[0].needRank] + ' 이상' : fails[0].label });
      else if (fails.length && oks > 0) add('학력', f, { r: 'need', why: '직무별 학력 요건 상이 — 직무 선택 후 대조' });
      else if (needs.length) add('학력', f, { r: 'need', why: needs[0].why || '학력 요건 — 원문 확인' });
      else add('학력', f, { r: 'ok', label: oks ? (function () { var it = pvSplit(f[1])[0]; return ''; })() : '' });
      var last = checks[checks.length - 1];
      if (last.key === '학력' && last.r === 'ok') {
        var its = pvSplit(f[1]);
        var labs = its.map(function (x) { var q = pvEduItem(x, profile); return q.label || '충족'; });
        last.label = (labs.indexOf('무관') !== -1 ? '무관' : (labs[0] || '충족'));
      }
    })();
    // 경력
    (function () {
      var f = req.exp || [TIER_DIRECT, ''];
      if (f[0] === TIER_NORESTRICT) return add('경력', f, { r: 'na', label: '서류 내 제한문구 없음' });
      if (f[0] === TIER_DIRECT || !f[1]) return add('경력', f, { r: 'need', why: '경력 원문 확인 필요' });
      // v8.7.4.20 — 고위직(경영·임원) 고경력 요건: 7년+ / 10년+ 처럼 명확히 고경력이면
      //   경력 미입력 → '경력 미입력 · 고경력 7~10년+' 안내(숨김 0 · 혼동 0) · 입력 경력이 하한보다 낮으면(0~6년) 확실히 조건 미달.
      var isExecField = !!(req.job && req.job.field === '경영·임원');
      var sinfo = isExecField ? pvSeniorInfo(f[1]) : null;
      if (sinfo) {
        var have0 = profile.experience_years;
        if (have0 != null && have0 !== '' && Number(have0) < sinfo.min) {
          return add('경력', f, { r: 'fail', needY: sinfo.min, label: '고경력 ' + sinfo.min + '년 이상 필요' });
        }
        if (have0 == null || have0 === '') {
          // v8.7.4.21 — 일부만 입력한 프로필: 경력 미입력 = 없음 → 고경력 요구도 조건 미달
          if (pvStrictMissing(profile)) return add('경력', f, { r: 'fail', missing: true, needY: sinfo.min, label: PV_MISSING_LABEL.exp });
          return add('경력', f, { r: 'need', why: '경력 미입력 · ' + pvSeniorLabel(sinfo) });
        }
      }
      var items = pvSplit(f[1]), oks = 0, fails = [], needs = [];
      for (var i = 0; i < items.length; i++) { var r = pvExpItemResolved(items[i], profile); if (r.r === 'ok') oks++; else if (r.r === 'fail') fails.push(r); else needs.push(r); }
      if (fails.length && oks === 0) add('경력', f, { r: 'fail', needY: fails[0].needY, missing: !!fails[0].missing, label: fails[0].missing ? fails[0].label : (fails[0].label + ' 필요') });
      else if (fails.length && oks > 0) add('경력', f, { r: 'need', why: '직무별 경력 요건 상이 — 직무 선택 후 대조' });
      else if (needs.length) add('경력', f, { r: 'need', why: needs[0].why || '경력 요건 — 원문 확인' });
      else add('경력', f, { r: 'ok', label: '경력 충족' });
      var last = checks[checks.length - 1];
      if (last.key === '경력' && last.r === 'ok') {
        var its = pvSplit(f[1]);
        for (var k = 0; k < its.length; k++) { var q = pvExpItemResolved(its[k], profile); if (q.r === 'ok') { last.label = q.label; last.minY = q.years; break; } }
      }
    })();
    // 필수 자격증
    (function () {
      var f = req.lic || [TIER_DIRECT, ''];
      if (f[0] === TIER_NORESTRICT) return add('필수 자격증', f, { r: 'na', label: '서류 내 제한문구 없음' });
      if (f[0] === TIER_DIRECT || !f[1]) return add('필수 자격증', f, { r: 'need', why: '자격 요건 원문 확인 필요' });
      var items = pvSplit(f[1]);
      var res = pvLicItemsResult(items, profile, req.units || 0);
      add('필수 자격증', f, res);
    })();
    // 지역
    (function () {
      var f = req.reg || [TIER_DIRECT, ''];
      // v8.7.4.19 P0-2 — 원문 지역이 비었어도 카드 지역 표기(regShort)·API 지역(job.reg)이 있으면 그것으로 대조한다.
      var provs = pvRegionProvs(f[1] || '', req.regShort || '', req.job && req.job.reg);
      if ((f[0] === TIER_DIRECT || !f[1]) && !provs.length) return add('지역', f, { r: 'need', why: '근무지 원문 확인 필요' });
      var res = pvRegionCheck(f[1] || '', profile, req.regShort || '', req.job && req.job.reg);
      add('지역', f, res);
    })();
    // 고용형태 (v8.7.4.7 — req.job 이 있을 때 · 허용 고용형태가 비어 있으면 적용하지 않음)
    if (req.job) {
      var ec = pvEmpCheck(req.job, profile);
      if (ec) add('고용형태', [TIER_STATED, liveEmpOf(req.job).text || ''], ec);
    }
    // 대상 제한 (v8.7.4.7 — 제목 기반 특별전형: 장애인 · 보훈 · 취업지원대상자)
    var tc = pvTitleTrackCheck(req.title || (req.job && req.job.title) || '', profile);
    if (tc) add('대상 제한', [TIER_STATED, tc.label || tc.why || ''], tc);
    // 연령·특별전형 힌트 (v8.7.4.19 P1-6 — 고령친화직·시니어·만 N세)
    // v8.7.4.22 — 원문 숫자(상한 포함)가 있으면 그 숫자를 우선하고, 청년인턴 기본 만 34세와 겹쳐 두 줄이 되지 않게 한다.
    // v8.7.4.23 — 청년 만 34세 상한에는 제대군인 병역 연장 예외(+1~3세 · 최대 37세)를 적용한다(청년인턴 통상 기준 · 연장 문구가 있을 때).
    var ah = pvAgeHintCheck(req.hint || '', profile, pvVeteranYouthCtx(req, req.hint || ''));
    var ahb = pvAgeHintParse(req.hint || '');
    var ahUpper = ahb.hasNum && ahb.hi != null;
    var yh = pvYouthCheck(req, profile, !!ah && (ah.r !== 'ok' || ahUpper));
    if (yh && ah && yh.r === 'ok') yh = null; // 힌트 하한만 있고 청년 기본 기준도 통과 → 연령 줄 하나만
    if (ah) add('연령', [TIER_STATED, String(req.hint || '').slice(0, 40)], ah);
    if (yh) add('연령', [TIER_STATED, '청년인턴'], yh);
    return checks;
  }

  function pvVerdict(req, profile) {
    // 반환: { status:'avail'|'check'|'fail', label, reason, core, checks, minis, lim }
    if (!profile) return null;
    var checks = pvChecks(req, profile);
    var fails = [], needs = [], oks = [], nas = [];
    for (var i = 0; i < checks.length; i++) {
      var c = checks[i];
      if (c.r === 'fail') fails.push(c); else if (c.r === 'need') needs.push(c); else if (c.r === 'ok') oks.push(c); else nas.push(c);
    }
    var status = fails.length ? PV_FAIL : (needs.length ? PV_CHECK : PV_AVAIL);
    var reasons = [], cores = [];
    // v8.7.4.7 — 카드·배너 사유는 2개까지만 보여주므로 하드 필터(대상 제한 → 고용형태)를 먼저 노출한다.
    function pvHardFirst(arr) {
      var pr = { '대상 제한': 0, '고용형태': 1 };
      return arr.slice().sort(function (a, b) {
        var pa = Object.prototype.hasOwnProperty.call(pr, a.key) ? pr[a.key] : 2;
        var pb = Object.prototype.hasOwnProperty.call(pr, b.key) ? pr[b.key] : 2;
        return pa - pb;
      });
    }
    if (status === PV_FAIL) {
      var oFails = pvHardFirst(fails);
      for (i = 0; i < oFails.length; i++) {
        var fc = oFails[i];
        if (fc.missing) cores.push(fc.label || '필수 조건 미입력');
        else if (fc.key === '학력') cores.push('학력 미달 — ' + (fc.label || '학력') + ' 필요');
        else if (fc.key === '경력') cores.push('경력 부족 — ' + (fc.label || '경력 필요'));
        else if (fc.key === '필수 자격증') cores.push('자격증 미보유 — ' + (fc.label || '필수 자격증'));
        else if (fc.key === '지역') cores.push(fc.label || '지역 불일치');
        else if (fc.key === '고용형태') cores.push('고용형태 미달 — ' + (fc.label || '허용 고용형태 밖'));
        else if (fc.key === '대상 제한') cores.push(fc.label || '지원 대상 제한');
        else cores.push(fc.label || fc.key + ' 미달');
      }
      cores = cores.slice(0, 2);
    } else if (status === PV_CHECK) {
      var oNeeds = pvHardFirst(needs);
      for (i = 0; i < oNeeds.length; i++) {
        var nc = oNeeds[i];
        if (nc.key === '필수 자격증' && nc.perUnit) cores.push(nc.why);
        else if (nc.key === '필수 자격증') cores.push('자격 요건 원문 확인 필요');
        else if (nc.key === '학력') cores.push(/직무별/.test(nc.why) ? nc.why : '학력 확인 필요 — ' + (nc.why || '원문 확인'));
        else if (nc.key === '경력') cores.push(/직무별/.test(nc.why) ? nc.why : '경력 확인 필요 — ' + (nc.why || '원문 확인'));
        else if (nc.key === '지역') cores.push('근무지 확인 필요');
        else if (nc.key === '연령') cores.push(nc.why || '연령 확인 필요');
        else if (nc.key === '고용형태') cores.push(nc.why || '고용형태 원문 확인 필요');
        else if (nc.key === '대상 제한') cores.push(nc.why || '지원 대상 확인 필요');
        else cores.push(nc.key + ' 확인 필요');
      }
      cores = cores.slice(0, 2);
    } else {
      // 지원 가능 — 충족 근거 한 줄(학력·경력·자격만, 지역·고용형태·대상 제한은 생략)
      var anyParts = [], allAny = true;
      for (i = 0; i < oks.length; i++) {
        var oc = oks[i];
        if (oc.key === '지역' || oc.key === '고용형태' || oc.key === '대상 제한') continue;
        var nm = oc.key === '필수 자격증' ? '자격' : oc.key;
        if (oc.label === '무관' || oc.label === '자격 제한 없음') { anyParts.push(nm); }
        else if (oc.key === '필수 자격증') { anyParts.push('자격 충족'); allAny = false; }
        else if (oc.key === '경력' && oc.minY != null) { anyParts.push('경력 ' + (Math.round(oc.minY * 10) / 10) + '년 충족'); allAny = false; }
        else { anyParts.push(nm + ' 충족'); allAny = false; }
      }
      if (allAny && anyParts.length) cores.push('확인된 요건 모두 충족 — ' + anyParts.join('·') + ' 무관');
      else if (anyParts.length) cores.push('확인된 요건 모두 충족 — ' + anyParts.join(' · '));
      else cores.push('확인된 요건 모두 충족');
    }
    // 카드 미니 체크(확인된 것만 — 제한 미기재는 표시하지 않음)
    var minis = [];
    for (i = 0; i < checks.length; i++) {
      c = checks[i];
      if (c.key !== '학력' && c.key !== '경력' && c.key !== '필수 자격증') continue;
      var nm2 = c.key === '필수 자격증' ? '자격' : c.key;
      if (c.r === 'ok') minis.push({ cls: 'ok', text: nm2 + ' ✓' });
      else if (c.r === 'fail') minis.push({ cls: 'no', text: nm2 + ' ✗' });
      else if (c.r === 'need') minis.push({ cls: 'na', text: c.perUnit ? nm2 + ' 직무별' : nm2 + ' 확인' });
    }
    var okN = oks.length, failN = fails.length, needN = needs.filter(function (x) { return x.tier !== TIER_NORESTRICT; }).length;
    // v8.7.4: 품질 컷(5/9) 미만 부분 추출 공고는 확인된 요건이 적으므로 '지원 가능'으로 단정하지 않고 확인 필요로 낮춘다(추정 금지).
    if (status === PV_AVAIL && typeof req.ok === 'number' && req.ok < QUALITY_CUT_MIN) {
      status = PV_CHECK;
      cores = ['확인된 항목이 적어요 — 원문에서 더 확인 필요'];
      okN = 0;
    }
    return { status: status, label: PV_LABEL[status], reason: cores.join(' · '), core: cores.join(' · '), checks: checks, minis: minis, okN: okN, failN: failN, needN: needN };
  }

  function pvDigestReq(d, job) {
    if (!d) return null;
    return { need: d[PV_DI.NEED], ok: d[PV_DI.OK], ev: d[PV_DI.EV], lim: d[PV_DI.LIM], units: d[PV_DI.UNITS] || 0,
      edu: [d[PV_DI.EDU_T], d[PV_DI.EDU_X] || ''], exp: [d[PV_DI.EXP_T], d[PV_DI.EXP_X] || ''],
      lic: [d[PV_DI.LIC_T], d[PV_DI.LIC_X] || ''], reg: [d[PV_DI.REG_T], d[PV_DI.REG_X] || ''],
      regShort: d[PV_DI.REG_SHORT] || '', hint: d[PV_DI.HINT] || '',
      title: job ? String(job.title || '') : '', job: job || null };
  }
  function pvRecordReq(rec, job) {
    if (!rec) return null;
    var fields = parsedFields(rec), by = {}, ok = 0, ev = 0, need = 0;
    for (var i = 0; i < fields.length; i++) {
      by[fields[i].name] = fields[i];
      if (fields[i].status === PARSED_STATUS.OK) { ok++; ev += fields[i].items.length; } else need++;
    }
    function ft(name) {
      var f = by[name] || {};
      var t = f.status === PARSED_STATUS.OK ? f.items.map(function (x) { return String(x.value || ''); }).join(PV_SEP) : '';
      return [parsedFieldTier(rec, name), t];
    }
    var lim = 0;
    for (var r = 0; r < PV_RESTRICT.length; r++) if (parsedFieldTier(rec, PV_RESTRICT[r]) === TIER_NORESTRICT) lim++;
    var mf = by['모집분야'] || {};
    var units = (mf.status === PARSED_STATUS.OK && mf.items) ? mf.items.length : 0;
    // v8.7.4.19 P1-6 — 판독 레코드 경로도 다이제스트와 같은 연령·특별전형 힌트를 만든다(모집분야 값·인용문 포함).
    var hintParts = [];
    for (var hi2 = 0; hi2 < fields.length; hi2++) {
      var fx = fields[hi2];
      for (var ii = 0; ii < fx.items.length; ii++) { hintParts.push(String(fx.items[ii].value || '')); hintParts.push(String(fx.items[ii].quote || '')); }
      for (var ni = 0; ni < (fx.need || []).length; ni++) hintParts.push(String(fx.need[ni].value || ''));
    }
    var hint = pvSpecialHintTokens(hintParts.join(' \n ')).join('; ');
    return { need: need, ok: ok, ev: ev, lim: lim, units: units, edu: ft('학력'), exp: ft('경력'), lic: ft('필수 자격증'), reg: ft('지역'),
      regShort: '', hint: hint, title: job ? String(job.title || '') : '', job: job || null };
  }
  function pvFactLine(req) {
    // 내 조건 미입력(또는 대조 전) 카드의 사실 요약 한 줄 — 확인된 값과 3단계 상태만으로 만든다.
    if (!req) return '';
    var parts = [];
    function shortEdu(t) {
      if (/학력\s*무관|학력\s*제한\s*(?:이\s*)?없|학력\s*불문|학력무관|학력·경력무관|학력\s*[·ㆍ,]?\s*경력\s*무관/.test(t)) return '학력무관';
      var m = t.match(/(박사|석사|학사|전문대|고졸|고등학교)/);
      return m ? '학력 ' + m[1] + ' 이상' : '학력 ' + String(t).slice(0, 12);
    }
    function shortExp(t) {
      if (/경력\s*무관|경력무관|경력\s*제한\s*(?:이\s*)?없|경력\s*불문/.test(t)) return '경력무관';
      var m = t.match(/(\d+(?:\.\d+)?)\s*년\s*이상/);
      if (m) return '경력 ' + m[1] + '년 이상';
      var mm = t.match(/(\d+)\s*개월\s*이상/);
      if (mm) return '경력 ' + mm[1] + '개월 이상';
      return '경력 ' + String(t).slice(0, 12);
    }
    function shortLic(t) {
      var m = t.match(/(기술사|기능장|기사|산업기사|기능사)\s*이상/);
      if (m) return '자격 ' + m[1] + ' 이상';
      return '자격 ' + pvLicLabel(t).slice(0, 14);
    }
    if (req.edu[0] === TIER_STATED && req.edu[1]) parts.push(shortEdu(req.edu[1]));
    else if (req.edu[0] === TIER_NORESTRICT) parts.push('학력 제한문구 없음');
    if (req.exp[0] === TIER_STATED && req.exp[1]) parts.push(shortExp(req.exp[1]));
    else if (req.exp[0] === TIER_NORESTRICT) parts.push('경력 제한문구 없음');
    if (req.lic[0] === TIER_STATED && req.lic[1]) parts.push(shortLic(req.lic[1]));
    else if (req.lic[0] === TIER_NORESTRICT) parts.push('자격 제한문구 없음');
    return parts.join(' · ');
  }

  function parsedFields(rec) {
    // 레코드의 fields 를 9필드 고정 순서로 정리(없는 필드는 원문 확인 필요로 방어)
    var f = (rec && rec.fields) || {}, out = [];
    for (var i = 0; i < PARSED_FIELD_ORDER.length; i++) {
      var name = PARSED_FIELD_ORDER[i], x = f[name] || {};
      var st = (x.status === PARSED_STATUS.OK || x.status === PARSED_STATUS.API) ? x.status : PARSED_STATUS.NEED;
      var items = (st === PARSED_STATUS.OK && Array.isArray(x.items)) ? x.items : [];
      if (st === PARSED_STATUS.OK && !items.length) st = PARSED_STATUS.NEED;   // 확인됨인데 값 없으면 원문 확인 필요
      out.push({
        name: name, status: st, items: items,
        need: Array.isArray(x.need) ? x.need : [],
        apiMetaFallback: x.api_meta_fallback || '',
        ok: st === PARSED_STATUS.OK
      });
    }
    return out;
  }
  function parsedSummary(rec) {
    var fs = parsedFields(rec), c = { ok: 0, need: 0, api: 0, items: 0, ungrounded: 0 };
    for (var i = 0; i < fs.length; i++) {
      if (fs[i].status === PARSED_STATUS.OK) { c.ok++; c.items += fs[i].items.length; }
      else if (fs[i].status === PARSED_STATUS.API) c.api++;
      else c.need++;
      c.ungrounded += fs[i].need.length;
    }
    return c;
  }
  function liveIsRolling(j) { return !!j && (j.kind === 'rolling' || !j.deadline || String(j.deadline).slice(0, 4) === '9999'); }
  function liveDday(j, today) {
    if (liveIsRolling(j)) return { days: null, label: '상시', tone: 'far', past: false, rolling: true };
    var d = ddayInfo(String(j.deadline).slice(0, 10), today);
    d.rolling = false;
    return d;
  }
  function liveCompare(a, b) {
    var ra = liveIsRolling(a) ? 1 : 0, rb = liveIsRolling(b) ? 1 : 0;
    if (ra !== rb) return ra - rb;
    var da = String(a.deadline || ''), db = String(b.deadline || '');
    if (da !== db) return da < db ? -1 : 1;
    var ta = String(a.title || ''), tb = String(b.title || '');
    if (ta !== tb) return ta < tb ? -1 : 1;
    var sa = String(a.src || ''), sb = String(b.src || '');
    if (sa !== sb) return sa < sb ? -1 : 1;
    return String(a.id || '') < String(b.id || '') ? -1 : 1;
  }
  // opts: { track:'general'|'license_fact', rule:'all'|'teacher'|'pro_license', src:'all'|source, reg:'all'|region,
  //         q:string, dday:'all'|'today'|'3'|'7'|'30', today:'YYYY-MM-DD', cats:['특수교사', …] — v8.7.2 내 조건 면허직 직렬 선택(빈 배열 = 전체) }
  function liveFilterJobs(jobs, opts) {
    opts = opts || {};
    var list = jobs || [];
    var track = opts.track || null;
    var rule = opts.rule || 'all', src = opts.src || 'all', reg = opts.reg || 'all';
    var cats = Array.isArray(opts.cats) ? opts.cats : [];
    var q = licNorm(opts.q || '');
    var ddf = opts.dday || 'all';
    var today = opts.today || todayStr();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var j = list[i];
      if (!j) continue;
      if (track && j.track !== track) continue;
      if (track === 'license_fact') { if (rule !== 'all' && j.rule !== rule) continue; if (cats.length && cats.indexOf(licenseCatOf(j)) === -1) continue; }
      else if (track === 'general') { if (j.rule !== 'default') continue; if (rule !== 'all' && rule !== 'default') continue; }   // 일반 트랙은 일반 공고만
      if (src !== 'all' && j.src !== src) continue;
      if (reg !== 'all' && liveRegList(j).indexOf(reg) === -1) continue;
      if (q) {
        var hay = licNorm([j.title, j.org, j.cat, j.job].join(' '));
        if (hay.indexOf(q) === -1) continue;
      }
      if (ddf !== 'all') {
        var dd = liveDday(j, today);
        if (dd.rolling || dd.days == null || dd.days < 0) continue;
        if (ddf === 'today') { if (dd.days !== 0) continue; }
        else { var n = Number(ddf); if (!isFinite(n) || dd.days > n) continue; }
      }
      out.push(j);
    }
    out.sort(liveCompare);
    if (track === 'license_fact') return liveInterleaveByRule(out);
    return out;
  }
  // 같은 마감일 안에서 교사·전문면허직을 번갈아 배치(마감 임박순 유지 · 한쪽이 먼저 떨어지면 나머지)
  function liveInterleaveByRule(jobs) {
    var out = [], i = 0, n = jobs.length;
    while (i < n) {
      var d = String(jobs[i].deadline || '');
      var end = i + 1;
      while (end < n && String(jobs[end].deadline || '') === d) end++;
      if (d) {
        var tea = [], pro = [];
        for (var k = i; k < end; k++) { if (jobs[k].rule === 'teacher') tea.push(jobs[k]); else pro.push(jobs[k]); }
        var ai = 0, bi = 0;
        while (ai < tea.length || bi < pro.length) {
          if (ai < tea.length) out.push(tea[ai++]);
          if (bi < pro.length) out.push(pro[bi++]);
        }
      } else {
        for (var k2 = i; k2 < end; k2++) out.push(jobs[k2]);
      }
      i = end;
    }
    return out;
  }
  function liveCountBy(jobs, keyFn) {
    var c = {};
    for (var i = 0; i < (jobs || []).length; i++) {
      var k = keyFn(jobs[i]);
      if (k == null || k === '') continue;
      c[k] = (c[k] || 0) + 1;
    }
    return c;
  }
  // v8.7.4.11 — '전남광주' 통합 표기 분리(전남 / 광주 독립 선택지)
  //   · 원천 API 지역이 합쳐진 표기('전남광주')면 기관·제목·직무·구분의 지역 단서로 한쪽을 고른다.
  //   · 단서가 없으면 둘 다 해당으로 본다(['전남','광주']) — 필터는 어느 쪽을 골라도 보이고, 양쪽 건수에 포함된다(추정없는 표기).
  function liveRegList(j) {
    var r = String((j && j.reg) || '');
    if (!r) return [];
    if (r !== '전남광주') return [r];
    var s = [j.org, j.title, j.job, j.cat].join(' ').replace(/전남광주통합특별시/g, ' ').replace(/전남광주/g, ' ');
    if (/순천|여수|목포|나주|광양|담양|곡성|구례|고흥|보성|화순|장흥|강진|해남|영암|무안|함평|영광|장성|완도|진도|신안|백암|다도해/.test(s)) return ['전남'];
    if (/광주|조선대|전남대학교|전남대병원|광주과학기술원|GIST/.test(s)) return ['광주'];
    if (/전남|전라남도/.test(s)) return ['전남'];
    return ['전남', '광주'];
  }
  function liveRegOf(j) {
    var l = liveRegList(j);
    return l.length ? l.join('·') : '—';
  }
  function liveRegCounts(jobs) {
    var c = {};
    for (var i = 0; i < (jobs || []).length; i++) {
      var l = liveRegList(jobs[i]);
      for (var k = 0; k < l.length; k++) c[l[k]] = (c[l[k]] || 0) + 1;
    }
    return c;
  }
  // v8.7.4.11 — '부분 추출 N건' 단일 계산식: 판독 있음 + 품질 컷 미만(확인됨 4/9↓) + general + 마감 전.
  //   홈 링크 라벨과 부분 추출 목록 헤더가 반드시 같은 이 함수 결과를 쓴다(숙자 불일치 0).
  function homePartialCount(jobs, digest, now) {
    var n = 0;
    var nw = now || kstNow();
    var dm = digest || {};
    for (var i = 0; i < (jobs || []).length; i++) {
      var j = jobs[i]; if (!j) continue;
      if (j.track && j.track !== 'general') continue;
      var d = dm[j.id];
      if (!d) continue;
      if ((d[PV_DI.OK] | 0) >= QUALITY_CUT_MIN) continue;
      if (liveDeadlinePast(j, nw, dm)) continue;
      n++;
    }
    return n;
  }

  // =====================================================================
  // v8.7.3 — KST 현재 시각 · 마감 시각 경과 판정 · 짧은 날짜 표기 · 스캔 탭 건수 (순수 헬퍼)
  //   · 목록 3줄 카드(M.D(요일) D-N) · 플래너 마감 지난 공고 자동 숨김 공용
  // =====================================================================
  function kstNow() {
    var d = new Date();
    var utc = d.getTime() + d.getTimezoneOffset() * 60000;
    var k = new Date(utc + 9 * 3600000);
    return { date: k.getFullYear() + '-' + pad2(k.getMonth() + 1) + '-' + pad2(k.getDate()), hm: pad2(k.getHours()) + ':' + pad2(k.getMinutes()) };
  }
  function isDeadlinePast(dateStr, timeStr, now) {
    // 날짜만 있으면 당일 23:59까지 유효 · 시각(HH:MM)이 있으면 그 시각이 지난 순간부터 마감으로 본다.
    var ds = String(dateStr || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ds) || ds.slice(0, 4) === '9999') return false;
    var n = now || kstNow();
    if (ds < n.date) return true;
    if (ds > n.date) return false;
    var tm = String(timeStr || '').trim();
    if (/^\d{1,2}:\d{2}/.test(tm)) {
      var tp = tm.split(':');
      var hm = pad2(Number(tp[0])) + ':' + String(tp[1]).slice(0, 2);
      return hm <= n.hm;
    }
    return false;
  }
  function isDdayTimePast(dateStr, timeStr, now) {
    // v8.7.4.4 — 같은 날(D-DAY) 마감 시각(HH:MM) 경과 판정(홈 기본 목록 · 다가오는 일정 공용 · now 주입 가능).
    //   · 날짜가 오늘이고 HH:MM 시각이 있을 때만 그 시각 이상이면 true(예: 12.29 13:00 마감 → 14:35 현재 true).
    //   · 날짜만 있는 공고(시각 없음)는 당일 23:59까지 유효 → false · 지난 날짜 공고는 기존 정렬·표시를 그대로 둔다(이 함수는 false).
    var ds = String(dateStr || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ds) || ds.slice(0, 4) === '9999') return false;
    var n = now || kstNow();
    if (ds !== n.date) return false;
    var tm = String(timeStr || '').trim();
    if (!/^\d{1,2}:\d{2}/.test(tm)) return false;
    return isDeadlinePast(ds, tm, n);
  }
  function shortDateKo(dateStr) {
    var ds = String(dateStr || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) return '';
    var p = ds.split('-');
    return Number(p[1]) + '.' + p[2] + '(' + weekdayKo(ds) + ')';
  }
  function dotDateKo(dateStr) {
    var ds = String(dateStr || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) return '마감일 미상';
    var p = ds.split('-');
    return p[0] + '. ' + Number(p[1]) + '. ' + Number(p[2]) + '.(' + weekdayKo(ds) + ')';
  }
  function liveScanCounts(jobs, parsedIds, today) {
    var cnt = { all: 0, parsed: 0, due: 0 };
    var pm = {};
    (parsedIds || []).forEach(function (id) { pm[id] = 1; });
    var t = today || todayStr();
    for (var i = 0; i < (jobs || []).length; i++) {
      var j = jobs[i]; if (!j) continue;
      cnt.all++;
      if (pm[j.id]) cnt.parsed++;
      if (!liveIsRolling(j)) {
        var dd = liveDday(j, t);
        if (dd.days != null && dd.days >= 0 && dd.days <= 3) cnt.due++;
      }
    }
    return cnt;
  }

  // =====================================================================
  // v8.7.2 — 면허직 직렬(하위 카테고리) 분류 · 실측 license_fact 데이터 기반 순수 헬퍼
  //   · 내 조건의 '면허직 포함' 토글 아래에서 직렬 칩으로 고른다(1건 이상 있는 직렬만 노출)
  //   · 공고 제목·모집분야·구분 문자열만 사용(외부 요청 0 · 데이터에 없는 직렬을 만들지 않는다)
  // =====================================================================
  // v8.7.4.20 — 판독 '필수 자격증'(다이제스트 LIC_X)도 직렬 판별에 함께 쓴다 → 판독으로 면허직이 된 44건이 '기타 면허'에 뭉치지 않는다.
  //   새 직렬: 수의사 · 방사선사 · 임상(임상병리·임상심리·물리·작업치료) · 체육지도자 · 기록물 · 법무·회계
  var LIC_CAT_ORDER = ['교사', '특수교사', '유치원/보육', '보건/간호', '영양', '사서', '상담', '약사', '사회복지', '의사', '수의사', '방사선사', '임상', '체육지도자', '기록물', '법무·회계', '기타 면허'];
  function licCatText(j) { return String((j && j.job) || '') + ' ' + String((j && j.title) || ''); }
  function licCatContext(j) {
    // '보건.의료' / '보건·의료' 는 병원 공고 대부분에 붙는 광범위 구분이라 직렬 판별에서 뺀다
    return String((j && j.cat) || '').replace(/보건[.·]의료/g, ' ');
  }
  function licCatHasAny(str, words) {
    for (var i = 0; i < words.length; i++) { if (str.indexOf(words[i]) !== -1) return true; }
    return false;
  }
  var LIC_CAT_DOCTOR_WORDS = ['의사', '의무직', '전문의', '진료과장', '촉탁의', '당직의', '전공의', '임상교수', '전임의', '진료교수', '교수요원', '레지던트', '예진의사', '관리의사', '진료의'];
  function licDigestText(j, digest) {
    var dg = digest || (typeof LIVE_PARSED_DIGEST !== 'undefined' ? LIVE_PARSED_DIGEST : null);
    var d = dg && j && j.id ? dg[j.id] : null;
    return d ? String(d[PV_DI.LIC_X] || '') : '';
  }
  function licenseCatOf(j, digest) {
    if (!j) return '';
    var t = licCatText(j), c = licCatContext(j), tc = t + ' ' + c;
    var dt = licDigestText(j, digest);
    // ① 판독 '필수 자격증'이 있는 공고(판독으로 면허직이 된 44건 포함) → 자격증 문구에서 세부 직렬을 먼저 읽는다
    if (dt) {
      if (/수의사/.test(dt)) return '수의사';
      if (/방사선사/.test(dt)) return '방사선사';
      if (/약사|약무/.test(dt)) return '약사';
      if (/사서/.test(dt)) return '사서';
      if (/상담/.test(dt)) return '상담';
      if (/사회복지사/.test(dt)) return '사회복지';
      if (/임상병리|임상심리|정신건강임상|정신건강전문|물리치료|작업치료/.test(dt)) return '임상';
      if (/간호/.test(dt)) return '보건/간호';
      if (/의사\s*면허|의사자격|전문의|의사\s*면허증/.test(dt)) return '의사';
      if (/보육교사|유치원\s*교사/.test(dt)) return '유치원/보육';
      if (/정교사|교원\s*자격|교원자격증|직업능력개발훈련교사/.test(dt)) return '교사';
      if (/기록물/.test(dt)) return '기록물';
      if (/체육지도자|스포츠지도사/.test(dt)) return '체육지도자';
      if (/변호사|회계사|세무사|노무사|변리사|법무사|감정평가사|공인중개사|건축사/.test(dt)) return '법무·회계';
    }
    // ② 판독 자격증이 없거나 위에서 못 가린 공고 → 직무명·제목·구분(cat)에서 직렬을 읽는다(기존 규칙)
    if (tc.indexOf('특수') !== -1) return '특수교사';
    if (tc.indexOf('수의사') !== -1) return '수의사';
    if (t.indexOf('약사') !== -1 || t.indexOf('약무') !== -1 || c.indexOf('약무') !== -1) return '약사';
    if (tc.indexOf('영양') !== -1) return '영양';
    if (tc.indexOf('사서') !== -1) return '사서';
    if (tc.indexOf('상담') !== -1) return '상담';
    if (tc.indexOf('사회복지') !== -1) return '사회복지';
    if (tc.indexOf('방사선사') !== -1) return '방사선사';
    if (/임상병리|임상심리|정신건강임상|정신건강전문|물리치료|작업치료/.test(tc)) return '임상';
    if (t.indexOf('간호') !== -1 || t.indexOf('보건교사') !== -1 || c.indexOf('보건교사') !== -1 || t.indexOf('보건직') !== -1 || t.indexOf('보건관리') !== -1 || t.indexOf('보건의료') !== -1) return '보건/간호';
    if (licCatHasAny(t, LIC_CAT_DOCTOR_WORDS) || c.indexOf('의사직') !== -1 || c.indexOf('진료과장') !== -1) return '의사';
    if (tc.indexOf('유치원') !== -1 || tc.indexOf('보육') !== -1 || tc.indexOf('에듀케어') !== -1 || tc.indexOf('어린이집') !== -1) return '유치원/보육';
    if (tc.indexOf('체육지도자') !== -1 || tc.indexOf('스포츠지도사') !== -1) return '체육지도자';
    if (tc.indexOf('기록물') !== -1) return '기록물';
    return j.rule === 'teacher' ? '교사' : '기타 면허';
  }
  function licenseCatCounts(jobs) {
    return liveCountBy(jobs || [], licenseCatOf);
  }
  function licenseCatList(jobs) {
    // 실측 데이터에 1건 이상 있는 직렬만(0건 빈 칩 금지) · LIC_CAT_ORDER 순서 고정
    var cnt = licenseCatCounts(jobs), out = [];
    for (var i = 0; i < LIC_CAT_ORDER.length; i++) {
      var k = LIC_CAT_ORDER[i];
      if ((cnt[k] || 0) > 0) out.push({ key: k, count: cnt[k] });
    }
    return out;
  }
  function sanitizeLicenseCats(arr) {
    var out = [];
    if (!Array.isArray(arr)) return out;
    for (var i = 0; i < arr.length; i++) {
      if (LIC_CAT_ORDER.indexOf(arr[i]) !== -1 && out.indexOf(arr[i]) === -1) out.push(arr[i]);
    }
    return out;
  }
  // v8.7.4.15 — 선택 직렬(licenseCats)만 담은 면허직 풀(빈 배열 = 전체 면허직).
  //   집중 피드 헤더 건수·출처/지역 필터 건수가 모두 이 풀을 쓴다(전체 708 숫자제거).
  function licensePoolForCats(cats, pool) {
    var cs = sanitizeLicenseCats(cats || []);
    var src = pool || LIVE_LICENSE || [];
    if (!cs.length) return src;
    var out = [];
    for (var i = 0; i < src.length; i++) if (cs.indexOf(licenseCatOf(src[i])) !== -1) out.push(src[i]);
    return out;
  }

  // =====================================================================
  // v8.6.1 — 자격증 검색 순수 헬퍼 (공백 무시 · 한글 초성 · 전문면허 분리 · 직접 추가 이름 정리)
  // =====================================================================
  var CHOSEONG_LIST = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  function licChoseong(s) {
    var str = String(s || '');
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code >= 0xac00 && code <= 0xd7a3) {
        out += CHOSEONG_LIST.charAt(Math.floor((code - 0xac00) / 588));
      } else if (code >= 0x3131 && code <= 0x314e) {
        out += str.charAt(i);
      }
    }
    return out;
  }
  function certQueryIsChoseong(q) {
    // 검색어(공백·가운뎃점·하이픈 제거)가 한글 자음(초성)만으로 이루어졌는지
    var s = String(q || '').replace(/[\s·\-]+/g, '');
    return !!s && /^[\u3131-\u314e]+$/.test(s);
  }
  function certSearchList(certs, q, opts) {
    // 일반 자격증 목록 검색 — 공백 무시(licNorm) · 초성(ㅅㅁㅂㅎ → 식물보호) · 별칭 · 전문면허 그룹 절대 제외
    opts = opts || {};
    var limit = opts.limit || 40;
    var nq = licNorm(q);
    if (!nq) return [];
    var choseong = certQueryIsChoseong(q);
    var jq = String(q || '').replace(/[\s·\-]+/g, '');
    var starts = [], contains = [], viaAlias = [];
    for (var i = 0; i < (certs || []).length; i++) {
      var c = certs[i];
      if (!c || !c.name) continue;
      if (c.group === '전문면허') continue;   // v8.2 전문면허직 분리 원칙 유지
      var n = licNorm(c.name);
      var hit = false;
      if (choseong) {
        if (licChoseong(c.name).indexOf(jq) !== -1) { starts.push(c); hit = true; }
      } else if (n.indexOf(nq) === 0) { starts.push(c); hit = true; }
      else if (n.indexOf(nq) !== -1) { contains.push(c); hit = true; }
      if (hit) continue;
      var al = c.aliases || [];
      for (var j = 0; j < al.length; j++) {
        var ah = choseong ? licChoseong(al[j]).indexOf(jq) !== -1 : licNorm(al[j]).indexOf(nq) !== -1;
        if (ah) { viaAlias.push(c); break; }
      }
    }
    return starts.concat(contains).concat(viaAlias).slice(0, limit);
  }
  function certIsProLike(q, certs) {
    // 검색어가 전문면허 명칭과 겹치면(정확 일치 또는 포함) 검색·직접 추가 모두 허용하지 않는다.
    var nq = licNorm(q);
    if (!nq) return false;
    for (var i = 0; i < (certs || []).length; i++) {
      var c = certs[i];
      if (!c || c.group !== '전문면허') continue;
      var n = licNorm(c.name);
      if (n.indexOf(nq) !== -1 || nq.indexOf(n) !== -1) return true;
    }
    return false;
  }
  function cleanCustomCertName(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  // =====================================================================
  // v8.7.4.12 — 관심 기관(기관 단위 찜) 순수 코어
  //   · 공고 1건 찜(관심 공고)과 별개로, 기관 자체를 찜해 두고 조건과 상관없이 그 기관 공고를 모아 본다.
  // =====================================================================
  function orgNorm(s) {
    // 기관명 비교용 정규화 — 공백·법인격 표기((주)·(재)·주식회사·재단법인 등)·대소문자 차이 무시
    return String(s == null ? '' : s)
      .replace(/[（(]\s*(?:주|사|유|재)\s*[)）]/g, '')
      .replace(/㈜|㈲|주식회사|유한회사|재단법인|사단법인/g, '')
      .replace(/[\s\u00a0]+/g, '')
      .toLowerCase();
  }
  function followedOrgSanitize(arr) {
    // 저장된 관심 기관 목록 방어 — 문자열만 · 공백 정리 · 빈 값/중복(정규화 기준) 제거 · 최대 100곳
    var out = [], seen = {};
    if (!Array.isArray(arr)) return out;
    for (var i = 0; i < arr.length && out.length < 100; i++) {
      if (typeof arr[i] !== 'string') continue;
      var name = arr[i].replace(/\s+/g, ' ').trim().slice(0, 120);
      var n = orgNorm(name);
      if (!n || seen[n]) continue;
      seen[n] = 1;
      out.push(name);
    }
    return out;
  }
  function orgCatalog(jobs, opts) {
    // 데이터셋의 활성(마감 전) 공고가 있는 기관 목록 — 정규화 기관명으로 묶고 가장 많이 쓰인 표기를 대표 이름으로
    opts = opts || {};
    var now = opts.now || null;
    var digest = opts.digest || null;
    var map = {}, order = [];
    for (var i = 0; i < (jobs || []).length; i++) {
      var j = jobs[i];
      if (!j || !j.org) continue;
      if (now && liveDeadlinePast(j, now, digest || {})) continue;
      var n = orgNorm(j.org);
      if (!n) continue;
      if (!map[n]) { map[n] = { norm: n, count: 0, names: {}, variants: [] }; order.push(n); }
      var e = map[n];
      e.count++;
      var disp = String(j.org).replace(/\s+/g, ' ').trim();
      if (!e.names[disp]) { e.names[disp] = 0; e.variants.push(disp); }
      e.names[disp]++;
    }
    var out = [];
    for (var k = 0; k < order.length; k++) {
      var it = map[order[k]];
      var best = it.variants[0], bestC = -1;
      for (var v = 0; v < it.variants.length; v++) {
        var c = it.names[it.variants[v]];
        if (c > bestC || (c === bestC && it.variants[v].length < best.length)) { best = it.variants[v]; bestC = c; }
      }
      out.push({ name: best, norm: it.norm, count: it.count });
    }
    out.sort(function (a, b) { return (b.count - a.count) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
    return out;
  }
  function orgSearchCatalog(catalog, q, opts) {
    // 관심 기관 검색 — 공백 무시 부분 일치 + 한글 초성(ㅎㄱㄷㄹㄱㅅ → 한국도로공사)
    opts = opts || {};
    var limit = opts.limit || 30;
    var nq = licNorm(q);
    if (!nq) return [];
    var choseong = certQueryIsChoseong(q);
    var jq = String(q || '').replace(/[\s·\-]+/g, '');
    var starts = [], contains = [];
    for (var i = 0; i < (catalog || []).length; i++) {
      var o = catalog[i];
      if (!o || !o.name) continue;
      var n = licNorm(o.name);
      if (choseong) {
        if (licChoseong(o.name).indexOf(jq) !== -1) starts.push(o);
      } else if (n.indexOf(nq) === 0) starts.push(o);
      else if (n.indexOf(nq) !== -1) contains.push(o);
    }
    return starts.concat(contains).slice(0, limit);
  }
  function followedActiveJobs(jobs, followed, opts) {
    // 찜한 기관의 마감 전 공고 전부(일반 + 교사·면허직 · 내 조건 판정과 무관) — 마감 임박순
    opts = opts || {};
    var now = opts.now || null;
    var digest = opts.digest || null;
    var list = followedOrgSanitize(followed);
    var set = {}, i;
    for (i = 0; i < list.length; i++) set[orgNorm(list[i])] = 1;
    var out = [];
    if (!list.length) return out;
    for (i = 0; i < (jobs || []).length; i++) {
      var j = jobs[i];
      if (!j || !set[orgNorm(j.org)]) continue;
      if (now && liveDeadlinePast(j, now, digest || {})) continue;
      out.push(j);
    }
    out.sort(liveCompare);
    return out;
  }
  function followedGapHint(j, digest, profile) {
    // 관심 기관 보기 카드의 1줄 조건 안내 — 기존 판정(pvVerdict) 결과만 그대로 재사용한다(요건 날조 0)
    if (!j) return '';
    if (!profile) return '내 조건 입력 전 — 원문에서 요건 확인';
    var d = (digest && j.id) ? digest[j.id] : null;
    if (!d) return '첨부공고문 판독 전 — 요건은 원문에서 확인';
    var v = pvVerdict(pvDigestReq(d, j), profile);
    if (!v) return '';
    if (v.status === PV_AVAIL) return '';
    return v.core || '';
  }

  // =====================================================================
  // v8.7.4.14 — 첫 진입 접근성(토스식 온보딩) 순수 코어
  // =====================================================================
  var BADGE_TIPS = {
    avail: '필수 조건을 모두 통과했어요! 마감 전 바로 확인해 보세요.',
    check: '공고문에 직접 확인해야 할 애매한 조건이 있어요.',
    fail: '현재 입력한 조건과 맞지 않는 필수 항목이 있어요.'
  };
  function badgeTipText(kind) { return BADGE_TIPS[kind] || ''; }
  // '내 조건 1분 입력'을 끝냈다고 볼 핵심 조건 — 나이·학력·지역 중 하나라도 입력했으면 true
  function coreConditionsSet(p) {
    if (!p) return false;
    var regs = sanitizeRegionList(p.regions);
    if (!regs.length && p.region && REGION_OPTIONS.indexOf(p.region) !== -1) regs = [p.region];
    return (p.age !== null && p.age !== undefined && p.age !== '') || !!p.education || regs.length > 0;
  }
  // 3단계 진행 바 상태 — s1 조건 입력 / s2 맞는 공고 확인(결과 봄) / s3 마감 저장(관심·지원 저장)
  function firstGuideState(profile, guide, ctx) {
    var g = guide || {}, c = ctx || {};
    var s1 = coreConditionsSet(profile);
    var s2 = !!(g.s2 || c.resultsViewed);
    var s3 = !!(g.s3 || c.hasSaved);
    var dismissed = !!g.dismissed;
    var active = !s1 ? 1 : (!s2 ? 2 : (!s3 ? 3 : 0));
    // 조건 미완료 상태에서만 홈 상단 노출 — 1·2단계 완료 또는 닫기(×) 시 자동 숨김
    var visible = !dismissed && !(s1 && s2);
    return { s1: s1, s2: s2, s3: s3, active: active, visible: visible, dismissed: dismissed };
  }
  // 0건 원탭 출구 — 지금 사용자를 막고 있는 요인에 해당하는 버튼만 고른다
  function zeroEscapePlan(profile, filters) {
    var st = filters || {}, p = profile || {}, out = [];
    if (st.q) out.push({ key: 'q', label: '검색어 지우기' });
    if (st.src && st.src !== 'all') out.push({ key: 'src', label: '출처 전체 보기' });
    if (st.dday && st.dday !== 'all') out.push({ key: 'dday', label: '마감 필터 해제' });
    if (st.reg && st.reg !== 'all') out.push({ key: 'reg', label: '지역 필터 해제' });
    var regs = sanitizeRegionList(p.regions);
    if (!regs.length && p.region) regs = [p.region];
    if (regs.length && !p.region_flexible) out.push({ key: 'widen', label: '희망 지역 넓히기' });
    if ((p.employment_allowed || []).length) out.push({ key: 'emp', label: '고용형태 추가' });
    if (!out.length) out.push({ key: 'profile', label: '내 조건 수정' });
    return out;
  }

  var Core = {
    AVAILABLE: AVAILABLE, CONDITIONAL: CONDITIONAL, REJECT: REJECT, HOLD: HOLD,
    licChoseong: licChoseong, certQueryIsChoseong: certQueryIsChoseong, certSearchList: certSearchList,
    certIsProLike: certIsProLike, cleanCustomCertName: cleanCustomCertName,
    specupCompute: specupCompute,
    specupLivePool: specupLivePool, specupLiveCompute: specupLiveCompute,
    LICENSE_GUARD_MESSAGE: LICENSE_GUARD_MESSAGE, EDU_ORDER: EDU_ORDER, EDUS: EDUS,
    REGION_OPTIONS: REGION_OPTIONS, EMP_FAMILIES: EMP_FAMILIES,
    sanitizeRegionList: sanitizeRegionList, profileRegions: profileRegions, profileRegionLabel: profileRegionLabel,
    liveRegList: liveRegList, liveRegOf: liveRegOf, liveRegCounts: liveRegCounts, homePartialCount: homePartialCount,
    verdictTone: verdictTone, verdictShort: verdictShort,
    eduRank: eduRank, licNorm: licNorm, licenseMatch: licenseMatch, judgeUnit: judgeUnit,
    cleanLicenseLabel: cleanLicenseLabel, easyReason: easyReason, easyShortLabel: easyShortLabel, easySummaryHtml: easySummaryHtml,
    isSpecialCertName: isSpecialCertName, naraMatchTerms: naraMatchTerms,
    todayStr: todayStr, dayDiff: dayDiff, addDaysStr: addDaysStr, fmtDateKo: fmtDateKo, weekdayKo: weekdayKo,
    ddayInfo: ddayInfo, icsEscape: icsEscape, foldLine: foldLine, buildICS: buildICS,
    buildFeedbackReport: buildFeedbackReport,
    PRO_DASH: PRO_DASH, PRO_DASH_ARIA: PRO_DASH_ARIA, PRO_DASH_NOTE: PRO_DASH_NOTE,
    PRO_NOTE_LEAD: PRO_NOTE_LEAD, PRO_LINK_LABEL: PRO_LINK_LABEL, isProUnit: isProUnit,
    WC_DASH_ARIA: WC_DASH_ARIA, WC_HEAD_NOTE: WC_HEAD_NOTE, cleanWcBullet: cleanWcBullet,
    cleanWcText: cleanWcText, WC_LABEL_WORDS: WC_LABEL_WORDS, applyEmailOf: applyEmailOf,
    onboardingProfile: onboardingProfile, onboardingReady: onboardingReady,
    ONBOARDING_REGION_ALL: ONBOARDING_REGION_ALL, ONBOARDING_CERT_CHIPS: ONBOARDING_CERT_CHIPS, ONBOARDING_EMPLOYMENT: ONBOARDING_EMPLOYMENT,
    LIVE_SOURCES: LIVE_SOURCES, LIVE_RULES: LIVE_RULES, LIVE_PAGE_SIZE: LIVE_PAGE_SIZE,
    inferEmp: inferEmp, liveEmpOf: liveEmpOf, EMP_INFER_BASIS: EMP_INFER_BASIS,
    fmtNum: fmtNum, decodeLive: decodeLive, liveIsRolling: liveIsRolling, liveDday: liveDday,
    liveCompare: liveCompare, liveFilterJobs: liveFilterJobs, liveCountBy: liveCountBy, liveInterleaveByRule: liveInterleaveByRule,
    kstNow: kstNow, isDeadlinePast: isDeadlinePast, isDdayTimePast: isDdayTimePast, shortDateKo: shortDateKo, dotDateKo: dotDateKo, liveScanCounts: liveScanCounts,
    LIC_CAT_ORDER: LIC_CAT_ORDER, licenseCatOf: licenseCatOf, licenseCatCounts: licenseCatCounts, licenseCatList: licenseCatList, sanitizeLicenseCats: sanitizeLicenseCats, licensePoolForCats: licensePoolForCats,
    JOB_FIELDS: JOB_FIELDS, FIELD_TILE: FIELD_TILE, jobFieldOf: jobFieldOf, jobFieldTile: jobFieldTile,
    sanitizeFeedMode: sanitizeFeedMode, filterJobsByField: filterJobsByField, prettyUnitName: prettyUnitName,
    pvSeniorInfo: pvSeniorInfo, pvSeniorLabel: pvSeniorLabel,
    PARSED_FIELD_ORDER: PARSED_FIELD_ORDER, PARSED_STATUS: PARSED_STATUS, parsedFields: parsedFields, parsedSummary: parsedSummary,
    PARSED_CHUNK_VERSION: PARSED_CHUNK_VERSION, PARSED_CHUNK_PREFIX: PARSED_CHUNK_PREFIX,
    parsedChunkFileName: parsedChunkFileName, parsedIndexMap: parsedIndexMap,
    decodeParsedRecord: decodeParsedRecord, decodeParsedChunk: decodeParsedChunk,
    QUALITY_CUT_MIN: QUALITY_CUT_MIN, TIER_STATED: TIER_STATED, TIER_NORESTRICT: TIER_NORESTRICT, TIER_DIRECT: TIER_DIRECT,
    PV_AVAIL: PV_AVAIL, PV_CHECK: PV_CHECK, PV_FAIL: PV_FAIL, PV_LABEL: PV_LABEL, PV_DI: PV_DI,
    parsedRecordUnclean: parsedRecordUnclean, parsedFieldTier: parsedFieldTier, parsedFieldNote: parsedFieldNote,
    parsedConfirmedCount: parsedConfirmedCount, parsedQualityPass: parsedQualityPass,
    pvDigestReq: pvDigestReq, pvRecordReq: pvRecordReq, pvVerdict: pvVerdict, pvFactLine: pvFactLine,
    pvStrictMissing: pvStrictMissing, PV_MISSING_LABEL: PV_MISSING_LABEL, isBlankProfile: isBlankProfile,
    pvEduItem: pvEduItem, pvExpItem: pvExpItem, pvExpItemResolved: pvExpItemResolved, pvLicItemsResult: pvLicItemsResult, pvLicenseHeld: pvLicenseHeld, pvRegionCheck: pvRegionCheck, pvChecks: pvChecks,
    pvSplit: pvSplit, pvProvsIn: pvProvsIn, pvEduRank: pvEduRank,
    pvCityTokenAt: pvCityTokenAt, pvProvTokenAt: pvProvTokenAt, pvRegionProvs: pvRegionProvs, pvLicUniqItems: pvLicUniqItems,
    pvSpecialHintTokens: pvSpecialHintTokens, pvAgeHintParse: pvAgeHintParse, pvAgeLabelOf: pvAgeLabelOf, pvAgeHintCheck: pvAgeHintCheck, pvYouthCheck: pvYouthCheck,
    pvVeteranYouthCtx: pvVeteranYouthCtx, pvYouthInternReq: pvYouthInternReq, pvVeteranExtExcluded: pvVeteranExtExcluded, PV_VETERAN_YOUTH_WHY: PV_VETERAN_YOUTH_WHY,
    PV_MILITARY_OPTS: PV_MILITARY_OPTS, PV_MILITARY_EXT: PV_MILITARY_EXT, pvMilitaryLabel: pvMilitaryLabel, pvMilitaryServiceOf: pvMilitaryServiceOf, pvMilitaryExt: pvMilitaryExt, pvMilitaryCap: pvMilitaryCap,
    emptyProfile: emptyProfile, sanitizeProfile: sanitizeProfile, profileSummary: profileSummary, pvMineText: pvMineText,
    pvTitleTrackCheck: pvTitleTrackCheck, pvEmpCheck: pvEmpCheck, empBucketsOf: empBucketsOf,
    liveDeadlineTime: liveDeadlineTime, liveDdayTimePast: liveDdayTimePast, liveDeadlinePast: liveDeadlinePast, pvProfileSig: pvProfileSig,
    orgNorm: orgNorm, followedOrgSanitize: followedOrgSanitize, orgCatalog: orgCatalog, orgSearchCatalog: orgSearchCatalog,
    followedActiveJobs: followedActiveJobs, followedGapHint: followedGapHint,
    badgeTipText: badgeTipText, BADGE_TIPS: BADGE_TIPS, coreConditionsSet: coreConditionsSet,
    firstGuideState: firstGuideState, zeroEscapePlan: zeroEscapePlan
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  if (!DATA || typeof document === 'undefined') return;

  // =====================================================================
  // 2. 앱 (브라우저)
  // =====================================================================
  var META = DATA.meta;
  var PRESETS = DATA.profiles.presets;
  var CERTS = DATA.certificates || [];
  // 일반 자격증 목록(v8.2): '전문면허' 그룹(의사·약사·간호사·변호사 등)은 자격증 검색 선택 목록·스펙업 추천에서 완전히 제외한다.
  var GENERAL_CERTS = CERTS.filter(function (c) { return c && c.name && c.group !== '전문면허'; });
  var POSTINGS = DATA.postings || [];
  var UNITS = [];
  var UNIT_BY_KEY = {};
  var POSTING_BY_ID = {};
  POSTINGS.forEach(function (p) {
    POSTING_BY_ID[p.id] = p;
    p.units.forEach(function (u) {
      u.pid = p.id;
      var rec = { posting: p, unit: u };
      UNITS.push(rec);
      UNIT_BY_KEY[u.key] = rec;
    });
  });

  // 교육청·학교 공고 데이터 (나라일터 실측 2026-12-25 · 목록 매칭만 · 판정 없음)
  var SPECIAL = DATA.special_edu || { meta: {}, postings: [] };
  var SP_META = SPECIAL.meta || {};
  var SP_POSTINGS = SPECIAL.postings || [];
  function specialSelectedCerts(p) {
    return ((p && p.licenses) || []).filter(isSpecialCertName);
  }

  // v8.6 — 실시간 공식 OpenAPI 목록(active_jobs.json → live_jobs.js)
  //   v8.7 분리: live_jobs.js = 목록 + parsed_index(청크별 key) · 판독 상세는 live_parsed_N.js (볼 때만 지연 로드)
  var LIVE_DATA = decodeLive(global.NEXTJOB_LIVE || null);
  var LIVE_META = LIVE_DATA.meta || {};
  var LIVE_JOBS = LIVE_DATA.jobs || [];
  var LIVE_COUNTS = LIVE_META.counts || {};
  var LIVE_PARSED_INDEX = LIVE_DATA.parsedIndex || [];
  var LIVE_PARSED_DIGEST = LIVE_DATA.parsedDigest || {};   // v8.7.3 id → [원문 확인 필요 필드 수, 짧은 급여]
  var LIVE_PARSED_CHUNK_OF = parsedIndexMap(LIVE_PARSED_INDEX);   // id → 청크 인덱스
  var LIVE_PARSED = {};                                          // 지연 로드로 디코드된 판독 레코드 캐시(id → 레코드)
  var LIVE_PARSED_LOAD = {};                                     // 청크 인덱스 → 'loading' | 'loaded' | 'error'
  var LIVE_PARSED_WAIT = {};                                     // 청크 인덱스 → 로드 대기 콜백 배열
  var LIVE_PARSED_META = LIVE_META.parsed || {};
  var LIVE_BY_ID = {};
  var LIVE_GENERAL = [];
  var LIVE_LICENSE = [];
  (function () {
    for (var i = 0; i < LIVE_JOBS.length; i++) {
      LIVE_BY_ID[LIVE_JOBS[i].id] = LIVE_JOBS[i];
      if (LIVE_JOBS[i].track === 'license_fact') LIVE_LICENSE.push(LIVE_JOBS[i]);
      else if (LIVE_JOBS[i].track === 'general') LIVE_GENERAL.push(LIVE_JOBS[i]);
    }
  })();
  function liveNumOr(n, fallback) { return (typeof n === 'number' && isFinite(n)) ? n : (fallback || 0); }
  var LIVE_N = {
    total: liveNumOr(LIVE_COUNTS.total, LIVE_JOBS.length),
    general: liveNumOr(LIVE_COUNTS.general, LIVE_GENERAL.length),
    license: liveNumOr(LIVE_COUNTS.license_fact, LIVE_LICENSE.length),
    teacher: liveNumOr(LIVE_COUNTS.teacher, 0),
    pro: liveNumOr(LIVE_COUNTS.pro_license, 0),
    parsed: liveNumOr(LIVE_META.parsed ? LIVE_META.parsed.jobs : 0, Object.keys(LIVE_PARSED_CHUNK_OF).length),
    snapshot: LIVE_META.snapshot_label || '2026-12-28 06:09 수집'
  };
  function hasParsedDetail(id) {
    // 카드 배지 판단 — 레코드가 이미 디코드됐거나 판독 인덱스(parsed_index)에 있으면 판독 완료
    return !!LIVE_PARSED[id] || Object.prototype.hasOwnProperty.call(LIVE_PARSED_CHUNK_OF, id);
  }
  function liveParsedScriptBase() {
    // live_jobs.js 와 같은 폴더에서 청크를 찾는다(GitHub Pages data/ · flat 루트 · file:// 모두 동일 규칙) + 같은 ?v= 쿼리 재사용
    try {
      var ss = document.getElementsByTagName('script');
      for (var i = 0; i < ss.length; i++) {
        var src = ss[i].getAttribute('src') || '';
        var m = src.match(/^(.*?)live_jobs\.js(\?[^#]*)?$/);
        if (m) return { base: m[1] || '', query: m[2] || '' };
      }
    } catch (e) { /* noop */ }
    return { base: 'data/', query: '' };
  }
  function loadParsedChunk(ci, cb) {
    // 판독 상세 청크 1개를 <script> 로 지연 로드 → LIVE_PARSED 캐시에 디코드해 담는다
    if (LIVE_PARSED_LOAD[ci] === 'loaded') { if (cb) cb(true); return; }
    if (LIVE_PARSED_WAIT[ci]) { LIVE_PARSED_WAIT[ci].push(cb); return; }
    if (LIVE_PARSED_LOAD[ci] === 'error') { if (cb) cb(false); return; }
    LIVE_PARSED_LOAD[ci] = 'loading';
    LIVE_PARSED_WAIT[ci] = cb ? [cb] : [];
    function finish(ok) {
      LIVE_PARSED_LOAD[ci] = ok ? 'loaded' : 'error';
      if (ok) {
        var store = global.NEXTJOB_LIVE_PARSED_CHUNKS || {};
        var recs = decodeParsedChunk(store[String(ci + 1)]);
        for (var k in recs) { if (Object.prototype.hasOwnProperty.call(recs, k)) LIVE_PARSED[k] = recs[k]; }
      }
      var waits = LIVE_PARSED_WAIT[ci] || [];
      LIVE_PARSED_WAIT[ci] = null;
      for (var i = 0; i < waits.length; i++) { try { if (waits[i]) waits[i](ok); } catch (e) { /* noop */ } }
    }
    if (!document || !document.createElement) { finish(false); return; }
    var info = liveParsedScriptBase();
    var sc = document.createElement('script');
    sc.src = info.base + parsedChunkFileName(ci) + info.query;
    sc.async = true;
    sc.setAttribute('data-parsed-chunk', String(ci + 1));
    sc.onload = function () { finish(true); };
    sc.onerror = function () { finish(false); };
    (document.head || document.documentElement).appendChild(sc);
  }

  var LS = {
    PROFILE: 'njbeta.profile.v1',
    SETTINGS: 'njbeta.settings.v1',
    UNIT_PREFIX: 'njbeta.unit.',
    FEEDBACK_MEMO: 'njbeta.feedback.memo',
    SPLASH_SESSION: 'njbeta.splashSeen',
    ONBOARD: 'njbeta.onboarding.v1',
    PRO_LICENSE: 'njbeta.showProLicense.v1',   // v8.2 전문면허직 포함(43공고 판정 피드 — v8.7.2부터 '면허직 포함' 토글에 묶임)
    LICENSE_FACT: 'njbeta.showLicenseFact.v1', // v8.6 교사·면허직 포함 — v8.7.2부터 내 조건 맨 위 '면허직 포함' 통합 토글
    LICENSE_CATS: 'njbeta.licenseCats.v1',     // v8.7.2 면허직 직렬 선택(다중 · 빈 배열 = 전체)
    LIVE_LIKE: 'njbeta.live.like.v1',          // v8.7.3 실시간 공고 ☆ 관심(플래너 · 내 공고 연동)
    LIVE_APPLIED: 'njbeta.live.applied.v1',    // v8.7.4.11 실시간 공고 ✓ 지원(관심↔지원 이동)
    FOLLOWED_ORGS: 'njbeta.followed_orgs.v1',  // v8.7.4.12 관심 기관(기관 단위 찜) — 정규화 기관명 배열 · 공고 1건 찜(njbeta.live.like.v1)과 분리
    FIRST_GUIDE: 'njbeta.firstGuide.v1',       // v8.7.4.14 첫 진입 안내(1분 CTA 카드 · 3단계 진행 바) 상태 {s2, s3, dismissed}
    BADGE_TIPS: 'njbeta.badgeTips.v1',         // v8.7.4.14 판정 배지 첫 탭 1줄 툴팁을 이미 본 배지 종류 {avail, check, fail}
    LIC_RESET_V16: 'njbeta.licResetV87416',    // v8.7.4.16 한 번만 — 예전 테스트로 남은 면허직 기본값(교사 선택 등)을 기본값으로 되돌리는 가드
    FONT_SCALE: 'njbeta.fontScale.v1',         // v8.7.4.17 글씨 크기 3단계('sm' | 'md' | 'lg') — 화면 표시 설정(조건 아님 · 조건 비우기와 무관)
    FEED_MODE: 'njbeta.feedMode.v1'            // v8.7.4.20 홈 보기 모드: 'match' 맞춤 조건(기본) | 'all' 전체 공고
  };
  // v8.7.4.20 — 홈 2모드 토글 저장/불러오기 (기본 'match' = 조건 미달 숨김 · 기존 동작)
  function loadFeedMode() { return sanitizeFeedMode(lsGet(LS.FEED_MODE)); }
  function saveFeedMode(mode) { return lsSet(LS.FEED_MODE, sanitizeFeedMode(mode)); }
  // v8.7.4.14 — 첫 진입 안내 · 배지 툴팁 상태 로드/저장
  function loadFirstGuide() {
    try {
      var raw = lsGet(LS.FIRST_GUIDE);
      if (!raw) return { s2: 0, s3: 0, dismissed: 0 };
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return { s2: 0, s3: 0, dismissed: 0 };
      return { s2: o.s2 ? 1 : 0, s3: o.s3 ? 1 : 0, dismissed: o.dismissed ? 1 : 0 };
    } catch (e) { return { s2: 0, s3: 0, dismissed: 0 }; }
  }
  function saveFirstGuide() { lsSet(LS.FIRST_GUIDE, JSON.stringify(state.firstGuide || { s2: 0, s3: 0, dismissed: 0 })); }
  function loadBadgeTips() {
    try {
      var raw = lsGet(LS.BADGE_TIPS);
      if (!raw) return {};
      var o = JSON.parse(raw), out = {};
      if (o && typeof o === 'object') {
        if (o.avail) out.avail = 1;
        if (o.check) out.check = 1;
        if (o.fail) out.fail = 1;
      }
      return out;
    } catch (e) { return {}; }
  }
  function saveBadgeTips() { lsSet(LS.BADGE_TIPS, JSON.stringify(state.badgeTips || {})); }
  function loadFollowedOrgs() {
    try {
      var raw = lsGet(LS.FOLLOWED_ORGS);
      if (!raw) return [];
      return followedOrgSanitize(JSON.parse(raw));
    } catch (e) { return []; }
  }
  function saveFollowedOrgs() { lsSet(LS.FOLLOWED_ORGS, JSON.stringify(state.followedOrgs || [])); }
  function loadLiveLikes() {
    try {
      var raw = lsGet(LS.LIVE_LIKE);
      if (!raw) return {};
      var o = JSON.parse(raw), out = {};
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k) && o[k]) out[k] = String(o[k]);
      }
      return out;
    } catch (e) { return {}; }
  }
  function saveLiveLikes() { lsSet(LS.LIVE_LIKE, JSON.stringify(state.liveLikes || {})); }
  function isLiveLiked(id) { return !!(state.liveLikes && state.liveLikes[id]); }
  // v8.7.4.11 — 실시간 공고 '지원' 상태(내 공고 관심↔지원 이동 · 한 공고는 관심 또는 지원 중 하나)
  function loadLiveApplied() {
    try {
      var raw = lsGet(LS.LIVE_APPLIED);
      if (!raw) return {};
      var o = JSON.parse(raw), out = {};
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k) && o[k]) out[k] = String(o[k]);
      }
      return out;
    } catch (e) { return {}; }
  }
  function saveLiveApplied() { lsSet(LS.LIVE_APPLIED, JSON.stringify(state.liveApplied || {})); }
  function isLiveApplied(id) { return !!(state.liveApplied && state.liveApplied[id]); }
  function liveMarkOf(id) { return isLiveApplied(id) ? 'applied' : (isLiveLiked(id) ? 'saved' : null); }
  function liveMarkedCount() {
    var n = 0, id;
    for (id in (state.liveLikes || {})) if (Object.prototype.hasOwnProperty.call(state.liveLikes, id) && state.liveLikes[id]) n++;
    for (id in (state.liveApplied || {})) if (Object.prototype.hasOwnProperty.call(state.liveApplied, id) && state.liveApplied[id] && !isLiveLiked(id)) n++;
    return n;
  }
  // 실시간 공고 상태 지정: 'saved'(관심) | 'applied'(지원) | null(해제). 한 상태만 유지하고 둘 다 저장한다.
  function setLiveMark(id, mark) {
    if (!id || !LIVE_BY_ID[id]) return;
    if (mark === 'applied') {
      delete state.liveLikes[id];
      state.liveApplied[id] = new Date().toISOString();
    } else if (mark === 'saved') {
      delete state.liveApplied[id];
      state.liveLikes[id] = new Date().toISOString();
    } else {
      delete state.liveApplied[id];
      delete state.liveLikes[id];
    }
    saveLiveLikes(); saveLiveApplied();
  }
  function loadLicenseCats() {
    try {
      var raw = lsGet(LS.LICENSE_CATS);
      if (!raw) return [];
      return sanitizeLicenseCats(JSON.parse(raw));
    } catch (e) { return []; }
  }
  function saveLicenseCats() { lsSet(LS.LICENSE_CATS, JSON.stringify(state.licenseCats || [])); }
  // v8.7.4.17 — 글씨 크기 3단계: 'sm'(작게 0.92) | 'md'(보통 1.00) | 'lg'(크게 1.14) · 기본 'md'
  //   html[data-fs] 속성으로 styles.css 의 --fs 배율을 바꾼다(모든 px 폰트 크기가 calc(Npx * var(--fs)) 로 계산됨).
  var FONT_SCALES = ['sm', 'md', 'lg'];
  var FONT_SCALE_LABELS = { sm: '작게', md: '보통', lg: '크게' };
  function sanitizeFontScale(v) { return (v === 'sm' || v === 'lg' || v === 'md') ? v : 'md'; }
  function loadFontScale() { return sanitizeFontScale(lsGet(LS.FONT_SCALE)); }
  function applyFontScale(scale) {
    var s = sanitizeFontScale(scale);
    try { if (document && document.documentElement && document.documentElement.setAttribute) document.documentElement.setAttribute('data-fs', s); } catch (e) { /* noop */ }
    return s;
  }
  function saveFontScale(scale) { return lsSet(LS.FONT_SCALE, sanitizeFontScale(scale)); }
  function setFontScale(scale) {
    state.fontScale = applyFontScale(scale);
    saveFontScale(state.fontScale);
    return state.fontScale;
  }

  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsRemove(k) { try { global.localStorage.removeItem(k); return true; } catch (e) { return false; } }
  function ssGet(k) { try { return global.sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { global.sessionStorage.setItem(k, v); } catch (e) { /* noop */ } }

  // v8.7.4.16 — 한 번만: 예전 테스트로 남은 면허직 기본값(면허직 포함 ON · 직렬 '교사' 선택 등)을 기본값(OFF · 빈 선택)으로 되돌린다.
  //   가드 키(njbeta.licResetV87416)가 생기면 다시는 건드리지 않으므로, 이후 사용자가 직접 켜고 고른 값은 새로고침해도 그대로 유지된다.
  function migrateLicenseDefaultsOnce() {
    if (lsGet(LS.LIC_RESET_V16)) return;
    lsSet(LS.LICENSE_FACT, '0');
    lsSet(LS.PRO_LICENSE, '0');
    lsSet(LS.LICENSE_CATS, '[]');
    lsSet(LS.LIC_RESET_V16, '1');
  }

  function profileFromPreset(p) {
    var regs = sanitizeRegionList(p.regions);
    if (!p.region_flexible && !regs.length && p.region && REGION_OPTIONS.indexOf(p.region) !== -1) regs = [p.region];
    return {
      presetId: p.id,
      age: p.age, gender: p.gender, education: p.education,
      region: p.region, regions: regs, region_flexible: !!p.region_flexible,
      employment_allowed: (p.employment_allowed || []).slice(),
      licenses: (p.licenses || []).slice(),
      experience_years: p.experience_years || 0,
      disability: p.disability || '없음', veteran: p.veteran || '없음',
      major: p.major || '', military_service: ''
    };
  }
  // v8.7.4 — 첫 접속 '빈 상태' 내 조건: 예시 값 자동 채움 금지(내 정보 오인 방지).
  function emptyProfile() {
    return {
      presetId: 'none', age: null, gender: null, education: '', region: '', regions: [], region_flexible: false,
      employment_allowed: [], licenses: [], experience_years: null,
      disability: '없음', veteran: '없음', major: '', military_service: ''
    };
  }
  function isExamplePresetId(id) { return id === SPECIAL_PRESET_ID || /^P[1-5]$/.test(String(id || '')); }
  function presetById(id) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    for (var j = 0; j < PRESETS.length; j++) if (PRESETS[j].id === 'P4') return PRESETS[j];
    return PRESETS[0];
  }
  var SPECIAL_PRESET_ID = 'S1';
  function presetTitle(pr) { return pr.label || (pr.id + ' 예시'); }
  function sanitizeProfile(p) {
    // v8.7.4 — 빈 칸을 예시(P4) 값으로 채우지 않는다(빈 상태 시작 · 입력한 값만 저장).
    // v8.7.4.11 — regions 배열(정본) · 구버전 단일 문자열 region → 배열로 이월(마이그레이션) · region 은 첫 지역로 유지.
    if (!p || typeof p !== 'object') return emptyProfile();
    var regs = sanitizeRegionList(p.regions);
    if (!regs.length && p.region && REGION_OPTIONS.indexOf(p.region) !== -1) regs = [p.region];
    var out = {
      presetId: typeof p.presetId === 'string' ? p.presetId : 'custom',
      age: (p.age === null || p.age === undefined || p.age === '') ? null : clampInt(p.age, 15, 80, null),
      gender: (p.gender === '여성' || p.gender === '남성') ? p.gender : null,
      education: EDUS.indexOf(p.education) !== -1 ? p.education : '',
      region: regs.length ? regs[0] : '',
      regions: regs,
      region_flexible: !!p.region_flexible,
      employment_allowed: Array.isArray(p.employment_allowed) ? p.employment_allowed.filter(function (x) { return EMP_FAMILIES.indexOf(x) !== -1; }) : [],
      licenses: Array.isArray(p.licenses) ? p.licenses.filter(function (x) { return typeof x === 'string' && x; }) : [],
      experience_years: (p.experience_years === null || p.experience_years === undefined || p.experience_years === '') ? null : clampInt(p.experience_years, 0, 60, null),
      disability: p.disability === '있음' ? '있음' : '없음',
      veteran: p.veteran === '취업지원대상자' ? '취업지원대상자' : '없음',
      major: typeof p.major === 'string' ? p.major : '',
      // v8.7.4.24 — 병역 복무기간: 남성일 때만 유지(여성·미선택은 ''로 정리 — 숨김 시 판정 영향 0)
      military_service: (p.gender === '남성' && typeof p.military_service === 'string' && Object.prototype.hasOwnProperty.call(PV_MILITARY_EXT, p.military_service)) ? p.military_service : ''
    };
    return out;
  }
  function clampInt(v, lo, hi, fallback) {
    var n = Number(v);
    if (!isFinite(n)) return fallback;
    n = Math.round(n);
    return Math.max(lo, Math.min(hi, n));
  }

  // v8.7.4.15 — 값이 하나도 없는 빈 저장값(null·{}·전부 공란)은 '조건 설정됨'으로 치지 않는다.
  function isBlankProfile(p) {
    if (!p) return true;
    if (p.age != null || p.experience_years != null) return false;
    if (p.gender || p.education || p.major) return false;
    if (p.military_service) return false;
    if ((p.regions || []).length || p.region || p.region_flexible) return false;
    if ((p.employment_allowed || []).length || (p.licenses || []).length) return false;
    if (p.disability === '있음' || p.veteran === '취업지원대상자') return false;
    return true;
  }
  function loadProfileState() {
    var raw = lsGet(LS.PROFILE);
    if (raw) {
      try {
        var p = sanitizeProfile(JSON.parse(raw));
        if (isBlankProfile(p)) return { profile: emptyProfile(), isSet: false };   // v8.7.4.15 — 빈/손상 저장값은 미설정으로
        return { profile: p, isSet: true };
      } catch (e) { /* fallthrough */ }
    }
    return { profile: emptyProfile(), isSet: false };
  }
  function loadSettings() {
    // v8.2: 제외 단위 표시는 '전문면허직 포함' 토글(LS.PRO_LICENSE · 기본 OFF) 하나로 통합했다.
    var raw = lsGet(LS.SETTINGS);
    var s = {};
    if (raw) { try { var o = JSON.parse(raw); if (o && typeof o === 'object') s = o; } catch (e) { /* noop */ } }
    delete s.showExcluded;
    return s;
  }
  function loadStatuses() {
    var out = {};
    for (var i = 0; i < UNITS.length; i++) {
      var k = UNITS[i].unit.key;
      var raw = lsGet(LS.UNIT_PREFIX + k);
      if (raw) {
        try {
          var o = JSON.parse(raw);
          if (o && (o.state === 'saved' || o.state === 'applied')) out[k] = o;
        } catch (e) { /* noop */ }
      }
    }
    return out;
  }
  function saveUnitStatus(key, obj) {
    if (!obj) { lsRemove(LS.UNIT_PREFIX + key); return; }
    lsSet(LS.UNIT_PREFIX + key, JSON.stringify(obj));
  }

  migrateLicenseDefaultsOnce();   // v8.7.4.16 — state를 읽기 전에 1회만 실행
  var INITIAL_PROFILE = loadProfileState();
  var state = {
    tab: 'home',
    // v8.5.2 — 조건을 설정한 사용자는 홈 기본 필터를 '지원 가능'으로 시작한다(조건 미설정이면 전체).
    filter: INITIAL_PROFILE.isSet ? 'avail' : 'all',
    sortMode: null,               // null → 조건 설정 시 '지원 가능 우선', 조건 미설정 시 '최신 공고순'
    plannerTab: 'mine',           // (v8.7.3 단일 플래너 — 호환용 값만 유지)
    // v8.7.3 — 홈: 기본은 3줄 스캔 실시간 목록 · '원문 판정 43공고' 보기는 계층화된 별도 보기(homeLegacy)
    homeLegacy: (typeof location !== 'undefined' && /[?&]view=judged/.test(location.search || '')),
    homeScan: 'all',              // (v8.7.3 호환 값 · v8.7.4 홈은 품질 컷 통과 공고만 — 상단 탭 없음)
    homeSort: 'deadline',         // v8.7.4 홈 정렬 칩: 'deadline' 마감임박순 | 'latest' 최신순
    feedMode: loadFeedMode(),     // v8.7.4.20 홈 보기 모드: 'match' 맞춤 조건(기본 · 조건 미달 숨김) | 'all' 전체 공고(모든 활성 일반 공고)
    fieldFilter: 'all',           // v8.7.4.20 직무 필터 칩: 'all' | JOB_FIELDS 11종 중 하나
    includeClosedLegacy: false,   // v8.7.4.20 #37526 — 과거 스냅샷(43공고)의 마감 지난 공고는 기본 숨김(사용자가 켰을 때만 표시)
    homePartial: false,           // v8.7.4 '부분 추출 N건' 보기(기본 목록 제외된 4/9 이하)
    scanFilterOpen: false,        // 출처·지역·마감 필터 접힘 패널
    tipOpen: null,                // 내 조건 ? 말풍선 열림('lic' | 'preset' | null)
    liveLikes: loadLiveLikes(),   // v8.7.3 실시간 공고 ☆ 관심
    liveApplied: loadLiveApplied(),   // v8.7.4.11 실시간 공고 ✓ 지원
    followedOrgs: loadFollowedOrgs(),   // v8.7.4.12 관심 기관(기관 단위 찜) — 공고 1건 찜과 별도 저장
    followedOnly: false,                // v8.7.4.12 홈 ★ 관심 기관 필터 ON/OFF
    followedLimit: LIVE_PAGE_SIZE,      // v8.7.4.12 관심 기관 보기 더 보기 페이지
    orgQuery: '',                       // v8.7.4.12 내 조건 관심 기관 검색어
    naraView: 'match',            // 'match' = 자격증 키워드 일치만 | 'all' = 교육청·학교 공고 50건 전체
    naraLevel: 'all',
    naraJob: 'all',
    naraRegion: 'all',
    naraRegionAuto: true,         // v8.5.2 — 내 조건 지역(region_flexible=false)이면 나라일터 공고도 그 지역만 기본 표시('다른 지역도 보기'로 해제)
    openPostings: {},
    openWC: {},
    openExcludedLocal: {},   // 게시글 단위 '제외 단위 보기' 임시 공개
    detailKey: null,
    calMonth: null,
    calSelected: null,
    profile: INITIAL_PROFILE.profile,
    profileSet: INITIAL_PROFILE.isSet,   // 첫 방문 = 조건 미설정(false)
    onboardingDone: lsGet(LS.ONBOARD) === '1',   // v8.1: 온보딩(선택 저장 또는 '먼저 둘러보기')을 마쳤으면 다시 안 띄운다
    // v8.7.2 — 내 조건 맨 위 '면허직 포함' 통합 토글: 43공고 전문면허직(39단위) + 실시간 면허직(611건)을 하나로 묶는다.
    //   기존 둘 중 하나라도 켜져 있었으면 켜진 것으로 이어받는다.
    showLicenseFact: lsGet(LS.LICENSE_FACT) === '1' || lsGet(LS.PRO_LICENSE) === '1',
    showProLicense: lsGet(LS.LICENSE_FACT) === '1' || lsGet(LS.PRO_LICENSE) === '1',
    homeTrack: 'general',   // 'general' | 'license' — v8.7.4.15: 직렬 미선택이면 일반 공고 먼저(선택된 직렬이 있으면 집중 피드)
    licenseGeneralView: false,   // v8.7.4.15 — 집중 면허직 피드에서 '일반 채용공고도 보기'로 넘어간 상태
    licenseCats: loadLicenseCats(),   // v8.7.2 — 면허직 직렬 선택(다중 · 빈 배열 = 전체 면허직)
    liveG: { q: '', src: 'all', reg: 'all', dday: 'all', limit: LIVE_PAGE_SIZE },
    liveL: { q: '', src: 'all', reg: 'all', dday: 'all', rule: 'all', limit: LIVE_PAGE_SIZE },
    settings: loadSettings(),
    statuses: loadStatuses(),
    verdicts: {},
    certQuery: '',
    openSpecup: {},   // 스펙업 추천 '열리는 공고 보기' 펼침 상태
    specupExpanded: false,   // v8.7.4.16 — 내 조건 '스펙업 추천' 접힘(기본) · 헤더 토글로 펼쳐 보기
    feedback: null,     // { key: unitKey|null, memo: string, screenLabel: string }
    infoOpen: false,
    statusFocus: 'all',  // v8.7.4.11 — 내 공고 상단 탭: 'all' | 'saved'(관심) | 'applied'(지원) | 'past'(마감)
    firstGuide: loadFirstGuide(),   // v8.7.4.14 — 첫 진입 안내 상태 {s2, s3, dismissed}
    badgeTips: loadBadgeTips(),     // v8.7.4.14 — 판정 배지 첫 탭 1줄 툴팁 노출 여부 {avail, check, fail}
    badgeTipHint: null,             // v8.7.4.14 — 화면에 떠 있는 배지 툴팁 {kind, text}
    fontScale: loadFontScale()      // v8.7.4.17 — 글씨 크기('sm'|'md'|'lg' · 기본 'md') · 조건이 아닌 화면 표시 설정
  };
  applyFontScale(state.fontScale);   // v8.7.4.17 — 시작 즉시 html[data-fs] 적용(index.html head 인라인 스크립트와 이중 안전장치)

  function recomputeVerdicts() {
    if (!state.profileSet) { state.verdicts = {}; return; }
    var v = {};
    for (var i = 0; i < UNITS.length; i++) {
      var u = UNITS[i].unit;
      if (isProUnit(u)) continue;   // v8.2: 전문면허직은 임의 판정하지 않는다(v8.3: 개별 행은 중립 대시 '—'만)
      v[u.key] = judgeUnit(u, state.profile);
    }
    state.verdicts = v;
  }

  function saveProfile() {
    state.profileSet = true;
    state.filter = 'avail';   // v8.5.2 — 조건을 저장하면 홈은 '지원 가능'만 보여준다(사용자가 언제든 필터를 바꿀 수 있음)
    lsSet(LS.PROFILE, JSON.stringify(state.profile));
    markOnboardingDone();
  }
  function markOnboardingDone() { if (!state.onboardingDone) { state.onboardingDone = true; lsSet(LS.ONBOARD, '1'); } }
  function saveSettings() { lsSet(LS.SETTINGS, JSON.stringify(state.settings)); }
  function clearProfile() {
    lsRemove(LS.PROFILE);
    state.profileSet = false;
    state.profile = emptyProfile();
    state.filter = 'all';
    state.sortMode = null;
    state.calSelected = null;
    state.detailKey = null;
    state.naraRegion = 'all';
    state.naraRegionAuto = true;
  }

  function ageLabel(p) { return p.age == null ? '나이 미입력' : p.age + '세'; }
  function profileSummary(p) {
    var emp = (p.employment_allowed || []).join('/') || '없음';
    var lic = (p.licenses || []).join(', ') || '없음';
    var reg = profileRegionLabel(p);
    return ageLabel(p) + ' ' + (p.gender || '성별 미입력') + ' · ' + (p.education || '학력 미입력') + ' · ' + reg + ' · 경력 ' + (p.experience_years == null ? '미입력' : p.experience_years + '년') + ' · 허용 고용형태 ' + emp + ' · 자격증 ' + lic
      + (p.disability === '있음' ? ' · 장애 있음' : '') + (p.veteran === '취업지원대상자' ? ' · 취업지원대상자' : '')
      + (pvMilitaryServiceOf(p) ? ' · 병역 ' + pvMilitaryLabel(pvMilitaryServiceOf(p)) : '');
  }
  function profileSummaryShort(p) {
    var reg = profileRegionLabel(p);
    return ageLabel(p) + ' ' + (p.gender || '성별 미입력') + ' · ' + reg + ' · ' + ((p.employment_allowed || []).join('/') || '고용형태 없음');
  }

  // ---------- 표시/필터 ----------
  // v8.2: 기본은 NONE(137단위)만. '전문면허직 포함' 토글(ON)이면 PRO_LICENSE(39단위)도 함께 보인다.
  // CHECK_REQUIRED(면허 확인 필요 3단위)는 카드별 '제외 단위 보기'(openExcludedLocal)로만 열어 본다.
  function isUnitShownByToggle(u) {
    if (u.license_flag === 'NONE') return true;
    if (isProUnit(u)) return !!state.showProLicense;
    return false;
  }
  function isUnitShown(u) {
    if (isUnitShownByToggle(u)) return true;
    return !!state.openExcludedLocal[u.pid];
  }
  function unitStatus(key) { var s = state.statuses[key]; return s ? s.state : null; }
  function setUnitStatus(key, st) {
    if (!st) { delete state.statuses[key]; saveUnitStatus(key, null); return; }
    state.statuses[key] = { state: st, at: new Date().toISOString() };
    saveUnitStatus(key, state.statuses[key]);
  }

  function passesFilter(u, filter) {
    if (filter === 'all') return true;
    if (filter === 'saved') return !!unitStatus(u.key);
    if (filter === 'pro') return isProUnit(u);
    if (isProUnit(u)) return false;   // 전문면허직은 지원 가능/조건부/불가/보류 필터에 섞지 않는다
    var v = state.verdicts[u.key];
    if (!v) return false;
    var tone = verdictTone(v.status);
    // v8.7.4.21 #37747 — '보류' 탭 제거: 판정 보류(R0) 단위는 조건부(확인 필요)에 흡수한다
    if (filter === 'cond') return tone === 'cond' || tone === 'hold';
    return tone === filter;
  }

  function countsForShown() {
    // c.total·c.pro 는 표시 중인 전체(전문면허 포함), avail/cond/reject/hold 는 판정 대상(전문면허 제외)만 센다.
    var c = { avail: 0, cond: 0, reject: 0, hold: 0, saved: 0, total: 0, pro: 0, judged: 0 };
    var nwC = kstNow();
    for (var i = 0; i < UNITS.length; i++) {
      var u = UNITS[i].unit;
      if (!isUnitShown(u)) continue;
      // v8.7.4.20 #37526 — 마감 지난 스냅샷 공고의 단위는 '마감된 공고 포함' 전에는 세지 않는다
      if (!state.includeClosedLegacy && legacyPostingExpired(UNITS[i].posting, nwC)) continue;
      c.total++;
      if (unitStatus(u.key)) c.saved++;
      if (isProUnit(u)) { c.pro++; continue; }   // 전문면허직은 요약 4칸 판정 숫자에 임의 합산하지 않는다
      c.judged++;
      var v = state.verdicts[u.key];
      if (v) c[verdictTone(v.status)]++;
    }
    return c;
  }
  function postingCounts(p) {
    var c = { avail: 0, cond: 0, reject: 0, hold: 0, shown: 0, excluded: 0, total: p.units.length, pro: 0 };
    for (var i = 0; i < p.units.length; i++) {
      var u = p.units[i];
      if (isUnitShown(u)) {
        c.shown++;
        if (isProUnit(u)) { c.pro++; continue; }   // 전문면허직은 판정 집계에서 제외
        var v = state.verdicts[u.key];
        if (v) c[verdictTone(v.status)]++;
      } else c.excluded++;
    }
    return c;
  }
  function sortPostings(list) {
    var t = todayStr();
    return list.slice().sort(function (a, b) {
      var da = a.deadline.date || '9999-12-31', db = b.deadline.date || '9999-12-31';
      var pa = da < t ? 1 : 0, pb = db < t ? 1 : 0;
      if (pa !== pb) return pa - pb;
      if (da !== db) return pa === 0 ? (da < db ? -1 : 1) : (da > db ? -1 : 1);
      return a.id < b.id ? -1 : 1;
    });
  }
  function sortPostingsLatest(list) {
    return list.slice().sort(function (a, b) {
      var sa = (a.period && a.period.start) || '', sb = (b.period && b.period.start) || '';
      if (sa !== sb) return sa > sb ? -1 : 1;
      var da = a.deadline.date || '9999-12-31', db = b.deadline.date || '9999-12-31';
      if (da !== db) return da < db ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
  }
  function sortOptions() {
    return state.profileSet
      ? [{ k: 'avail', label: '지원 가능 우선' }, { k: 'deadline', label: '마감 임박순' }]
      : [{ k: 'latest', label: '최신 공고순' }, { k: 'deadline', label: '마감 임박순' }];
  }
  function effectiveSort() {
    var opts = sortOptions();
    for (var i = 0; i < opts.length; i++) if (opts[i].k === state.sortMode) return state.sortMode;
    return state.profileSet ? 'avail' : 'latest';
  }

  // =====================================================================
  // 3. 렌더링 헬퍼
  // =====================================================================
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function $(id) { return document.getElementById(id); }
  function badgeHtml(status, lg) {
    return '<span class="badge st-' + verdictTone(status) + (lg ? ' lg' : '') + '">' + esc(verdictShort(status)) + '</span>';
  }
  function ddayHtml(dateStr, today) {
    var dd = ddayInfo(dateStr, today);
    var cls = 'dday' + (dd.tone === 'soon' ? ' soon' : dd.tone === 'today' ? ' today' : dd.tone === 'past' ? ' past' : '');
    return '<span class="' + cls + '">' + esc(dd.label) + '</span>';
  }
  function licTagHtml(u) {
    if (u.license_flag === 'NONE') return '';
    var isPro = u.license_flag === 'PRO_LICENSE';
    var why = isPro ? '전문면허직' : '면허 확인 필요';
    var matched = (u.license_matched || []).join(', ');
    return '<span class="tag-lic' + (isPro ? '' : ' check') + '">' + esc(why) + (matched ? ' · ' + esc(matched) : '') + '</span>';
  }

  // ---------- 기관 모노그램 (기관 계열 2~3글자 라벨 + 저채도 틴트 · 하드코딩 ID 없음) ----------
  // 줄임말(예: '서발'·'시험') 대신 기관 성격이 바로 읽히는 계열 라벨. 위에서부터 먼저 맞는 규칙 하나를 쓴다.
  // 색(tone)도 계열에서 그대로 파생된다.
  var ORG_CAT_RULES = [
    { cat: '보건', tone: 'care', re: /병원|의료원|혈액원|암센터|적십자|국가시험원|보건의료|보건/ },
    { cat: '교육', tone: 'edu', re: /교육청|교육지원청|교육원|학교|폴리텍|유치원|대학교|대학/ },
    { cat: '복지', tone: 'care', re: /복지|노인|청소년|자활|아동|보훈|장애|요양/ },
    { cat: '무역', tone: 'fin', re: /무역|KOTRA|투자진흥/ },
    { cat: '교통', tone: 'transit', re: /철도|코레일|도로|공항|항만|교통|버스|해운|우체국|물류|항공/ },
    { cat: '농림', tone: 'etc', re: /농림|농촌|농업|축산|수산|해양|임업|식품/ },
    { cat: '연구', tone: 'etc', re: /연구원|연구소|연구|개발원|시험원/ },
    { cat: '금융', tone: 'fin', re: /금융|은행|보증|기금|예금|보험|연금|자산|투자|거래소|회계|조폐/ },
    { cat: '에너지', tone: 'energy', re: /에너지|전력|한전|발전|가스|석유|석탄|원자력|난방/ },
    { cat: '환경', tone: 'etc', re: /환경|공원|산림|녹지|생태|수자원|수도|기상/ },
    { cat: '과학', tone: 'edu', re: /과학관|과학/ },
    { cat: '방송', tone: 'etc', re: /방송통신|전파|방송/ },
    { cat: '문화', tone: 'etc', re: /문화|예술|문학|체육|관광|레저|공연|도서관|박물관|미술관/ },
    { cat: '안전', tone: 'etc', re: /안전|소방|경찰|재난/ },
    { cat: '법률', tone: 'etc', re: /법률|법무|법원|검찰/ },
    { cat: '행정', tone: 'etc', re: /시청|도청|구청|군청|위원회|행정|지방자치/ }
  ];
  function orgCategory(org) {
    var s = String(org || '');
    for (var i = 0; i < ORG_CAT_RULES.length; i++) if (ORG_CAT_RULES[i].re.test(s)) return ORG_CAT_RULES[i];
    return { cat: '공공', tone: 'etc' };
  }
  function orgShort(org) { return orgCategory(org).cat; }
  function orgTone(org) { return orgCategory(org).tone; }
  function orgMarkHtml(org, size) {
    return '<span class="org-mark' + (size ? ' ' + size : '') + ' t-' + orgTone(org) + '" aria-hidden="true">' + esc(orgShort(org)) + '</span>';
  }

  // ---------- 스펙업 추천 (v7 · 실데이터 즉석 계산 + 메모 캐시) ----------
  var SPECUP_LIMIT = 5;
  var specupMemo = { key: null, res: null };
  function specupVisible(u) {
    // v8.2: '전문면허직 포함' 토글 상태와 무관하게 전문면허직 단위는 스펙업 추천에서 항상 제외한다.
    if (isProUnit(u)) return false;
    return u.license_flag === 'NONE' || (u.license_flag === 'CHECK_REQUIRED' && !!state.openExcludedLocal[u.pid]);
  }
  function specupResult() {
    if (!state.profileSet) return { total: 0, items: [] };
    var p = state.profile;
    var key = JSON.stringify([p.age, p.gender, p.education, p.region, !!p.region_flexible, p.employment_allowed, p.licenses, p.experience_years, p.disability, p.veteran, p.major, p.military_service, Object.keys(state.openExcludedLocal).sort()]);
    if (specupMemo.key === key && specupMemo.res) return specupMemo.res;
    var res = specupCompute(UNITS.map(function (r) { return r.unit; }), CERTS, p, { isShown: specupVisible });
    specupMemo.key = key;
    specupMemo.res = res;
    return res;
  }
  // v8.7.4.8 — 실시간 홈(기본 보기) 스펙업: 마감 전 판독 공고 기준. 조건 변경 즉시 재계산되도록 pvProfileSig()+현재 시각(분)으로 메모 키를 잡는다.
  var specupLiveMemo = { key: null, res: null };
  function specupLiveTimeKey() { var n = kstNow(); return n.date + ' ' + n.hm; }
  function specupLiveResult() {
    if (!state.profileSet) return { pool: 0, total: 0, items: [], dist: { avail: 0, check: 0, fail: 0 } };
    var key = pvProfileSig() + '|' + specupLiveTimeKey();
    if (specupLiveMemo.key === key && specupLiveMemo.res) return specupLiveMemo.res;
    var res = specupLiveCompute(LIVE_GENERAL, LIVE_PARSED_DIGEST, CERTS, state.profile, { now: kstNow() });
    specupLiveMemo.key = key;
    specupLiveMemo.res = res;
    return res;
  }
  function specupLiveUnitRows(item) {
    var rows = (item.opened || []).map(function (o) {
      return { id: o.id, status: o.status, org: o.org, title: o.title, deadline: o.deadline };
    });
    rows.sort(function (a, b) {
      var da = a.deadline || '9999-12-31', db = b.deadline || '9999-12-31';
      if (da !== db) return da < db ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return rows;
  }
  function specupLiveStatusBadge(status) {
    if (status === PV_AVAIL) return '<span class="vd ok">✓ 지원 가능</span>';
    if (status === PV_CHECK) return '<span class="vd chk">? 확인 필요</span>';
    return '';
  }
  function specupLiveDdayHtml(x, today) {
    if (liveIsRolling(x)) return '<span class="dday">상시</span>';
    return ddayHtml(String(x.deadline || '').slice(0, 10), today);
  }
  // 실시간 스펙업 후보 1개 행 (실시간 홈 바텀시트 · 내 조건 탭 공용) — 실제 기관명 · 공고명 · 마감(D-N) · 전환 후 판정
  function specupLiveRowHtml(item, today, opts) {
    opts = opts || {};
    var rows = specupLiveUnitRows(item);
    var open = opts.forceOpen === true || (opts.forceOpen !== false && !!state.openSpecup[item.name]);
    var h = [];
    h.push('<div class="specup-item" data-specup="' + esc(item.name) + '" data-mode="live">');
    h.push('<div class="sp-head">');
    h.push('<div class="sp-titles"><span class="sp-name">' + esc(item.name) + '</span>' + (item.group && item.group !== item.name ? '<span class="sp-group">' + esc(item.group) + '</span>' : '') + '</div>');
    h.push('<span class="sp-badge">+' + item.count + '곳 열림</span>');
    if (!opts.noAdd) h.push('<button type="button" class="sp-add" data-action="specup-add" data-mode="live" data-name="' + esc(item.name) + '" data-n="' + item.count + '" data-na="' + (item.avail || 0) + '" data-nc="' + (item.check || 0) + '">자격증에 추가</button>');
    h.push('</div>');
    if (!opts.noToggle) {
      h.push('<div class="sp-sub"><button type="button" class="sp-toggle" data-action="specup-toggle" data-name="' + esc(item.name) + '" aria-expanded="' + (open ? 'true' : 'false') + '">열리는 공고 보기 ' + (open ? '▴ 접기' : '▾') + '</button></div>');
    }
    if (open) {
      h.push('<div class="sp-open">');
      rows.forEach(function (x) {
        h.push('<div class="sp-unit lv" data-lid="' + esc(x.id) + '"><span class="u-org">' + esc(x.org || '기관 미상') + '</span><span class="u-name">' + esc(x.title || '(제목 없음)') + '</span>'
          + specupLiveStatusBadge(x.status) + specupLiveDdayHtml(x, today) + '</div>');
      });
      if (!rows.length) h.push('<div class="sp-unit none">열리는 공고를 찾지 못했어요</div>');
      h.push('</div>');
    }
    h.push('</div>');
    return h.join('');
  }
  function specupUnitRows(item) {
    var rows = item.opened.map(function (o) {
      var rec = UNIT_BY_KEY[o.key];
      if (!rec) return null;
      return { key: o.key, org: rec.posting.org, unitName: rec.unit.name, status: o.status, deadline: (rec.posting.deadline && rec.posting.deadline.date) || '' };
    }).filter(Boolean);
    rows.sort(function (a, b) {
      var da = a.deadline || '9999-12-31', db = b.deadline || '9999-12-31';
      if (da !== db) return da < db ? -1 : 1;
      return a.key < b.key ? -1 : 1;
    });
    return rows;
  }
  // 스펙업 후보 1개 행 (내 조건 탭 카드 · 홈 스트립 바텀시트 공용)
  function specupRowHtml(item, today, opts) {
    opts = opts || {};
    var rows = specupUnitRows(item);
    var open = opts.forceOpen === true || (opts.forceOpen !== false && !!state.openSpecup[item.name]);
    var h = [];
    h.push('<div class="specup-item" data-specup="' + esc(item.name) + '">');
    h.push('<div class="sp-head">');
    h.push('<div class="sp-titles"><span class="sp-name">' + esc(item.name) + '</span>' + (item.group && item.group !== item.name ? '<span class="sp-group">' + esc(item.group) + '</span>' : '') + '</div>');
    h.push('<span class="sp-badge">+' + item.count + '곳 열림</span>');
    if (!opts.noAdd) h.push('<button type="button" class="sp-add" data-action="specup-add" data-name="' + esc(item.name) + '" data-n="' + item.count + '">자격증에 추가</button>');
    h.push('</div>');
    if (!opts.noToggle) {
      h.push('<div class="sp-sub"><button type="button" class="sp-toggle" data-action="specup-toggle" data-name="' + esc(item.name) + '" aria-expanded="' + (open ? 'true' : 'false') + '">열리는 공고 보기 ' + (open ? '▴ 접기' : '▾') + '</button></div>');
    }
    if (open) {
      h.push('<div class="sp-open">');
      rows.forEach(function (x) {
        h.push('<div class="sp-unit"><span class="u-org">' + esc(x.org) + '</span><span class="u-name">' + esc(prettyUnitName(x.unitName)) + '</span>'
          + '<span class="badge st-' + verdictTone(x.status) + '">' + esc(verdictShort(x.status)) + '</span>' + ddayHtml(x.deadline, today) + '</div>');
      });
      if (!rows.length) h.push('<div class="sp-unit none">열리는 모집단위를 찾지 못했어요</div>');
      h.push('</div>');
    }
    h.push('</div>');
    return h.join('');
  }
  function specupHintText() { return '내 조건을 설정하면 따면 유리한 자격증을 찾아드려요'; }
  // v8.7.4.8 — 내 조건 탭 스펙업 섹션: 홈 기본(실시간 보기)이면 실시간 판독 공고 기준, 레거시 43공고 보기(?view=judged · homeLegacy)면 기존 스냅샷 기준.
  // v8.7.4.13 — 스펙업 추천 헤더: 인라인 설명 제거 + ? 팝오버(관심 기관·자격증 카드와 같은 패턴) · 하단 내부 용어(품질 컷·스냅샷) 블록 제거
  function specupTipHtml() {
    return tipHtml('specup', '자격증 1개를 더 따면 지원 가능해지는<br>공고를 찾아 드려요.<br><br>마감 전 공고 기준이며 전문면허직은 제외돼요.');
  }
  // v8.7.4.16 — 스펙업 추천 헤더: '스펙업 추천' + ? 팝오버 + 우측 접기/펼치기 토글(추천 N개 보기 ▾ / 접기 ▴)
  //   추천 후보가 늘어나도 내 조건이 길어지지 않게 목록은 기본 접힘(state.specupExpanded=false)이다. 계산 로직은 그대로.
  function specupHeaderHtml(count) {
    var expanded = !!state.specupExpanded;
    var h = '<h2 class="sec-h">스펙업 추천' + specupTipHtml();
    if (count > 0) {
      h += '<button type="button" class="specup-fold' + (expanded ? ' on' : '') + '" id="specupFoldBtn" data-action="specup-fold" aria-expanded="' + (expanded ? 'true' : 'false') + '" aria-controls="specupList">'
        + (expanded ? '접기 ▴' : '추천 ' + count + '개 보기 ▾') + '</button>';
    }
    return h + '</h2>';
  }
  function specupLiveSectionHtml(today) {
    var h = [];
    var res = state.profileSet ? specupLiveResult() : null;
    var shown = (res && res.items.length) ? res.items.slice(0, SPECUP_LIMIT) : [];
    var expanded = !!state.specupExpanded;
    h.push('<div class="sec specup-sec' + (expanded ? ' open' : '') + '" id="specupSec" data-mode="live">' + specupHeaderHtml(shown.length));
    if (!state.profileSet) {
      h.push('<div class="sec-body"><div class="specup-empty">' + esc(specupHintText()) + '.</div></div></div>');
      return h.join('');
    }
    if (!shown.length) {
      h.push('<div class="sec-body"><div class="specup-empty" id="specupEmpty">지금은 자격증 1개로 새로 열리는 공고가 없어요.</div></div></div>');
      return h.join('');
    }
    if (expanded) {
      h.push('<div class="sec-body" id="specupList"><div class="specup-list">');
      shown.forEach(function (it) { h.push(specupLiveRowHtml(it, today)); });
      h.push('</div></div>');
    }
    h.push('</div>');
    return h.join('');
  }
  function specupSectionHtml(today) {
    if (!state.homeLegacy) return specupLiveSectionHtml(today);
    var h = [];
    var res = state.profileSet ? specupResult() : null;
    var shown = (res && res.items.length) ? res.items.slice(0, SPECUP_LIMIT) : [];
    var expanded = !!state.specupExpanded;
    h.push('<div class="sec specup-sec' + (expanded ? ' open' : '') + '" id="specupSec">' + specupHeaderHtml(shown.length));
    if (!state.profileSet) {
      h.push('<div class="sec-body"><div class="specup-empty">' + esc(specupHintText()) + '.</div></div></div>');
      return h.join('');
    }
    if (!shown.length) {
      h.push('<div class="sec-body"><div class="specup-empty" id="specupEmpty">지금은 자격증 1개로 새로 열리는 공고가 없어요.</div></div></div>');
      return h.join('');
    }
    if (expanded) {
      h.push('<div class="sec-body" id="specupList"><div class="specup-list">');
      shown.forEach(function (it) { h.push(specupRowHtml(it, today)); });
      h.push('</div></div>');
    }
    h.push('</div>');
    return h.join('');
  }
  function specupLiveSheetHtml(name) {
    var res = specupLiveResult();
    var item = null;
    for (var i = 0; i < res.items.length; i++) if (res.items[i].name === name) item = res.items[i];
    if (!item) return '';
    var today = todayStr();
    var h = [];
    h.push('<h2 id="sheetTitle">스펙업 · ' + esc(item.name) + '</h2>');
    h.push('<p class="sheet-sub">' + esc(item.name) + ' 자격증 1개를 추가하면 지금은 조건 미달로 홈에서 숨겨진 공고 중 <b>' + item.count + '곳</b>이 홈 기본 목록에 새로 나타나요. 마감 전 판독 공고 ' + esc(res.pool) + '건 기준 · 홈과 같은 판정 규칙으로 즉석 계산했어요.</p>');
    h.push(specupLiveRowHtml(item, today, { forceOpen: true, noAdd: true, noToggle: true }));
    h.push('<div class="sheet-actions"><button type="button" class="act-btn primary" data-action="specup-add" data-mode="live" data-name="' + esc(item.name) + '" data-n="' + item.count + '" data-na="' + (item.avail || 0) + '" data-nc="' + (item.check || 0) + '">' + esc(item.name) + ' 자격증에 추가</button><button type="button" class="act-btn" data-action="specup-goto-profile">전체 추천 보기</button></div>');
    return h.join('');
  }
  function specupSheetHtml(name, mode) {
    // v8.7.4.8 — 홈 기본(실시간 보기)에서는 실시간 판독 공고 기준 시트, 레거시 43공고 보기에서는 기존 스냅샷 시트
    var useLegacy = (mode === 'legacy') || (mode !== 'live' && !!state.homeLegacy);
    if (!useLegacy) return specupLiveSheetHtml(name);
    var res = specupResult();
    var item = null;
    for (var i = 0; i < res.items.length; i++) if (res.items[i].name === name) item = res.items[i];
    if (!item) return '';
    var today = todayStr();
    var h = [];
    h.push('<h2 id="sheetTitle">스펙업 · ' + esc(item.name) + '</h2>');
    h.push('<p class="sheet-sub">' + esc(item.name) + ' 자격증 1개를 추가하면 기존에 지원 불가였던 모집단위 <b>' + item.count + '곳</b>이 새로 지원 가능해져요. 홈과 같은 로컬 규칙으로 이 스냅샷에서 즉석 계산한 결과예요.</p>');
    // v8.4: 자격증 1개 = 시트 1개 구조. 향후 '시험 정보 / 교재 보기' 같은 링크는 실제 출처가 확인된 자격증에만
    // 이 시트 안(행 아래·버튼 위)에 추가한다. 지금은 넣지 않는다(가짜 링크·빈 버튼·자리표시 금지).
    h.push(specupRowHtml(item, today, { forceOpen: true, noAdd: true, noToggle: true }));
    h.push('<div class="sheet-actions"><button type="button" class="act-btn primary" data-action="specup-add" data-name="' + esc(item.name) + '" data-n="' + item.count + '">' + esc(item.name) + ' 자격증에 추가</button><button type="button" class="act-btn" data-action="specup-goto-profile">전체 추천 보기</button></div>');
    return h.join('');
  }
  // ---------- 홈 스펙업 카드 (v8.4 흰 카드 + SPEC UP 엠블럼 + 실측 자격증 칩 / v8.5 미설정은 한 줄 SPEC UP 스트립) ----------
  // v8.1 담백한 흰 카드 톤은 유지하고, 승인된 SPEC UP 엠블럼을 얹은 카드로 정리했다.
  //   · 상단: 엠블럼(specup-emblem.png) + '자격증 1개 더 따면' / '바로 열리는 공고가 더 생겨요' + '43공고 기준' 필
  //   · 구분선 아래: 실제 specupResult() 후보 자격증 칩만(가짜 자격증·공고 미리보기 줄 없음). 칩을 누르면
  //     그 자격증의 '열리는 공고' 바텀시트(specupSheetHtml)가 바로 열린다.
  //   · 조건 미설정(v8.5): 큰 카드 대신 한 줄 .specup-slim 스트립(엠블럼 + 'SPEC UP · 자격증 1개 더 따면 열리는 공고 찾아보기')
  //     — 공고 목록이 첫 화면 위로 올라오게 한다. 0건: 정직한 1줄(가짜 "+N곳" 숫자 0).
  // 데이터는 내 조건 탭의 스펙업 추천·시트와 완전히 같은 specupResult() 한 곳에서만 가져온다.
  function specupChipLabel(name) {
    // 칩에 보이는 짧은 이름만 줄인다('1종 대형 운전면허' → '1종 대형'). data-name·시트 제목·aria-label 은 전체 명칭 그대로.
    var m = /^(.+) 운전면허$/.exec(name || '');
    return m ? m[1] : (name || '');
  }
  function specupHeroTopHtml(postings) {
    var h = [];
    h.push('<div class="spc-top">');
    h.push('<img class="spc-emblem" src="specup-emblem.png?v=8.7.4.24" alt="SPEC UP" width="96" height="64" draggable="false">');
    h.push('<div class="spc-copy"><p class="spc-title">자격증 1개 더 따면</p><p class="spc-sub">바로 열리는 공고가 더 생겨요</p></div>');
    h.push('<span class="spc-base">' + esc(postings) + '공고 기준</span>');
    h.push('</div>');
    h.push('<div class="spc-div" aria-hidden="true"></div>');
    return h.join('');
  }
  function specupChipsHtml(res, limit, mode) {
    var h = [];
    h.push('<div class="spc-chips" role="group" aria-label="스펙업 후보 자격증">');
    res.items.slice(0, limit || 3).forEach(function (it) {
      h.push('<button type="button" class="spc-chip" data-action="specup-open" data-mode="' + (mode === 'live' ? 'live' : 'legacy') + '" data-name="' + esc(it.name) + '" aria-label="' + esc(it.name) + ' +' + it.count + '곳 열리는 공고 보기">'
        + '<span class="spc-chip-label">' + esc(specupChipLabel(it.name)) + '</span>'
        + '<span class="spc-chip-count">+' + it.count + '곳</span>'
        + '<span class="spc-chip-arrow" aria-hidden="true">›</span></button>');
    });
    h.push('</div>');
    return h.join('');
  }
  // v8.7.4.8 — 실시간 홈 SPEC UP 카드: 43공고 스냅샷이 아니라 '마감 전 판독 공고(품질 컷 5/9↑)' 기준으로 계산한 결과만 보여준다.
  //   · 상단 필: '실시간 판독 N공고 기준' (N = 마감 전 품질 컷 통과 일반 판독 공고 수, 홈 기본 목록 모수와 같다)
  //   · 후보 칩(+N곳): 추가하면 홈 기본 목록에 정확히 N곳이 새로 나타나는 자격증만
  //   · 0건: 가짜 '+N곳' 없이 정직한 1줄 · 엠블럼 유지 · 조건 미입력이면 그리지 않는다.
  function specupLiveCardHtml() {
    if (!state.profileSet) return '';
    var res = specupLiveResult();
    var poolN = res.pool;
    var hasItems = res.items.length > 0;
    var h = [];
    h.push('<section class="specup-card ' + (hasItems ? 'specup-card-matched ' : 'specup-card-zero ') + 'specup-live" id="specupHero" aria-label="스펙업">');
    h.push('<div class="spc-top">');
    h.push('<img class="spc-emblem" src="specup-emblem.png?v=8.7.4.24" alt="SPEC UP" width="52" height="35" draggable="false">');
    h.push('<div class="spc-copy"><p class="spc-title">자격증 1개 더 따면</p><p class="spc-sub">바로 열리는 공고가 더 생겨요</p></div>');
    h.push('<span class="spc-base">실시간 판독 ' + esc(poolN) + '공고 기준</span>');
    h.push('</div>');
    if (hasItems) {
      h.push(specupChipsHtml(res, 3, 'live'));
    } else {
      h.push('<p class="spc-zero" id="specupHeroZero">현재 마감 전 판독 공고(' + esc(poolN) + '건)에서는 자격증 1개 추가로 새로 열리는 공고가 없어요.</p>');
    }
    h.push('</section>');
    return h.join('');
  }
  function specupHeroHtml() {
    var postings = META.counts.postings;
    var h = [];
    if (!state.profileSet) {
      // ① 조건 미설정(먼저 둘러보기 후) — v8.5: 홈 대청소 · 컴팩트 한 줄 SPEC UP 스트립(가짜 숫자 0 · 공고 목록이 첫 화면 위로)
      h.push('<button type="button" class="specup-slim" id="specupHero" data-action="goto-profile" aria-label="SPEC UP · 내 조건을 입력하고 열리는 공고 찾아보기">');
      h.push('<img class="sps-emblem" src="specup-emblem.png?v=8.7.4.24" alt="SPEC UP" width="34" height="23" draggable="false">');
      h.push('<span class="sps-text"><b class="sps-k">SPEC UP</b> <span class="sps-dot" aria-hidden="true">·</span> 자격증 1개 더 따면 열리는 공고 찾아보기</span>');
      h.push('<span class="sps-arrow" aria-hidden="true">›</span>');
      h.push('</button>');
      return h.join('');
    }
    var res = specupResult();
    if (!res.items.length) {
      // ③ 조건 설정 · 0건 — 과장·은폐 없이 정직하게(흰 바탕 · 조용한 1줄)
      h.push('<section class="specup-card specup-card-zero" id="specupHero" aria-label="스펙업">');
      h.push(specupHeroTopHtml(postings));
      h.push('<p class="spc-zero" id="specupHeroZero">현재 스냅샷(' + esc(postings) + '공고)에서는 자격증 1개 추가로 새로 열리는 단위가 없어요</p>');
      h.push('</section>');
      return h.join('');
    }
    // ② 조건 설정 · 후보 있음 — 실측 후보 자격증 칩(최대 3개)만. 공고 미리보기 줄은 넣지 않는다.
    h.push('<section class="specup-card specup-card-matched" id="specupHero" aria-label="스펙업">');
    h.push(specupHeroTopHtml(postings));
    h.push(specupChipsHtml(res, 3));
    h.push('<p class="spc-hint">자격증을 누르면 열리는 공고 시트가 바로 열립니다</p>');
    h.push('</section>');
    return h.join('');
  }

  // ---------- v8.6 실시간 공식 목록 · 교사·면허직 팩트 탭 ----------
  function liveTrackState(track) { return track === 'license' ? state.liveL : state.liveG; }
  function liveTrackPool(track) { return track === 'license' ? LIVE_LICENSE : LIVE_GENERAL; }
  function resetLiveFilters(track) {
    var st = liveTrackState(track);
    st.q = ''; st.src = 'all'; st.reg = 'all'; st.dday = 'all'; st.limit = LIVE_PAGE_SIZE;
    if (track === 'license') st.rule = 'all';
  }
  function toggleLicenseFact() {
    // v8.7.2 — 내 조건 맨 위 '면허직 포함' 통합 토글(기본 OFF · localStorage njbeta.showLicenseFact.v1 + njbeta.showProLicense.v1)
    //   예전에 흩어져 있던 ‘전문면허직 포함(43공고 39단위)’과 ‘교사·면허직 포함(실시간 611건)’을 하나로 묶어 함께 켜고 끈다.
    var on = !state.showLicenseFact;
    state.showLicenseFact = on;
    state.showProLicense = on;
    lsSet(LS.LICENSE_FACT, on ? '1' : '0');
    lsSet(LS.PRO_LICENSE, on ? '1' : '0');
    // v8.7.4.15 — 켤 때는 홈 보기를 건드리지 않는다(직렬 선택이 있으면 집중 피드 · 없으면 일반 공고+탭). 끌 때만 일반으로 복귀.
    state.licenseGeneralView = false;
    if (!on) { state.homeTrack = 'general'; if (state.filter === 'pro') state.filter = 'all'; }
    render();
  }
  function liveBannerText(shortMode) {
    // 토글 OFF: license_fact(611)는 숫자·문구까지 노출하지 않는다.
    // v8.7.4.11 — 내부 운영 문구('아침 수집' 류) 제거 — 건수·스냅샷만 보여준다.
    if (state.showLicenseFact) {
      return '<b>' + fmtNum(LIVE_N.total) + '건</b> · 일반 ' + fmtNum(LIVE_N.general) + ' · 교사·면허직 ' + fmtNum(LIVE_N.license) + ' · ' + esc(LIVE_N.snapshot);
    }
    if (shortMode) return '<b>' + fmtNum(LIVE_N.general) + '건</b> · ' + esc(LIVE_N.snapshot);
    return '공고 <b>' + fmtNum(LIVE_N.general) + '건</b> · ' + esc(LIVE_N.snapshot);
  }
  function renderLiveBanner(shortMode) {
    return '<div class="live-banner' + (state.showLicenseFact ? ' on' : '') + (shortMode ? ' inline' : '') + '" id="liveBanner">' + liveBannerText(shortMode) + '</div>';
  }
  function renderTrackTabs() {
    if (!state.showLicenseFact) return '';
    var g = state.homeTrack !== 'license';
    return '<div class="track-tabs" id="trackTabs" role="tablist" aria-label="공고 트랙">'
      + '<button type="button" class="track-tab' + (g ? ' on' : '') + '" role="tab" aria-selected="' + (g ? 'true' : 'false') + '" data-action="home-track" data-track="general">일반 공고 <span class="tt-n">' + fmtNum(LIVE_N.general) + '</span></button>'
      + '<button type="button" class="track-tab' + (!g ? ' on' : '') + '" role="tab" aria-selected="' + (!g ? 'true' : 'false') + '" data-action="home-track" data-track="license">교사·면허직 <span class="tt-n">' + fmtNum(LIVE_N.license) + '</span></button>'
      + '</div>';
  }
  function liveDigest(id) { return LIVE_PARSED_DIGEST[id] || null; }
  function liveNeedCount(id) { var d = liveDigest(id); return d ? (d[0] | 0) : 0; }
  function liveParsedPay(id) { var d = liveDigest(id); return d ? String(d[1] || '') : ''; }
  function livePayText(j) { return (j && j.pay) ? String(j.pay) : liveParsedPay(j && j.id); }
  function liveScanFiltered(track) {
    var st = liveTrackState(track);
    var isLic = track === 'license';
    var today = todayStr();
    var list = liveFilterJobs(liveTrackPool(track), {
      track: isLic ? 'license_fact' : 'general',
      rule: isLic ? ((state.licenseCats || []).length ? 'all' : (st.rule || 'all')) : 'default',   // v8.7.4.15 — 직렬 선택 시 규칙 칩 무시(선택 직렬만)
      src: st.src, reg: st.reg, dday: st.dday, q: st.q, today: today,
      cats: isLic ? (state.licenseCats || []) : []
    });
    if (!isLic) {
      if (state.homeScan === 'parsed') list = list.filter(function (j) { return hasParsedDetail(j.id); });
      else if (state.homeScan === 'due') list = list.filter(function (j) { var dd = liveDday(j, today); return !dd.rolling && dd.days != null && dd.days >= 0 && dd.days <= 3; });
      // v8.7.3 — 마감 지난 공고는 뒤로 보낸다(마감 전 공고가 먼저 · 마감 임박순은 유지 · 데이터는 그대로 972건)
      list = list.slice().sort(function (a, b) {
        var pa = (!liveIsRolling(a) && liveDday(a, today).past) ? 1 : 0;
        var pb = (!liveIsRolling(b) && liveDday(b, today).past) ? 1 : 0;
        if (pa !== pb) return pa - pb;
        return liveCompare(a, b);
      });
    }
    return list;
  }
  function liveCardBadgesHtml(j, today, isParsed) {
    // 배지 최대 2개 — ① 원문 판독 완료(초록) ② 마감 D-N(오렌지 · D-3 이내) ③ 원문 확인 필요 N(앰버)
    var dd = liveDday(j, today);
    var due = !dd.rolling && dd.days != null && dd.days >= 0 && dd.days <= 3;
    var need = liveNeedCount(j.id);
    var out = [];
    if (isParsed) out.push('<span class="bdg ok">원문 판독 완료</span>');
    if (out.length < 2 && due) out.push('<span class="bdg due">마감 ' + esc(dd.label) + '</span>');
    if (out.length < 2 && isParsed && need > 0) out.push('<span class="bdg need">원문 확인 필요 ' + need + '</span>');
    if (!out.length && j.track === 'license_fact') out.push('<span class="bdg why">' + esc(LIVE_RULES[j.rule] || '면허직') + '</span>');
    return out.join('');
  }
  function liveCardHtml(j, today) {
    // v8.7.3 — 3줄 스캔 카드: ① 기관명 + 배지(최대 2) ② 공고명(2줄 말줄임) ③ 근무지 · 고용형태 · 마감(M.D(요일) D-N) + 급여(확인된 경우만)
    var dd = liveDday(j, today);
    var isParsed = hasParsedDetail(j.id);
    var due = !dd.rolling && dd.days != null && dd.days >= 0 && dd.days <= 3;
    var pay = livePayText(j);
    var emp = liveEmpOf(j);
    var h = [];
    h.push('<article class="lcard v873" role="button" tabindex="0" data-action="open-live" data-lid="' + esc(j.id) + '" data-src="' + esc(j.src) + '" data-reg="' + esc(j.reg) + '" data-track="' + esc(j.track) + '" data-rule="' + esc(j.rule) + '"' + (isParsed ? ' data-parsed="1"' : '') + (j.track === 'license_fact' ? ' data-lcat="' + esc(licenseCatOf(j)) + '"' : '') + ' aria-label="' + esc((j.org || '') + ' ' + (j.title || '') + ' 상세 보기') + '">');
    h.push('<div class="lc-top"><span class="lc-org">' + esc(j.org || '기관 미상') + '</span><span class="lc-badges">' + liveCardBadgesHtml(j, today, isParsed) + '</span></div>');
    h.push('<h3 class="lc-title">' + esc(j.title || '(제목 없음)') + '</h3>');
    h.push('<div class="lc-line3">');
    h.push('<span class="l3-reg">' + esc(liveRegOf(j)) + '</span><span class="sep">·</span><span class="l3-emp"' + (emp.inferred ? ' title="' + esc(EMP_INFER_BASIS) + ' 추정 — 원문 확인"' : '') + '>' + esc(emp.text || '—') + '</span><span class="sep">·</span>');
    h.push('<span class="l3-dl">' + (dd.rolling ? '상시 모집' : '마감 ' + esc(shortDateKo(j.deadline))) + '</span> <span class="dd' + (due ? ' due' : '') + '">' + esc(dd.label) + '</span>');
    if (pay) h.push('<span class="pay">' + esc(pay) + '</span>');
    h.push('</div></article>');
    return h.join('');
  }
  function liveListWrapHtml(track) {
    if (track !== 'license') return homeListWrapHtml();
    var st = liveTrackState(track);
    var isLic = track === 'license';
    var idp = isLic ? 'L' : 'G';
    var cats = isLic ? (state.licenseCats || []) : [];
    var filtered = liveScanFiltered(track);
    var total = filtered.length;
    var shown = filtered.slice(0, st.limit);
    var hasFilter = !!(st.q || st.src !== 'all' || st.reg !== 'all' || st.dday !== 'all' || (isLic && st.rule !== 'all'));
    var h = [];
    h.push('<div class="live-meta scan-meta"><span><b id="live' + idp + 'Shown">' + fmtNum(total) + '</b>건 · 마감 임박순'
      + (st.q ? ' · 검색어 “' + esc(st.q) + '”' : '')
      + (shown.length < total ? ' · ' + fmtNum(shown.length) + '건 표시' : '') + '</span>'
      + (!isLic ? '<span class="scan-snap">' + esc(LIVE_N.snapshot) + '</span>' : '')
      + (hasFilter ? '<button type="button" class="link-btn" data-action="live-reset" data-track="' + track + '">필터 초기화</button>' : '')
      + '</div>');
    if (!shown.length) {
      var emptyMsg;
      if (hasFilter) emptyMsg = '검색어·출처·지역·마감 필터를 바꾸거나 필터 초기화를 눌러 주세요.';
      else if (!isLic && state.homeScan === 'parsed') emptyMsg = '원문 판독이 완료된 공고가 없어요.';
      else if (!isLic && state.homeScan === 'due') emptyMsg = '마감 3일 이내(마감 전) 공고가 없어요.';
      else emptyMsg = '표시할 공고가 없어요.';
      h.push('<div class="live-empty"><b>조건에 맞는 공고가 없어요</b><span>' + emptyMsg + '</span>'
        + (hasFilter ? '<button type="button" class="link-btn" data-action="live-reset" data-track="' + track + '">필터 초기화</button>' : '') + '</div>');
    } else {
      h.push('<div class="live-cards" id="live' + idp + 'Cards">');
      for (var i = 0; i < shown.length; i++) h.push(liveCardHtml(shown[i], todayStr()));
      h.push('</div>');
    }
    if (total > shown.length) {
      var remain = Math.min(LIVE_PAGE_SIZE, total - shown.length);
      h.push('<button type="button" class="live-more" data-action="live-more" data-track="' + track + '">더 보기 <span class="lm-n">' + fmtNum(shown.length) + ' / ' + fmtNum(total) + '</span> · ' + remain + '건 더</button>');
    } else if (total > 0) {
      h.push('<div class="live-end">' + fmtNum(total) + '건 모두 표시했어요</div>');
    }
    return h.join('');
  }
  function updateLiveWrap(track) {
    var el = $(track === 'license' ? 'liveLListWrap' : 'liveGListWrap');
    if (el) el.innerHTML = liveListWrapHtml(track);
  }
  function renderLiveFilters(track) {
    var st = liveTrackState(track);
    // v8.7.4.15 — 면허직 필터 건수는 선택 직렬(licenseCats) 풀 기준(선택 없으면 전체 면허직 그대로)
    var pool = track === 'license' ? licensePoolForCats(state.licenseCats) : liveTrackPool(track);
    var idp = track === 'license' ? 'L' : 'G';
    var srcCount = liveCountBy(pool, function (j) { return j.src; });
    var regCount = liveRegCounts(pool);
    var h = [];
    h.push('<div class="live-filters" id="liveFilters' + idp + '">');
    h.push('<div class="lf-top"><input class="lf-q" id="live' + idp + 'Q" type="search" autocomplete="off" placeholder="공고명·기관 검색" value="' + esc(st.q) + '" data-live-input="' + track + '" aria-label="공고 검색"></div>');
    h.push('<div class="lf-grid">');
    h.push('<label class="lf-sel"><span>출처</span><select data-live="' + track + '-src" aria-label="출처 필터">'
      + '<option value="all"' + (st.src === 'all' ? ' selected' : '') + '>전체 출처 (' + pool.length + ')</option>'
      + Object.keys(LIVE_SOURCES).map(function (s) { return '<option value="' + s + '"' + (st.src === s ? ' selected' : '') + '>' + esc(LIVE_SOURCES[s]) + ' (' + (srcCount[s] || 0) + ')</option>'; }).join('')
      + '</select></label>');
    var regs = Object.keys(regCount).sort(function (a, b) { return (regCount[b] - regCount[a]) || (a < b ? -1 : a > b ? 1 : 0); });
    h.push('<label class="lf-sel"><span>지역</span><select data-live="' + track + '-reg" aria-label="지역 필터">'
      + '<option value="all"' + (st.reg === 'all' ? ' selected' : '') + '>전체 지역 (' + pool.length + ')</option>'
      + regs.map(function (r) { return '<option value="' + esc(r) + '"' + (st.reg === r ? ' selected' : '') + '>' + esc(r) + ' (' + regCount[r] + ')</option>'; }).join('')
      + '</select></label>');
    h.push('</div>');
    h.push('<div class="lf-chips" role="group" aria-label="마감 임박 필터">' + [['all', '전체'], ['today', '오늘'], ['3', 'D-3'], ['7', 'D-7'], ['30', 'D-30']].map(function (x) {
      return '<button type="button" class="lf-chip' + (st.dday === x[0] ? ' on' : '') + '" data-action="live-dday" data-track="' + track + '" data-val="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>');
    h.push('</div>');
    return h.join('');
  }
  function renderScanFilterPanel() {
    // v8.7.3 — 기존 출처/지역/마감 필터는 접힘 패널로 보존(기본 화면은 3줄 스캔 유지)
    var st = state.liveG;
    var pool = LIVE_GENERAL;
    var srcCount = liveCountBy(pool, function (j) { return j.src; });
    var regCount = liveRegCounts(pool);
    var regs = Object.keys(regCount).sort(function (a, b) { return (regCount[b] - regCount[a]) || (a < b ? -1 : a > b ? 1 : 0); });
    var h = [];
    h.push('<div class="live-filters scan-filters" id="liveFiltersG">');
    h.push('<div class="lf-grid">');
    h.push('<label class="lf-sel"><span>출처</span><select data-live="general-src" aria-label="출처 필터">'
      + '<option value="all"' + (st.src === 'all' ? ' selected' : '') + '>전체 출처 (' + pool.length + ')</option>'
      + Object.keys(LIVE_SOURCES).map(function (x) { return '<option value="' + x + '"' + (st.src === x ? ' selected' : '') + '>' + esc(LIVE_SOURCES[x]) + ' (' + (srcCount[x] || 0) + ')</option>'; }).join('')
      + '</select></label>');
    h.push('<label class="lf-sel"><span>지역</span><select data-live="general-reg" aria-label="지역 필터">'
      + '<option value="all"' + (st.reg === 'all' ? ' selected' : '') + '>전체 지역 (' + pool.length + ')</option>'
      + regs.map(function (x) { return '<option value="' + esc(x) + '"' + (st.reg === x ? ' selected' : '') + '>' + esc(x) + ' (' + regCount[x] + ')</option>'; }).join('')
      + '</select></label>');
    h.push('</div>');
    h.push('<div class="lf-chips" role="group" aria-label="마감 임박 필터">' + [['all', '전체'], ['today', '오늘'], ['3', 'D-3'], ['7', 'D-7'], ['30', 'D-30']].map(function (x) {
      return '<button type="button" class="lf-chip' + (st.dday === x[0] ? ' on' : '') + '" data-action="live-dday" data-track="general" data-val="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>');
    h.push('</div>');
    return h.join('');
  }
  // =====================================================================
  // v8.7.4 홈 — 원문 판정 시그니처 카드 (품질 컷 5/9↑ 89건 · 판정 정렬 · 조건 미달 숨김)
  // =====================================================================
  var _pvCache = { sig: null, map: {} };
  function pvProfileSig() {
    var p = state.profile || {};
    // v8.7.4.7 — 허용 고용형태 · 장애 · 보훈도 시그니처에 포함(토글 시 _pvCache 즉시 무효화)
    // v8.7.4.11 — 희망지역 복수(regions) 포함
    return JSON.stringify([state.profileSet, p.presetId, p.age, p.gender, p.education, p.region, profileRegions(p), p.region_flexible, p.employment_allowed, p.experience_years, p.licenses, p.major, p.disability, p.veteran, p.military_service]);
  }
  function liveVerdictOf(id) {
    if (!state.profileSet) return null;
    var sig = pvProfileSig();
    if (_pvCache.sig !== sig) { _pvCache.sig = sig; _pvCache.map = {}; }
    if (Object.prototype.hasOwnProperty.call(_pvCache.map, id)) return _pvCache.map[id];
    var d = LIVE_PARSED_DIGEST[id];
    if (!d) return null;
    var v = pvVerdict(pvDigestReq(d, LIVE_BY_ID[id]), state.profile);
    _pvCache.map[id] = v;
    return v;
  }
  function homeQualityPool() {
    // 기본 홈 노출 = 판독 완료 + 품질 컷(확인됨 5/9 이상 · 실측 89/96)
    var out = [];
    for (var i = 0; i < LIVE_GENERAL.length; i++) {
      var j = LIVE_GENERAL[i], d = LIVE_PARSED_DIGEST[j.id];
      if (!d) continue;
      if ((d[PV_DI.OK] | 0) >= QUALITY_CUT_MIN) out.push(j);
    }
    return out;
  }
  function homePartialPool() {
    // 부분 추출(확인됨 4/9 이하 · 실측 7/96) — 기본 목록 제외 · '부분 추출 N건' 보기에서만
    var out = [];
    for (var i = 0; i < LIVE_GENERAL.length; i++) {
      var j = LIVE_GENERAL[i], d = LIVE_PARSED_DIGEST[j.id];
      if (!d) continue;
      if ((d[PV_DI.OK] | 0) < QUALITY_CUT_MIN) out.push(j);
    }
    return out;
  }
  function homeCondLabel() {
    if (!state.profileSet) return '';
    return isExamplePresetId(state.profile.presetId) ? ('예시 조건 ' + state.profile.presetId + '로 대조') : '내 조건으로 대조';
  }
  // v8.7.4.4 — 같은 날(D-DAY) 마감 시각(HH:MM) 경과 공고 숨김(홈 기본 목록 · 다가오는 일정 · 달력 · 마감 지남 집계 공용)
  //   · 마감 시각은 판독 다이제스트(TIME)에만 있다(live_jobs.js 의 deadline 은 날짜만).
  //   · 날짜만 있는 공고(시각 없음)는 당일 23:59까지 정상 표시한다.
  function liveDeadlineTime(j, digestMap) {
    var map = digestMap || LIVE_PARSED_DIGEST;
    var d = j ? map[j.id] : null;
    return d && d[PV_DI.TIME] ? String(d[PV_DI.TIME]) : '';
  }
  function liveDdayTimePast(j, now, digestMap) {
    if (!j || liveIsRolling(j)) return false;
    return isDdayTimePast(j.deadline, liveDeadlineTime(j, digestMap), now);
  }
  // v8.7.4.7 — 마감 날짜·시각이 지난 공고(지난 날짜 포함) 숨김. 날짜만 있는 공고는 당일 23:59까지 유효.
  function liveDeadlinePast(j, now, digestMap) {
    if (!j || liveIsRolling(j)) return false;
    return isDeadlinePast(j.deadline, liveDeadlineTime(j, digestMap), now);
  }
  function homeCompareLatest(a, b) {
    var sa = String(a.posted || ''), sb = String(b.posted || '');
    if (sa !== sb) return sa > sb ? -1 : 1;
    var da = String(a.deadline || ''), db = String(b.deadline || '');
    if (da !== db) return da < db ? -1 : 1;
    return liveCompare(a, b);
  }
  function homeFilteredJobs(includeFailed, now) {
    var st = state.liveG, today = todayStr();
    var nw = now || kstNow();
    var allMode = state.feedMode === 'all';
    // v8.7.4.20 — '맞춤 조건'(기본): 판독 품질 컷 통과 공고 중 조건 미달 숨김(기존 동작 그대로)
    //              '전체 공고': 활성 일반 공고 전체(판독 전·부분 추출·조건 미달 포함) — 직무 칩·검색·정렬과 함께 동작
    var pool = state.homePartial ? homePartialPool() : (allMode ? LIVE_GENERAL : homeQualityPool());
    var q = licNorm(st.q || '');
    var ff = state.fieldFilter || 'all';
    var list = [];
    for (var i = 0; i < pool.length; i++) {
      var j = pool[i];
      if (liveDeadlinePast(j, nw)) continue;   // v8.7.4.7 — 마감 날짜·시각이 지난 공고(지난 날짜 포함)는 기본 목록에서 숨김
      if (st.src !== 'all' && j.src !== st.src) continue;
      if (st.reg !== 'all' && liveRegList(j).indexOf(st.reg) === -1) continue;
      if (ff !== 'all' && jobFieldOf(j) !== ff) continue;   // v8.7.4.20 직무 필터 칩
      if (q && licNorm([j.title, j.org, j.cat, j.job].join(' ')).indexOf(q) === -1) continue;
      if (st.dday !== 'all') {
        var dd = liveDday(j, today);
        if (dd.rolling || dd.days == null || dd.days < 0) continue;
        if (st.dday === 'today') { if (dd.days !== 0) continue; }
        else { var n = Number(st.dday); if (!isFinite(n) || dd.days > n) continue; }
      }
      list.push(j);
    }
    // 정렬 칩: 마감임박순(기본 · 마감 지난 공고는 뒤로) / 최신순(등록일 최신)
    list.sort(state.homeSort === 'latest' ? homeCompareLatest : function (a, b) {
      var pa = (!liveIsRolling(a) && liveDday(a, today).past) ? 1 : 0;
      var pb = (!liveIsRolling(b) && liveDday(b, today).past) ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return liveCompare(a, b);
    });
    if (!state.homePartial && state.profileSet && !allMode) {
      // 판정 노출 순서: 지원 가능 → 확인 필요 → 조건 미달은 기본 목록에서 완전 숨김
      var rank = { avail: 0, check: 1, fail: 2 };
      var tagged = list.map(function (j, idx) { return { j: j, idx: idx, v: liveVerdictOf(j.id) }; });
      tagged = tagged.filter(function (x) { return x.v && (includeFailed || x.v.status !== PV_FAIL); });
      tagged.sort(function (a, b) { return (rank[a.v.status] - rank[b.v.status]) || (a.idx - b.idx); });
      list = tagged.map(function (x) { return x.j; });
    }
    return list;
  }
  // v8.7.4.20 — 타일 11종(경영·임원=임원 / 사무·행정=행정 / IT·전산=전산 …) · 옛 표기도 방어용으로 남긴다
  var TILE_TONE = { '임원': 't-fin', '행정': 't-admin', '전산': 't-facility', '연구': 't-research', '기술': 't-tech', '의료': 't-care', '복지': 't-welfare', '문화': 't-culture', '교육': 't-edu', '현장': 't-welfare', '기타': 't-admin', '시설': 't-facility', '운전': 't-tech', '급식': 't-welfare', '금융': 't-fin', '일반': 't-admin' };
  function homeBadgeHtml(v) {
    // v8.7.4.14 — data-badge: 첫 탭 때 1줄 툴팁(배지 종류당 1회 · 홈 카드 안에서만)
    if (!v) return '<span class="vd plain">원문 판독</span>';
    if (v.status === PV_AVAIL) return '<span class="vd ok" data-badge="avail">✓ 지원 가능</span>';
    if (v.status === PV_CHECK) return '<span class="vd chk" data-badge="check">? 확인 필요</span>';
    return '<span class="vd no" data-badge="fail">✗ 조건 미달</span>';
  }
  function homeDdayLine(j, d, today) {
    // v8.7.4.2 — 마감(D-DAY / D-N · 날짜)은 '✓ 지원 가능' 배지와 같은 높이·여백·굵기의 빨간 박스 필 배지로.
    //   D-DAY(today)는 진한 빨강(흰 글자), D-N(soon·far)은 연한 빨강, 마감 지남(past)·상시(rolling)는 회색.
    var dd = liveDday(j, today);
    if (dd.rolling) return '<span class="dl roll">상시 모집</span>';
    var tm = d && d[PV_DI.TIME] ? ' ' + esc(d[PV_DI.TIME]) : '';
    var cls = 'dl' + (dd.tone === 'today' ? ' due' : dd.tone === 'soon' ? ' soon' : dd.tone === 'past' ? ' past' : '');
    return '<span class="' + cls + '"><b>' + esc(dd.label) + '</b> · ' + esc(shortDateKo(j.deadline)) + tm + '</span>';
  }
  // ---------- v8.7.4.12 관심 기관 찜 ↔ 공고 1건 북마크 (위치·아이콘·문구 3중 분리) ----------
  var SVG_STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2l2.68 5.43 6 .88-4.34 4.23 1.02 5.97L12 16.9l-5.36 2.81 1.02-5.97L3.32 9.51l6-.88z"/></svg>';
  var SVG_STAR_ON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3.2l2.68 5.43 6 .88-4.34 4.23 1.02 5.97L12 16.9l-5.36 2.81 1.02-5.97L3.32 9.51l6-.88z"/></svg>';
  var SVG_BM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.6h11a1 1 0 0 1 1 1V21l-6.5-4.2L5.5 21V4.6a1 1 0 0 1 1-1z"/></svg>';
  var SVG_BM_ON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 3.6h11a1 1 0 0 1 1 1V21l-6.5-4.2L5.5 21V4.6a1 1 0 0 1 1-1z"/></svg>';
  function bookmarkSvg(on) { return on ? SVG_BM_ON : SVG_BM; }
  function isOrgFollowed(org) {
    var n = orgNorm(org);
    if (!n) return false;
    var list = state.followedOrgs || [];
    for (var i = 0; i < list.length; i++) if (orgNorm(list[i]) === n) return true;
    return false;
  }
  function orgFavBtnHtml(org) {
    // 좌측 · 기관명 바로 옆: ☆ 기관 찜 ↔ ★ 관심 기관 (앰버 별 · 인라인 SVG)
    var name = String(org || '').replace(/\s+/g, ' ').trim();
    if (!name) return '';
    var on = isOrgFollowed(name);
    var label = on ? '관심 기관에서 빼기' : '관심 기관에 담기';
    return '<button type="button" class="orgfav' + (on ? ' on' : '') + '" data-action="org-fav" data-org="' + esc(name) + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc(name + ' ' + label) + '">'
      + '<span class="of-ic" aria-hidden="true">' + (on ? SVG_STAR_ON : SVG_STAR) + '</span>' + (on ? '관심 기관' : '기관 찜') + '</button>';
  }
  function orgFavChipHtml(org) {
    // 내 조건 선택 칩: ★ 이름 ×
    var name = String(org || '').replace(/\s+/g, ' ').trim();
    return '<span class="held org-held"><span class="oh-star" aria-hidden="true">' + SVG_STAR_ON + '</span><span class="oh-name">' + esc(name) + '</span>'
      + '<button type="button" data-action="org-remove" data-org="' + esc(name) + '" aria-label="' + esc(name) + ' 관심 기관에서 빼기">×</button></span>';
  }
  function homeStarHtml(j) {
    // 우측 상단 북마크 — 이 공고 1건만 관심 공고로 저장(기관 찜과 별개 상태 · 파란 채움/외곽선)
    var on = isLiveLiked(j.id);
    return '<button type="button" class="bm' + (on ? ' on' : '') + '" data-action="live-star" data-lid="' + esc(j.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + (on ? '이 공고를 관심 공고에서 빼기' : '이 공고를 관심 공고에 담기') + '">' + bookmarkSvg(on) + '</button>';
  }
  function homeHeroHtml() {
    // v8.7.4.12 — 홈 첫 줄 히어로 카피(3초 안에 제품 정체성) · v8.7.4.11 대조 문구는 서브라인으로 유지
    return '<div class="home-hero" id="homeHero">'
      + '<h1 class="hh-title">조건 입력 한 번으로,<br>지원 가능한 공고만</h1>'
      + '<div class="hh-sub"><span class="intro-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/><path d="m10 14 2 2 4-4"/></svg></span>'
      + '<span class="hh-subtx">첨부공고문과 <b>내 조건 바로 대조해드려요</b></span></div>'
      + '</div>';
  }
  function followedActiveList(now) {
    return followedActiveJobs(LIVE_JOBS, state.followedOrgs, { now: now || kstNow(), digest: LIVE_PARSED_DIGEST });
  }
  function followChipRowHtml(now) {
    // v8.7.4.12 — 홈 상단 ★ 관심 기관 필터 칩 (켜면 찜한 기관 공고 전부 · 조건 판정과 무관)
    var on = !!state.followedOnly;
    var n = followedActiveList(now).length;
    var followedN = (state.followedOrgs || []).length;
    return '<div class="follow-row" id="homeFollowRow">'
      + '<button type="button" class="follow-chip' + (on ? ' on' : '') + '" id="followChip" data-action="followed-toggle" aria-pressed="' + (on ? 'true' : 'false') + '">'
      + '<span class="fc-ic" aria-hidden="true">' + (on ? SVG_STAR_ON : SVG_STAR) + '</span>관심 기관 <span class="fc-n" id="followChipN">' + fmtNum(n) + '</span></button>'
      + '<span class="follow-hint">' + (followedN ? '찜한 기관 공고는 조건과 상관없이 전부 보여요' : '내 조건에서 가고 싶은 기관을 찜해 보세요') + '</span>'
      + '</div>';
  }
  // ---------- v8.7.4.14 첫 진입 접근성 — 1분 CTA 카드 · 3단계 진행 바 ----------
  function guideHasSaved() {
    return (liveMarkedCount() > 0) || (Object.keys(state.statuses || {}).length > 0);
  }
  function updateFirstGuideProgress() {
    // step 2 '맞는 공고 확인' — 조건을 저장한 사용자가 홈 결과를 보는 순간 완료
    // step 3 '마감 저장' — 공고를 관심·지원으로 저장한 순간 완료
    var g = state.firstGuide || (state.firstGuide = { s2: 0, s3: 0, dismissed: 0 });
    var changed = false;
    if (coreConditionsSet(state.profile) && !g.s2) { g.s2 = 1; changed = true; }
    if (!g.s3 && guideHasSaved()) { g.s3 = 1; changed = true; }
    if (changed) saveFirstGuide();
    return g;
  }
  function firstTimeGuideHtml() {
    // 조건 미완료(기본 빈 프로필)일 때만 홈 상단에 잠깐 보이는 첫 진입 안내 — 완료·닫기(×) 시 자동 숨김
    var g = state.firstGuide || { s2: 0, s3: 0, dismissed: 0 };
    var st = firstGuideState(state.profile, g, { hasSaved: guideHasSaved() });
    if (!st.visible) return '';
    var steps = [[1, '조건 입력'], [2, '맞는 공고 확인'], [3, '마감 저장']];
    var h = [];
    h.push('<section class="first-guide" id="firstGuide" aria-label="처음 시작 안내">');
    h.push('<div class="fg-steps" id="homeGuideSteps" role="list">');
    for (var i = 0; i < steps.length; i++) {
      var n = steps[i][0], lab = steps[i][1];
      var done = n === 1 ? st.s1 : (n === 2 ? st.s2 : st.s3);
      var cls = 'fg-step' + (done ? ' done' : (st.active === n ? ' on' : ''));
      if (i) h.push('<span class="fg-arrow" aria-hidden="true">→</span>');
      h.push('<span class="' + cls + '" role="listitem" data-fg-step="' + n + '"' + (st.active === n ? ' aria-current="step"' : '') + '><i class="fg-n">' + (done ? '✓' : n) + '</i> ' + lab + '</span>');
    }
    h.push('<button type="button" class="fg-x" data-action="guide-dismiss" aria-label="처음 시작 안내 닫기">✕</button>');
    h.push('</div>');
    if (!st.s1) {
      h.push('<button type="button" class="fg-cta" id="firstCta" data-action="goto-profile">'
        + '<span class="fg-cta-t">내 조건 1분 입력하고 지원 가능한 공고만 보기 <b aria-hidden="true">→</b></span>'
        + '<span class="fg-cta-s">나이·학력·지역만 고르면 끝! (입력 즉시 저장돼요)</span></button>');
    }
    h.push('</section>');
    return h.join('');
  }
  // ---------- v8.7.4.14 0건 원탭 출구 카드 ----------
  function zeroEscapeHtml() {
    var plan = zeroEscapePlan(state.profile, state.liveG);
    var h = [];
    h.push('<div class="live-empty zero-escape" id="zeroEscape"><b>조건에 맞는 공고가 없어요</b>'
      + '<span>조건을 조금만 넓히면 금방 찾을 수 있어요.</span><div class="ze-btns" role="group" aria-label="조건 넓히기">');
    for (var i = 0; i < plan.length; i++) {
      h.push('<button type="button" class="ze-btn' + (i === 0 ? ' primary' : '') + '" data-action="zero-escape" data-key="' + esc(plan[i].key) + '">' + esc(plan[i].label) + '</button>');
    }
    h.push('</div></div>');
    return h.join('');
  }
  function followedCardHtml(j, today) {
    // 관심 기관 보기 카드 — 조건과 무관하게 전부 표시 · 지원 가능이 아니면 부족/확인 조건 1줄
    var d = LIVE_PARSED_DIGEST[j.id] || null;
    var v = state.profileSet ? liveVerdictOf(j.id) : null;
    var gap = followedGapHint(j, LIVE_PARSED_DIGEST, state.profileSet ? state.profile : null);
    var gapCls = !state.profileSet || !d ? 'plain' : (v && v.status === PV_FAIL ? 'no' : 'chk');
    var gapKind = v ? v.status : (d ? 'parsed' : 'unparsed');
    var tile = d ? (d[PV_DI.TILE] || jobFieldTile(j)) : jobFieldTile(j);
    var emp = liveEmpOf(j);
    var h = [];
    h.push('<article class="lcard v874 fcard" role="button" tabindex="0" data-action="open-live" data-lid="' + esc(j.id) + '" data-src="' + esc(j.src) + '" data-reg="' + esc(j.reg) + '" data-track="' + esc(j.track) + '" data-vs="' + esc(v ? v.status : '') + '" aria-label="' + esc((j.org || '') + ' ' + (j.title || '') + ' 상세 보기') + '">');
    h.push('<div class="tile ' + (TILE_TONE[tile] || 't-admin') + '">' + esc(tile || '공고') + '</div>');
    h.push('<div class="cbody">');
    h.push('<div class="crow1">' + (v ? homeBadgeHtml(v) : (d ? '<span class="vd plain">원문 판독</span>' : '<span class="vd plain">원문 확인</span>')) + homeDdayLine(j, d || [], today) + homeStarHtml(j) + '</div>');
    h.push('<div class="orgrow"><span class="org">' + esc(j.org || '기관 미상') + '</span>' + orgFavBtnHtml(j.org) + '</div>');
    h.push('<div class="title">' + esc(j.title || '(제목 없음)') + '</div>');
    if (j.job) h.push('<div class="sub-unit"><span class="su-l">모집단위</span>' + esc(prettyUnitName(j.job)) + '</div>');
    if (gap) h.push('<div class="gap-hint ' + gapCls + '" data-gap="' + esc(gapKind) + '">' + esc(gap) + '</div>');
    if (d) {
      h.push('<div class="facts">'
        + '<div class="fact"><span class="fk">채용</span><span class="fv">' + esc(d[PV_DI.COUNT] || '—') + '</span></div>'
        + '<div class="fact"><span class="fk">급여</span><span class="fv">' + esc(d[PV_DI.PAYCARD] || '—') + '</span></div>'
        + '<div class="fact"><span class="fk">지역</span><span class="fv">' + esc(d[PV_DI.REG_SHORT] || liveRegOf(j)) + '</span></div>'
        + '<div class="fact"><span class="fk">근무</span><span class="fv">' + esc(d[PV_DI.HOURS] || '—') + '</span></div>'
        + '</div>');
    } else {
      h.push('<div class="facts two">'
        + '<div class="fact"><span class="fk">근무지</span><span class="fv">' + esc(liveRegOf(j)) + '</span></div>'
        + '<div class="fact"><span class="fk">고용</span><span class="fv">' + esc(emp.text || '원문 확인') + '</span></div>'
        + '</div>');
    }
    var ev = d ? (d[PV_DI.EV] | 0) : 0;
    h.push('<div class="cfoot">'
      + (j.track === 'license_fact' ? '<span class="dr lic">교사·면허직 공고</span>' : (v && v.status !== PV_AVAIL ? '<span class="dr">내 조건 판정: ' + esc(PV_LABEL[v.status] || '') + '</span>' : ''))
      + '<span class="link">' + (ev > 0 ? '원문 근거 ' + ev + '개 ›' : '공고 상세 ›') + '</span></div>');
    h.push('</div></article>');
    return h.join('');
  }
  function renderFollowedOrgSection(today, now) {
    // v8.7.4.12 — ★ 관심 기관 필터 ON: 찜한 기관의 마감 전 공고 전부(판정·트랙 무관) + 부족 조건 1줄
    var followed = state.followedOrgs || [];
    var h = [];
    h.push('<section class="live-sec scan-sec v874 followed-sec" id="followedSec" aria-label="관심 기관 공고">');
    if (!followed.length) {
      h.push('<div class="live-empty follow-empty" id="followedEmpty"><b>아직 관심 기관이 없어요</b>'
        + '<span>내 조건에서 가고 싶은 기관을 검색해 찜해 두면, 자격 요건과 상관없이 그 기관 공고를 빠짐없이 모아 보여 드려요.</span>'
        + '<div class="ze-btns"><button type="button" class="ze-btn primary" data-action="goto-followed-profile">내 조건에서 관심 기관 추가</button>'
        + '<button type="button" class="ze-btn" data-action="followed-off">관심 기관 해제</button></div></div>');
      h.push('</section>');
      return h.join('');
    }
    var jobsAll = followedActiveList(now);
    // v8.7.4.20 — ★ 관심 기관 보기에서도 직무 필터 칩이 함께 동작(찜한 기관 공고를 직무로 좁혀 본다)
    h.push(renderFieldChipsHtml());
    var jobs = (state.fieldFilter && state.fieldFilter !== 'all') ? filterJobsByField(jobsAll, state.fieldFilter) : jobsAll;
    var total = jobs.length;
    var shown = jobs.slice(0, state.followedLimit || LIVE_PAGE_SIZE);
    h.push('<div class="follow-head"><div class="fh-l"><span class="fh-ic" aria-hidden="true">' + SVG_STAR_ON + '</span><b>관심 기관</b> <span class="fh-n" id="followedTotal">' + fmtNum(total) + '건</span></div>'
      + '<span class="fh-r">' + fmtNum(followed.length) + '곳 찜 · 조건과 상관없이 전부' + ((state.fieldFilter && state.fieldFilter !== 'all') ? (' · ' + esc(state.fieldFilter)) : '') + '</span></div>');
    if (!total) {
      // v8.7.4.14 — ★ 관심 기관 필터가 0건일 때 원탭 출구(관심 기관 해제)
      h.push('<div class="live-empty" id="followedEmpty"><b>찜한 기관의 진행 중인 공고가 없어요</b><span>새 공고가 올라오면 여기에 모여요.</span>'
        + '<div class="ze-btns"><button type="button" class="ze-btn primary" data-action="followed-off">관심 기관 해제</button>'
        + '<button type="button" class="ze-btn" data-action="goto-followed-profile">관심 기관 관리</button></div></div>');
    } else {
      h.push('<div class="live-cards v874-cards" id="followedCards">');
      for (var i = 0; i < shown.length; i++) h.push(followedCardHtml(shown[i], today));
      h.push('</div>');
      if (total > shown.length) {
        var remain = Math.min(LIVE_PAGE_SIZE, total - shown.length);
        h.push('<button type="button" class="live-more" data-action="followed-more">더 보기 <span class="lm-n">' + fmtNum(shown.length) + ' / ' + fmtNum(total) + '</span> · ' + remain + '건 더</button>');
      } else {
        h.push('<div class="live-end">' + fmtNum(total) + '건 모두 표시했어요</div>');
      }
    }
    h.push('<div class="foot-note">관심 기관 공고는 내 조건 판정과 상관없이 마감 전 공고를 모두 보여 드려요 · 저장은 이 브라우저에만</div>');
    h.push('</section>');
    return h.join('');
  }
  function homeCardHtml(j, today) {
    var d = LIVE_PARSED_DIGEST[j.id] || [];
    var req = pvDigestReq(d);
    var v = state.profileSet ? liveVerdictOf(j.id) : null;
    var tile = d[PV_DI.TILE] || jobFieldTile(j);
    var fld = jobFieldOf(j);
    // v8.7.4.1 핫픽스: '✓ 지원 가능' 카드에서는 배지·미니 체크('학력 ✓ · 경력 ✓')와 중복되는 초록 한 줄('확인된 요건 모두 충족…')을 그리지 않는다.
    // v8.7.4.2: 같은 이유로 '✓ 지원 가능' 카드에서는 미니 체크 행(.minis '학력 ✓ · 경력 ✓')도 그리지 않는다(배지가 자격을 대신 · 상세 1:1 대조·원문 근거는 유지).
    // pvVerdict.core 는 상세 시트 배너에서 그대로 쓰고, '? 확인 필요' 1줄 사유·미니 체크는 카드에 유지한다.
    var core = v ? (v.status === PV_AVAIL ? '' : v.core) : pvFactLine(req);
    var coreCls = v ? (v.status === PV_FAIL ? 'no' : 'chk') : '';
    var h = [];
    h.push('<article class="lcard v874" role="button" tabindex="0" data-action="open-live" data-lid="' + esc(j.id) + '" data-src="' + esc(j.src) + '" data-reg="' + esc(j.reg) + '" data-track="general" data-vs="' + esc(v ? v.status : '') + '" aria-label="' + esc((j.org || '') + ' ' + (j.title || '') + ' 상세 보기') + '">');
    h.push('<div class="tile ' + (TILE_TONE[tile] || 't-admin') + '">' + esc(tile) + '</div>');
    h.push('<div class="cbody">');
    h.push('<div class="crow1">' + homeBadgeHtml(v) + homeDdayLine(j, d, today) + homeStarHtml(j) + '</div>');
    h.push('<div class="orgrow"><span class="org">' + esc(j.org || '기관 미상') + '</span>' + orgFavBtnHtml(j.org) + '</div>');
    h.push('<div class="title">' + esc(j.title || '(제목 없음)') + '</div>');
    // v8.7.4.20 #37550 — ③ 모집단위명: 공고 이름 바로 아래 보조 줄(API 직무명이 있을 때만)
    if (j.job) h.push('<div class="sub-unit"><span class="su-l">모집단위</span>' + esc(prettyUnitName(j.job)) + '</div>');
    // v8.7.4.20 — 고위직(경영·임원)은 '임원·개방형' 라벨 + 판독 경력 요건이 명확한 고경력(5년+)이면 '고경력 7~10년+' 한눈 요약
    if (fld === '경영·임원' || tile === '임원') {
      var sinfo = (d[PV_DI.EXP_T] === 0) ? pvSeniorInfo(d[PV_DI.EXP_X] || '') : null;
      h.push('<div class="exec-hint"><span class="ex-lab">임원·개방형</span>' + (sinfo ? '<span class="ex-yr">' + esc(pvSeniorLabel(sinfo)) + '</span>' : '') + '</div>');
    }
    if (core) h.push('<div class="core' + (coreCls ? ' ' + coreCls : '') + '">' + esc(core) + '</div>');
    h.push('<div class="facts">'
      + '<div class="fact"><span class="fk">채용</span><span class="fv">' + esc(d[PV_DI.COUNT] || '—') + '</span></div>'
      + '<div class="fact"><span class="fk">급여</span><span class="fv">' + esc(d[PV_DI.PAYCARD] || '—') + '</span></div>'
      + '<div class="fact"><span class="fk">지역</span><span class="fv">' + esc(d[PV_DI.REG_SHORT] || liveRegOf(j)) + '</span></div>'
      + '<div class="fact"><span class="fk">근무</span><span class="fv">' + esc(d[PV_DI.HOURS] || '—') + '</span></div>'
      + '</div>');
    if (v && v.status !== PV_AVAIL && v.minis && v.minis.length) {
      h.push('<div class="minis">' + v.minis.map(function (m) { return '<span class="mini ' + m.cls + '">' + esc(m.text) + '</span>'; }).join('') + '</div>');
    }
    // v8.7.4.3 — 홈 카드 하단에서 감점 0인 '제한문구 없음 N건'은 뺀다(원문 근거 안에 이미 포함).
    //   진짜 확인이 필요한 '원문 직접 확인 N건'(NEED − LIM, 상세 시트 미기재·미추출 주황 건수와 동일)만 있을 때 주황으로 남기고,
    //   '원문 근거 N개 ›'는 왼쪽이 비어도 오른쪽에 붙인다(CSS margin-left:auto).
    var lim = d[PV_DI.LIM] | 0, ev = d[PV_DI.EV] | 0;
    var direct = Math.max(0, (d[PV_DI.NEED] | 0) - lim);
    h.push('<div class="cfoot">'
      + (direct > 0 ? '<span class="dr">원문 직접 확인 ' + direct + '건</span>' : '')
      + '<span class="link">' + (ev > 0 ? '원문 근거 ' + ev + '개 ›' : '공고 상세 ›') + '</span></div>');
    h.push('</div></article>');
    return h.join('');
  }
  function homePartialCardHtml(j, today) {
    var d = LIVE_PARSED_DIGEST[j.id] || [];
    var ok = d[PV_DI.OK] | 0;
    var dd = liveDday(j, today);
    var core = '확인된 항목이 적어요 — 원문에서 직접 확인';
    var tile = d[PV_DI.TILE] || jobFieldTile(j);
    var h = [];
    h.push('<article class="lcard v874 partial" role="button" tabindex="0" data-action="open-live" data-lid="' + esc(j.id) + '" data-track="general" aria-label="' + esc((j.org || '') + ' ' + (j.title || '') + ' 상세 보기') + '">');
    h.push('<div class="tile ' + (TILE_TONE[tile] || 't-admin') + '">' + esc(tile) + '</div>');
    h.push('<div class="cbody">');
    h.push('<div class="crow1"><span class="vd pm">부분 추출</span>' + homeDdayLine(j, d, today) + homeStarHtml(j) + '</div>');
    h.push('<div class="orgrow"><span class="org">' + esc(j.org || '기관 미상') + '</span>' + orgFavBtnHtml(j.org) + '</div>');
    h.push('<div class="title">' + esc(j.title || '(제목 없음)') + '</div>');
    if (j.job) h.push('<div class="sub-unit"><span class="su-l">모집단위</span>' + esc(prettyUnitName(j.job)) + '</div>');
    h.push('<div class="core">' + esc(core) + '</div>');
    var hasDt = !dd.rolling;
    h.push('<div class="facts two">'
      + '<div class="fact"><span class="fk">모집분야</span><span class="fv">' + esc(d[PV_DI.TILE] || '—') + '</span></div>'
      + '<div class="fact"><span class="fk">마감</span><span class="fv">' + (hasDt ? esc(shortDateKo(j.deadline)) + (d[PV_DI.TIME] ? ' ' + esc(d[PV_DI.TIME]) : '') : '상시') + '</span></div>'
      + '</div>');
    h.push('<div class="cfoot"><span>기본 목록 제외 · 원문에서 확인</span><span class="link">원문 ›</span></div>');
    h.push('</div></article>');
    return h.join('');
  }
  // v8.7.4.20 — '전체 공고' 모드 카드 라우터: 판독 전 → 원문 확인 카드 · 부분 추출 → 부분 추출 카드 · 품질 컷 통과 → 판정 카드
  function homeCardFor(j, today) {
    var d = LIVE_PARSED_DIGEST[j.id];
    if (!d) return homeRawCardHtml(j, today);
    if ((d[PV_DI.OK] | 0) < QUALITY_CUT_MIN) return homePartialCardHtml(j, today);
    return homeCardHtml(j, today);
  }
  function homeRawCardHtml(j, today) {
    // v8.7.4.20 — '전체 공고' 모드 전용: 첨부 판독 전 활성 공고 카드(판정 배지 대신 '원문 확인' · 타일은 직무 분류)
    var tile = jobFieldTile(j);
    var emp = liveEmpOf(j);
    var pay = livePayText(j);
    var h = [];
    h.push('<article class="lcard v874 raw" role="button" tabindex="0" data-action="open-live" data-lid="' + esc(j.id) + '" data-src="' + esc(j.src) + '" data-reg="' + esc(j.reg) + '" data-track="general" data-vs="" aria-label="' + esc((j.org || '') + ' ' + (j.title || '') + ' 상세 보기') + '">');
    h.push('<div class="tile ' + (TILE_TONE[tile] || 't-admin') + '">' + esc(tile) + '</div>');
    h.push('<div class="cbody">');
    h.push('<div class="crow1"><span class="vd plain">원문 확인</span>' + homeDdayLine(j, [], today) + homeStarHtml(j) + '</div>');
    h.push('<div class="orgrow"><span class="org">' + esc(j.org || '기관 미상') + '</span>' + orgFavBtnHtml(j.org) + '</div>');
    h.push('<div class="title">' + esc(j.title || '(제목 없음)') + '</div>');
    if (j.job) h.push('<div class="sub-unit"><span class="su-l">모집단위</span>' + esc(prettyUnitName(j.job)) + '</div>');
    h.push('<div class="core">첨부 공고문 판독 전 — 요건은 원문에서 확인</div>');
    h.push('<div class="facts two">'
      + '<div class="fact"><span class="fk">근무지</span><span class="fv">' + esc(liveRegOf(j)) + '</span></div>'
      + '<div class="fact"><span class="fk">고용</span><span class="fv">' + esc(emp.text || '원문 확인') + '</span></div>'
      + '</div>');
    h.push('<div class="cfoot">' + (pay ? '<span class="dr">' + esc(pay) + '</span>' : '') + '<span class="link">공고 상세 ›</span></div>');
    h.push('</div></article>');
    return h.join('');
  }
  function homeListWrapHtml(now) {
    var st = state.liveG;
    var allMode = state.feedMode === 'all';
    var filtered = homeFilteredJobs(false, now);
    var total = filtered.length;
    var shown = filtered.slice(0, st.limit);
    var ffOn = !!(state.fieldFilter && state.fieldFilter !== 'all');
    var hasFilter = !!(st.q || st.src !== 'all' || st.reg !== 'all' || st.dday !== 'all' || ffOn);
    var partialN = homePartialCount(LIVE_GENERAL, LIVE_PARSED_DIGEST, now);
    var today = todayStr();
    var h = [];
    var cntTxt;
    if (state.homePartial) {
      cntTxt = '<b id="liveGShown">' + fmtNum(total) + '</b>건 · 부분 추출 · 기본 목록 제외';
    } else {
      // v8.7.4.13 — 내부 판독 품질 기준(품질 컷 5/9↑) 문구 제거: 건수만 간단하게
      cntTxt = '<b id="liveGShown">' + fmtNum(total) + '</b>건';
      if (allMode) cntTxt += ' · 전체 공고';
      if (ffOn) cntTxt += ' · ' + esc(state.fieldFilter);
      if (st.q) cntTxt += ' · 검색어 “' + esc(st.q) + '”';
      if (shown.length < total) cntTxt += ' · ' + fmtNum(shown.length) + '건 표시';
    }
    var right = '';
    if (!state.homePartial) {
      right += '<span class="cond-chip' + (state.profileSet ? ' on' : '') + '">' + (state.profileSet ? esc(homeCondLabel()) : '내 조건 입력 전') + '</span>';
      if (partialN > 0 && !hasFilter && !allMode) right += '<button type="button" class="link-btn partial-link" data-action="home-partial">부분 추출 ' + partialN + '건 ›</button>';
    }
    h.push('<div class="live-meta scan-meta"><span class="meta-l">' + cntTxt + '</span><span class="meta-r">' + right
      + (hasFilter ? '<button type="button" class="link-btn" data-action="live-reset" data-track="general">필터 초기화</button>' : '') + '</span></div>');
    if (!state.homePartial && state.profileSet) {
      var nA = 0, nC = 0, nF = 0;
      var fullList = homeFilteredJobs(true, now);
      for (var fi2 = 0; fi2 < fullList.length; fi2++) { var vf = liveVerdictOf(fullList[fi2].id); if (vf && vf.status === PV_AVAIL) nA++; else if (vf && vf.status === PV_CHECK) nC++; else if (vf && vf.status === PV_FAIL) nF++; }
      h.push('<div class="scan-counts" id="homeVerdictCounts">지원 가능 <b>' + nA + '</b> · 확인 필요 <b>' + nC + '</b>'
        + (allMode ? (' · 조건 미달 <b>' + nF + '</b>' + ((total - nA - nC - nF) > 0 ? ' · 판독 전 <b>' + (total - nA - nC - nF) + '</b>' : '')) : (nF > 0 ? ' · 조건 미달 ' + nF + '건은 기본 목록에서 숨김' : '')) + '</div>');
    }
    if (!shown.length) {
      if (state.profileSet && !state.homePartial && !allMode && !ffOn) {
        // v8.7.4.14 — 0건일 때 원탭 출구 카드(지금 막고 있는 요인에 맞는 버튼만)
        h.push(zeroEscapeHtml());
      } else {
        var emptyMsg;
        if (hasFilter) emptyMsg = '검색어·직무·출처·지역·마감 필터를 바꾸거나 필터 초기화를 눌러 주세요.';
        else emptyMsg = '표시할 공고가 없어요.';
        h.push('<div class="live-empty"><b>조건에 맞는 공고가 없어요</b><span>' + emptyMsg + '</span>'
          + (hasFilter ? '<button type="button" class="link-btn" data-action="live-reset" data-track="general">필터 초기화</button>' : '') + '</div>');
      }
    } else {
      h.push('<div class="live-cards v874-cards" id="liveGCards">');
      for (var k = 0; k < shown.length; k++) h.push(state.homePartial ? homePartialCardHtml(shown[k], today) : homeCardFor(shown[k], today));
      h.push('</div>');
    }
    if (total > shown.length) {
      var remain = Math.min(LIVE_PAGE_SIZE, total - shown.length);
      h.push('<button type="button" class="live-more" data-action="live-more" data-track="general">더 보기 <span class="lm-n">' + fmtNum(shown.length) + ' / ' + fmtNum(total) + '</span> · ' + remain + '건 더</button>');
    } else if (total > 0) {
      h.push('<div class="live-end">' + fmtNum(total) + '건 모두 표시했어요</div>');
    }
    return h.join('');
  }
  // v8.7.4.20 — 홈 2모드 토글(맞춤 조건 | 전체 공고 · Toss풍 세그먼트) + 직무 필터 칩(가로 스크롤 1줄)
  function renderFeedModeHtml() {
    var m = state.feedMode === 'all' ? 'all' : 'match';
    return '<div class="feed-mode seg" id="feedMode" role="group" aria-label="공고 보기 모드">'
      + '<button type="button" class="' + (m === 'match' ? 'on' : '') + '" data-action="feed-mode" data-val="match" aria-pressed="' + (m === 'match' ? 'true' : 'false') + '">맞춤 조건</button>'
      + '<button type="button" class="' + (m === 'all' ? 'on' : '') + '" data-action="feed-mode" data-val="all" aria-pressed="' + (m === 'all' ? 'true' : 'false') + '">전체 공고</button>'
      + '</div>';
  }
  function renderFieldChipsHtml() {
    var cur = state.fieldFilter || 'all';
    var h = [];
    h.push('<div class="field-chips" id="fieldChips" role="group" aria-label="직무 필터">');
    h.push('<button type="button" class="field-chip' + (cur === 'all' ? ' on' : '') + '" data-action="field-filter" data-val="all" aria-pressed="' + (cur === 'all' ? 'true' : 'false') + '">전체</button>');
    for (var i = 0; i < JOB_FIELDS.length; i++) {
      var f = JOB_FIELDS[i], on = cur === f;
      h.push('<button type="button" class="field-chip' + (on ? ' on' : '') + '" data-action="field-filter" data-val="' + esc(f) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(f) + '</button>');
    }
    h.push('</div>');
    return h.join('');
  }
  function renderLiveScanSection(today, now) {
    var st = state.liveG;
    var hasFilter = !!(st.src !== 'all' || st.reg !== 'all' || st.dday !== 'all');
    var h = [];
    if (state.homePartial) {
      h.push('<section class="live-sec scan-sec v874" id="liveGeneralSec" aria-label="부분 추출 공고">');
      h.push('<div class="partial-head"><button type="button" class="link-btn" data-action="home-partial-back">‹ 홈으로</button><b>부분 추출 ' + homeFilteredJobs(false, now).length + '건</b></div>');
      h.push('<p class="partial-note">첨부 공고문에서 확인된 항목이 적은 공고예요. 기본 목록에는 넣지 않고 여기서만 보여 드려요 — 요건은 원문에서 직접 확인해 주세요.</p>');
      h.push('<div id="liveGListWrap">' + homeListWrapHtml(now) + '</div>');
      h.push('</section>');
      return h.join('');
    }
    h.push('<section class="live-sec scan-sec v874" id="liveGeneralSec" aria-label="공고 판정 카드">');
    h.push('<div class="search-row">');
    h.push('<div class="search-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>'
      + '<input class="scan-q" id="liveGQ" type="search" autocomplete="off" placeholder="공고명 · 기관 검색" value="' + esc(st.q) + '" data-live-input="general" aria-label="공고 검색">'
      + '<button type="button" class="scan-filter-btn' + (hasFilter ? ' on' : '') + '" id="scanFilterBtn" data-action="scan-filter-toggle" aria-expanded="' + (state.scanFilterOpen ? 'true' : 'false') + '" aria-label="출처·지역·마감 필터">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.2"/><circle cx="8" cy="17" r="2.2"/></svg>'
      + (hasFilter ? '<i class="dot"></i>' : '') + '</button></div>');
    h.push('<button type="button" class="cond-btn" data-action="goto-profile" aria-label="내 조건 설정으로 이동">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.4"/><circle cx="8" cy="17" r="2.4"/></svg>내 조건</button>');
    h.push('</div>');
    // v8.7.4.20 — 홈 보기 모드 토글(맞춤 조건 | 전체 공고) + 직무 필터 칩(가로 스크롤 1줄) — 검색줄 바로 아래
    h.push(renderFeedModeHtml());
    h.push(renderFieldChipsHtml());
    // ① 상시 차별점 1줄 → v8.7.4.12 홈 첫 줄 히어로(homeHeroHtml)의 서브라인으로 이동(중복 제거 · 문구 그대로)
    // ② 정렬 칩 2개만 (상단 탭 제거)
    h.push('<div class="sort-chips" role="group" aria-label="공고 정렬">');
    [['deadline', '마감임박순'], ['latest', '최신순']].forEach(function (o) {
      var on = (state.homeSort || 'deadline') === o[0];
      h.push('<button type="button" class="sort-chip' + (on ? ' on' : '') + '" data-action="home-sort" data-val="' + o[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o[1] + '</button>');
    });
    h.push('</div>');
    if (state.scanFilterOpen) h.push(renderScanFilterPanel());
    // v8.7.4.2 — SPEC UP 카드를 실시간 홈에도 바로(정렬 칩 아래 · 목록 메타 위). 조건 입력 + 후보 1개 이상일 때만.
    h.push(specupLiveCardHtml());
    h.push('<div id="liveGListWrap">' + homeListWrapHtml(now) + '</div>');
    // v8.7.4.20 #37526 — 이 라벨의 '지원 가능 N'은 과거 43공고 스냅샷(beta_jobs.js)이 아니라 실시간 홈 판정에서 센다
    var legLabel = '원문 판정 43공고 · 스펙업 추천 보기';
    if (state.profileSet) {
      var cc = 0, legList = homeFilteredJobs(true, now);
      for (var li = 0; li < legList.length; li++) { var lv = liveVerdictOf(legList[li].id); if (lv && lv.status === PV_AVAIL) cc++; }
      legLabel = '내 조건 맞춤 판정(지원 가능 ' + cc + ') · 원문 판정 43공고 · 스펙업 추천 보기';
    }
    h.push('<button type="button" class="scan-legacy-btn" data-action="home-legacy">' + esc(legLabel) + ' ›</button>');
    h.push('<div class="foot-note">수집 ' + esc(LIVE_N.snapshot) + ' · 판독 ' + fmtNum(homeQualityPool().length) + '건 · 저장은 이 브라우저에만</div>');
    h.push('</section>');
    return h.join('');
  }
  function renderLicenseRuleChips() {
    var st = state.liveL;
    var chips = [['all', '전체', LIVE_N.license], ['teacher', '교사', LIVE_N.teacher], ['pro_license', '전문면허직', LIVE_N.pro]];
    return '<div class="live-chips" id="liveLRuleChips" role="group" aria-label="교사·면허직 구분">' + chips.map(function (x) {
      return '<button type="button" class="live-rule-chip' + (st.rule === x[0] ? ' on' : '') + '" data-action="live-rule" data-val="' + x[0] + '" aria-pressed="' + (st.rule === x[0]) + '">' + x[1] + ' <span class="cnt">' + fmtNum(x[2]) + '</span></button>';
    }).join('') + '</div>';
  }
  // v8.7.4.15 — 선택 직렬 집중 피드(홈 첫 화면) — 탭·회색 안내·배너·규칙 칩 없이 선택 직렬 공고만.
  //   "첨부 공고문 미판독" 고지는 내 조건 ‘면허직 포함’ ? 팝오버로 이동(홈은 깔끔하게).
  function licenseFocusLabel() {
    var cats = state.licenseCats || [];
    return cats.length ? (cats.join('·') + ' 공고') : '교사·면허직';
  }
  function renderLicenseFocusFeed() {
    var cats = state.licenseCats || [];
    var pool = licensePoolForCats(cats);
    var h = [];
    h.push('<section class="live-sec live-license live-focus" id="liveLicenseSec" aria-label="' + esc(licenseFocusLabel()) + ' 목록">');
    h.push('<div class="live-head"><div class="live-hrow"><h2 class="live-h">' + esc(licenseFocusLabel()) + '</h2>'
      + '<span class="live-count" id="liveLTotal">' + fmtNum(pool.length) + '건</span>'
      + '<button type="button" class="link-btn lic-change-btn" data-action="focus-change-cats">직렬 변경</button></div></div>');
    h.push(renderLiveFilters('license'));
    h.push('<div id="liveLListWrap">' + liveListWrapHtml('license') + '</div>');
    h.push('<button type="button" class="lic-general-btn" id="licenseFocusGeneralBtn" data-action="license-show-general">일반 채용공고도 보기 (' + fmtNum(LIVE_N.general) + '건) ›</button>');
    h.push('</section>');
    return h.join('');
  }
  function renderLicenseFactTab(today) {
    // v8.7.4.15 — 직렬이 선택돼 있으면 집중 피드로(중복 헤더·칩·회색 안내 없이)
    if ((state.licenseCats || []).length) return renderLicenseFocusFeed();
    // 교사·면허직 팩트 전용 탭 — 임의 판정 0 · 깔끔한 팩트 카드만 (직렬 미선택 = 전체 둘러보기)
    var h = [];
    h.push('<section class="live-sec live-license" id="liveLicenseSec" aria-label="교사·면허직 팩트 모아보기">');
    h.push('<div class="live-head">');
    h.push('<div class="live-hrow"><h2 class="live-h">교사·면허직 <small>팩트 모아보기</small></h2><span class="live-count" id="liveLTotal">' + fmtNum(LIVE_N.license) + '건</span></div>');
    h.push('<div class="live-sub">교사 <b id="liveLTeacherN">' + fmtNum(LIVE_N.teacher) + '</b> · 전문면허직 <b id="liveLProN">' + fmtNum(LIVE_N.pro) + '</b> · 공공데이터포털 공식 OpenAPI 4종 · ' + esc(LIVE_N.snapshot) + '</div>');
    h.push('<div class="live-honest">임의 판정 없이 <b>공고 정보만</b> 보여 드려요 — 첨부 공고문은 아직 판독하지 않았어요. 자격 요건은 원문 공고에서 확인하세요.</div>');
    h.push('</div>');
    h.push(renderLicenseRuleChips());
    h.push(renderLiveFilters('license'));
    h.push('<div id="liveLListWrap">' + liveListWrapHtml('license') + '</div>');
    h.push('<div class="live-foot">교사·면허직 ' + fmtNum(LIVE_N.license) + '건 — 첨부 공고문 판독 전 목록 · 임의 판정 없음 · 외부 요청 없음</div>');
    h.push('</section>');
    return h.join('');
  }
  function renderFootNote() {
    var scope = state.showLicenseFact
      ? '공식 OpenAPI 4종(잡알리오 · 나라일터 · 클린아이 · 서울교육일자리포털) ' + fmtNum(LIVE_N.total) + '건(일반 ' + fmtNum(LIVE_N.general) + ' · 교사·면허직 ' + fmtNum(LIVE_N.license) + ')'
      : '공공데이터포털 공식 OpenAPI 4종(잡알리오 · 나라일터 · 클린아이 · 서울교육일자리포털) 일반 공고 ' + fmtNum(LIVE_N.general) + '건';
    return '<div class="foot-note">NEXT JOB 비공개 베타 · 판정 2026-12-25 스냅샷 · 목록 ' + esc(LIVE_N.snapshot) + ' · 저장은 이 브라우저에만'
      + '<br><span class="scope-line">수집 범위: ' + scope + ' + 판정 스냅샷 잡알리오 43공고 · 나라일터 교육청·학교 50건 · 시·도 교육청 자체 게시판(17곳)·시·군·구 지자체·보건소 자체 공고는 아직 미포함(수집 범위 확대 예정) '
      + '<button type="button" class="link-btn" data-action="open-info">기준 보기</button></span></div>';
  }

  // ---------- 홈 ----------
  function renderHome() {
    var el = $('screen-home');
    var today = todayStr();
    var now = kstNow();
    var h = [];
    // v8.7.4.15 — 면허직 포함 ON + 직렬 선택 = 집중 피드가 홈 첫 화면(탭·회색 안내·규칙 칩·708 숫자 없이 선택 직렬만)
    var cats = state.showLicenseFact ? (state.licenseCats || []) : [];
    var licenseFocus = cats.length > 0;
    if (licenseFocus && !state.licenseGeneralView) {
      el.innerHTML = renderLicenseFocusFeed();
      return;
    }
    // v8.7.4.12 — 홈 첫 줄 히어로 카피 + ★ 관심 기관 필터 칩(모든 홈 보기 공통 상단)
    h.push(homeHeroHtml());
    h.push(followChipRowHtml(now));
    // v8.7.4.15 — 집중 피드에서 '일반 채용공고도 보기'로 넘어온 경우: 맨 위에 돌아가기 버튼(트랙 탭·708 숫자 없음)
    if (licenseFocus && state.licenseGeneralView) {
      h.push('<div class="focus-back-row"><button type="button" class="focus-back-btn" id="licenseFocusBack" data-action="license-back-focus">← ' + esc(cats.join('·')) + ' 공고로 돌아가기</button></div>');
    }
    if (state.followedOnly) {
      // ★ 관심 기관 ON — 찜한 기관의 마감 전 공고 전부(판정 · 트랙 무관)
      h.push(renderFollowedOrgSection(today, now));
      el.innerHTML = h.join('');
      return;
    }
    // v8.7.3 — 홈 기본 화면: 3줄 스캔 실시간 목록(검색바 · 내 조건 · 전체/원문 판독/마감 임박).
    //   원문 판정 43공고 · 내 조건 맞춤 판정 · 스펙업 추천은 계층화된 별도 보기(homeLegacy)로 보존.
    if (state.showLicenseFact && !licenseFocus) {
      h.push(renderTrackTabs());
      if (state.homeTrack === 'license') {
        h.push(renderLicenseFactTab(today));
        h.push(renderFootNote());
        el.innerHTML = h.join('');
        return;
      }
    }
    // v8.7.4.14 — 첫 진입 접근성: 조건이 비어 있을 때만 1분 CTA 카드 + 3단계 진행 바(완료·닫기 시 자동 숨김 · 레거시 보기 제외)
    if (!state.homeLegacy) { updateFirstGuideProgress(); h.push(firstTimeGuideHtml()); }
    h.push(state.homeLegacy ? renderLegacyHome(today) : renderLiveScanSection(today, now));
    el.innerHTML = h.join('');
  }

  // v8.7.4.20 #37526 — beta_jobs.js(2026-12-25 스냅샷) 공고의 마감 경과 판정(KST): 마감일 지난 공고는 기본 숨김
  function legacyPostingExpired(p, now) {
    if (!p || !p.deadline || !p.deadline.date) return false;
    return isDeadlinePast(p.deadline.date, p.deadline.time || '', now || kstNow());
  }
  function legacyClosedCount(now) {
    var nw = now || kstNow(), n = 0;
    for (var i = 0; i < POSTINGS.length; i++) if (legacyPostingExpired(POSTINGS[i], nw)) n++;
    return n;
  }
  function renderLegacyHome(today) {
    // v8.7.3 계층화 — 기존 '원문 판정 완료 43공고 · 내 조건 맞춤 판정 · 스펙업 추천' 화면 그대로 보존(정보 삭제 0%)
    var isSet = state.profileSet;
    var c = countsForShown();
    // v8.7.4.21 #37747 — '보류' 탭 제거: 보류(R0) 단위는 조건부(확인 필요)로 흡수해 3칸(지원 가능·조건부·불가)만 표시
    if (state.filter === 'hold') state.filter = 'cond';
    var condN = c.cond + c.hold;
    var h = [];
    var nwLegacy = kstNow();

    // v8.5 — 홈 대청소: '전문면허직 포함' 토글 카드는 내 조건 탭('전문면허직 공고 보기')으로 이동했다.
    h.push('<div class="home-meta"><button type="button" class="home-back" data-action="home-scan" aria-label="공고 판정 카드 목록으로 돌아가기"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><span>2026-12-25 스냅샷</span><span class="hm-dot">·</span><button type="button" data-action="open-info">기준 보기 ↗</button></div>');

    // v8.6 — 실시간 공식 목록 배너(트랙 탭은 renderHome 상단에 유지)
    if (state.showLicenseFact) h.push(renderLiveBanner(false));

    var proN = META.counts.pro_license_units;
    if (state.showProLicense) {
      h.push('<div class="pro-on-note" id="proOnNote">전문면허직 ' + esc(proN) + '단위는 지원 가능/불가를 임의 판정하지 않고 <b>' + esc(PRO_DASH) + '</b> 표시로만 보여 드려요. <b>' + esc(PRO_DASH_NOTE) + '</b> — 공고 카드 안 ‘' + esc(PRO_LINK_LABEL) + '’ 링크에서 원문을 확인해 주세요.</div>');
    }

    var filters = [
      { k: 'all', label: '전체', n: c.total },
      { k: 'avail', label: '지원 가능', n: c.avail },
      { k: 'cond', label: '조건부', n: condN },
      { k: 'reject', label: '지원 불가', n: c.reject }
    ];
    if (state.showProLicense) filters.push({ k: 'pro', label: '전문면허', n: c.pro });
    filters.push({ k: 'saved', label: '저장', n: c.saved });

    if (!isSet) {
      // 첫 방문: 조건 미설정 → 43공고 전체를 최신 공고순으로
      // v8.5: 큰 설정 배너 대신 조용한 작은 알약 하나 · v8.6: 토글 OFF 기본 화면에선 같은 줄 왼쪽에 실시간 공식 972건을 조용히 함께 둔다(높이 추가 0)
      if (state.showLicenseFact) {
        h.push('<div class="unset-pill-row"><button type="button" class="setup-pill" data-action="goto-profile" aria-label="내 조건 설정하고 맞는 공고만 보기">내 조건 설정<span class="sp-arrow" aria-hidden="true">›</span></button></div>');
      } else {
        h.push('<div class="unset-pill-row has-live">' + renderLiveBanner(true)
          + '<button type="button" class="setup-pill" data-action="goto-profile" aria-label="내 조건 설정하고 맞는 공고만 보기">내 조건 설정<span class="sp-arrow" aria-hidden="true">›</span></button></div>');
      }
      // 스펙업 (v8.5 ①): 조건 미설정 — 한 줄 컴팩트 SPEC UP 스트립(공고 목록이 첫 화면 위로 올라온다)
      h.push(specupHeroHtml());
    } else {
      if (!state.showLicenseFact) h.push(renderLiveBanner(false));
      h.push('<div class="summary">');
      [['avail', '지원 가능', c.avail], ['cond', '조건부', condN], ['reject', '불가', c.reject]].forEach(function (x) {
        h.push('<button type="button" class="sum-cell ' + x[0] + (state.filter === x[0] ? ' active' : '') + '" data-action="set-filter" data-filter="' + x[0] + '">'
          + '<span class="num">' + x[2] + '</span><span class="lbl">' + x[1] + '</span></button>');
      });
      h.push('</div>');
      h.push('<div class="summary-note"><span>내 조건 · ' + esc(profileSummaryShort(state.profile)) + '</span><button type="button" class="link-btn" data-action="goto-profile">조건 바꾸기</button></div>');
      if (state.showProLicense) {
        // 전문면허직은 위 4칸(지원 가능/조건부/불가/보류)에 합산하지 않고 별도 숫자로 분리 표시
        h.push('<div class="pro-split" id="proSplit"><span class="pro-pill">전문면허 <b>' + c.pro + '</b></span><span>판정 없이 원문 확인용 · 위 4칸 숫자에 합산하지 않아요</span></div>');
      }
      // 스펙업 강조 카드 (v8 ②③): 후보 있으면 +N곳 강조, 0건이면 정직 안내
      h.push(specupHeroHtml());
    }

    var spCerts = isSet ? specialSelectedCerts(state.profile) : [];
    if (spCerts.length) {
      h.push(renderNaraBlock(today, spCerts));
    }

    // v8.6 — 판정 완료 공고(43공고) 섹션 구분 헤더(항상 표시 · 1줄 컴팩트)
    h.push('<div class="sec-div judged-sec-div"><b>원문 판정 완료</b><span>공공기관 공고 ' + esc(META.counts.postings) + '건 · ' + esc(META.counts.units) + '모집단위 · 2026-12-25 첨부 판정</span></div>');

    if (isSet) {
      h.push('<div class="chips">');
      if (filters.length) {
        filters.forEach(function (f) {
          h.push('<button type="button" class="chip' + (state.filter === f.k ? ' active' : '') + '" data-action="set-filter" data-filter="' + f.k + '">'
            + f.label + ' <span class="cnt">' + f.n + '</span></button>');
        });
      }
      h.push('</div>');
    }

    // 게시글 목록 — v8.7.4.20 #37526: 마감 지난 공고는 기본 숨김('마감된 공고 포함'을 사용자가 켰을 때만)
    var list = [];
    for (var i = 0; i < POSTINGS.length; i++) {
      var p = POSTINGS[i];
      if (!state.includeClosedLegacy && legacyPostingExpired(p, nwLegacy)) continue;
      if (!isSet) {
        list.push({ p: p, units: p.units.filter(isUnitShown) });
        continue;
      }
      var passing = p.units.filter(function (u) { return isUnitShown(u) && passesFilter(u, state.filter); });
      if (state.filter === 'all') {
        list.push({ p: p, units: p.units.filter(isUnitShown) });
      } else if (passing.length) {
        list.push({ p: p, units: passing });
      }
    }
    var ordered = sortPostings(list.map(function (x) { return x.p; }));
    list = ordered.map(function (p) {
      for (var j = 0; j < list.length; j++) if (list[j].p.id === p.id) return list[j];
      return null;
    }).filter(Boolean);

    var sort = effectiveSort();
    if (sort === 'avail') {
      // 지원 가능 모집단위가 있는 공고를 상단 우선(같은 묶음 안은 마감 임박순 유지 · 안정 정렬)
      list = list.slice().sort(function (a, b) {
        return (postingCounts(b).avail > 0 ? 1 : 0) - (postingCounts(a).avail > 0 ? 1 : 0);
      });
    } else if (sort === 'latest') {
      list = sortPostingsLatest(list.map(function (x) { return x.p; })).map(function (p) {
        for (var j = 0; j < list.length; j++) if (list[j].p.id === p.id) return list[j];
        return null;
      }).filter(Boolean);
    }

    var unitTotal = 0;
    list.forEach(function (x) { unitTotal += x.units.length; });
    h.push('<div class="list-meta"><span><b>' + list.length + '</b>개 공고 · <b>' + unitTotal + '</b>개 모집단위</span>'
      + '<span class="sort-toggle" role="group" aria-label="공고 정렬">'
      + sortOptions().map(function (o) {
        return '<button type="button" class="' + (sort === o.k ? 'on' : '') + '" data-action="set-sort" data-sort="' + o.k + '">' + o.label + '</button>';
      }).join('')
      + '</span></div>');
    // v8.7.4.20 #37526 — 마감 지난 공고 기본 숨김 + 명시적 '마감된 공고 포함' 토글
    var closedN = legacyClosedCount(nwLegacy);
    if (closedN > 0) {
      h.push('<div class="legacy-closed-row" id="legacyClosedRow"><span>' + (state.includeClosedLegacy ? ('마감된 공고 ' + closedN + '건 포함 표시 중') : ('마감된 공고 ' + closedN + '건은 숨겼어요')) + '</span>'
        + '<button type="button" class="link-btn" data-action="toggle-closed-legacy" aria-pressed="' + (state.includeClosedLegacy ? 'true' : 'false') + '">' + (state.includeClosedLegacy ? '마감된 공고 숨기기' : '마감된 공고 포함 보기') + '</button></div>');
    }

    if (!list.length) {
      if (isSet && state.filter === 'avail') {
        // v8.5.2 — 조건 설정 후 기본 '지원 가능' 필터가 0건일 때: 조건부·전체·조건 바꾸기 3개 선택지를 깔끔하게
        var closedN0 = legacyClosedCount(nwLegacy);
        h.push('<div class="empty empty-avail"><b>현재 조건에 맞는 지원 가능 공고가 없어요</b>'
          + '<span class="empty-sub">' + (closedN0 > 0 && !state.includeClosedLegacy ? ('이 스냅샷(2026-12-25)의 공고 ' + closedN0 + '건은 이미 마감돼 숨겨 뒀어요.') : '조건을 넓히거나 조건부·전체 공고를 확인해 보세요.') + '</span>'
          + '<div class="empty-actions">'
          + '<button type="button" class="empty-btn" data-action="set-filter" data-filter="cond">조건부 보기</button>'
          + '<button type="button" class="empty-btn" data-action="set-filter" data-filter="all">전체 보기</button>'
          + (closedN0 > 0 ? '<button type="button" class="empty-btn" data-action="toggle-closed-legacy">마감된 공고 ' + closedN0 + '건 포함 보기</button>' : '')
          + '<button type="button" class="empty-btn primary" data-action="goto-profile">조건 바꾸기</button>'
          + '</div></div>');
      } else {
        h.push('<div class="empty"><b>조건에 맞는 모집단위가 없습니다</b>다른 탭을 눌러 보거나 <button type="button" class="link-btn" data-action="set-filter" data-filter="all">전체</button>로 돌아가세요.</div>');
      }
    } else {
      h.push('<div class="cards">');
      list.forEach(function (x) { h.push(renderPostingCard(x.p, x.units, today)); });
      h.push('</div>');
    }

    // v8.2 — 수집 범위 투명 표시(형님 피드백: 누락 오인 방지): 홈 하단 작은 1줄 + '기준 보기' 시트에 포함/미포함
    h.push(renderFootNote());
    return h.join('');
  }

  function truncateKo(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1).trim() + '…' : s;
  }
  function cleanBullet(s) {
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/^[\u2022\u00b7\u25cb\u274d\u318d\u25a1\u203b\u2219\u2027\u25cf\u25aa\-\u2013\u2014*※•ㅇ]+/, '').trim();
    t = t.replace(/^\d+\s+/, '');
    for (var k = 0; k < 4; k++) {
      var before = t;
      t = t.replace(/^\([^)]{1,16}\)\s*/, '');
      t = t.replace(/^[가-힣A-Za-z][.)]\s*/, '');
      t = t.replace(/^[가-힣\s]{1,8}[:：·]\s*/, '');
      if (t === before) break;
    }
    var cut = t.split(/[\(\[]/)[0].trim();
    if (cut.length >= 4) t = cut;
    t = t.replace(/[.:;,\s]+$/, '').trim();
    return t;
  }
  function pickWcChip(p, key) {
    var arr = (p.work_conditions && p.work_conditions[key]) || [];
    for (var i = 0; i < arr.length; i++) {
      var raw = String(arr[i] || '');
      if (raw.length > 90) continue;
      var c = cleanBullet(raw);
      if (c.length < 3) continue;
      if (key === 'salary') {
        if (!/(원|연봉|월급|시급|보수|급여)/.test(raw)) continue;
        if (/(업무|수급자|통지서|증명서|기록|지급|제공|접수|서류|복지|복리후생)/.test(raw)) continue;
        if (!/[0-9]|따름|규정|기준|책정/.test(c)) continue;
      } else {
        if (!/(근무|시간|교대|휴무)/.test(raw)) continue;
        if (/(업무|기록|제공|접수|증명서|복리후생)/.test(raw)) continue;
      }
      return truncateKo(c, 22);
    }
    return '';
  }
  function summaryChipsHtml(p) {
    var out = [];
    var reg = p.region_tag || p.meta_region || '';
    if (reg) out.push('<span class="pchip reg">' + esc(reg) + '</span>');
    if (p.employment_tag) out.push('<span class="pchip emp">' + esc(p.employment_tag) + '</span>');
    var pay = pickWcChip(p, 'salary');
    if (pay) out.push('<span class="pchip pay">' + esc(pay) + '</span>');
    var hrs = pickWcChip(p, 'work_hours');
    if (hrs) out.push('<span class="pchip hrs">' + esc(hrs) + '</span>');
    return out.length ? '<span class="psumm">' + out.join('') + '</span>' : '';
  }
  function keyUnitFor(visibleUnits) {
    if (!visibleUnits || !visibleUnits.length) return null;
    if (!state.profileSet) return visibleUnits[0];
    var rankMap = { avail: 0, cond: 1, hold: 2, reject: 3 };
    var best = null, bestRank = 9;
    for (var i = 0; i < visibleUnits.length; i++) {
      var u = visibleUnits[i];
      var v = state.verdicts[u.key];
      if (!v) continue;
      var r = rankMap[verdictTone(v.status)] != null ? rankMap[verdictTone(v.status)] : 4;
      if (r < bestRank) { bestRank = r; best = u; }
    }
    return best || visibleUnits[0];
  }

  function hiddenByToggleCount(p) {
    var n = 0;
    for (var i = 0; i < p.units.length; i++) if (!isUnitShownByToggle(p.units[i])) n++;
    return n;
  }

  function renderPostingCard(p, visibleUnits, today) {
    var isSet = state.profileSet;
    var open = !!state.openPostings[p.id];
    var pc = postingCounts(p);
    var hiddenCount = hiddenByToggleCount(p);
    var localOpen = !!state.openExcludedLocal[p.id];
    var visPro = visibleUnits.filter(isProUnit).length;
    var dd = ddayInfo(p.deadline.date, today);
    var ku = keyUnitFor(visibleUnits);
    var kuText = ku ? (prettyUnitName(ku.name) + (visibleUnits.length > 1 ? ' 외 ' + (visibleUnits.length - 1) + '개 단위' : '')) : '';
    var kv = (isSet && ku) ? state.verdicts[ku.key] : null;
    var h = [];
    h.push('<article class="pcard' + (open ? ' open' : '') + '" data-pid="' + esc(p.id) + '">');
    h.push('<button type="button" class="pcard-head" data-action="toggle-posting" data-pid="' + esc(p.id) + '">');
    h.push('<span class="pcard-headrow">');
    h.push(orgMarkHtml(p.org, 'sm'));
    h.push('<span class="pcard-headmain">');
    h.push('<span class="pcard-top"><span class="org">' + esc(p.org) + '</span>'
      + '<span class="pcard-flags">'
      + (isSet && pc.avail ? '<span class="pbadge-avail">✓ 지원 가능 ' + pc.avail + '</span>' : '')
      + ddayHtml(p.deadline.date, today) + '</span></span>');
    // v8.7.4.20 #37550 — 카드 위계: ① 기관명(위) ② 공고 이름(굵고 큰 메인) ③ 모집단위명(바로 아래 보조 줄·배지)
    h.push('<span class="ptitle">' + esc(p.title) + '</span>');
    if (kuText) h.push('<span class="pkey"><span class="pkey-l">모집단위</span>' + esc(kuText) + '</span>');
    h.push(summaryChipsHtml(p));
    if (kv) {
      // v8.5.3 — '<b>가능</b> (근거)' 패턴: 라벨 굵게 + 근거는 괄호로
      h.push('<span class="peasy t-' + verdictTone(kv.status) + '">' + easySummaryHtml(kv.status, easyReason(ku, state.profile, kv)) + '</span>');
    }
    h.push('<span class="pcounts">');
    if (pc.shown > 0) {
      if (isSet) {
        if (pc.cond) h.push('<span class="c-cond">조건부 ' + pc.cond + '</span>');
        if (pc.reject) h.push('<span class="c-reject">불가 ' + pc.reject + '</span>');
        if (pc.hold) h.push('<span class="c-hold">보류 ' + pc.hold + '</span>');
      }
      if (pc.pro) h.push('<span class="c-pro">전문면허 ' + pc.pro + '</span>');
      h.push('<span class="c-total">모집단위 ' + pc.shown + '</span>');
    } else {
      h.push('<span class="c-total">표시할 단위 없음 · 제외 ' + pc.excluded + '건(전문면허·확인 필요)</span>');
    }
    h.push('</span></span></span><span class="chev" aria-hidden="true">▾</span></button>');

    if (open) {
      h.push('<div class="pcard-body">');
      h.push('<div class="pmeta"><span>마감 <b>' + esc(fmtDateKo(p.deadline.date)) + (p.deadline.time ? ' ' + esc(p.deadline.time) : '') + '</b></span>'
        + '<span>채용기간 ' + esc((p.period && p.period.raw) || '-') + '</span>'
        + '<span>공고문 ' + esc(p.total_pages || '-') + '쪽 · 파일 ' + esc(p.file_count || '-') + '개</span></div>');

      if (visPro) {
        // v8.3 — 안내는 이 박스 한 곳에만(카드 펼침 상단) + '원문 보기 ↗' 링크 1개. 개별 행은 '—'만.
        h.push('<div class="pro-note"><span class="pn-text"><b>전문면허직 ' + visPro + '단위</b> · ' + esc(PRO_NOTE_LEAD) + '</span>'
          + '<a class="pro-note-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(PRO_LINK_LABEL) + '</a></div>');
      }
      if (visibleUnits.length) {
        h.push('<ul class="units">');
        visibleUnits.forEach(function (u) { h.push(renderUnitRow(u)); });
        h.push('</ul>');
      } else if (hiddenCount > 0) {
        var hiddenPro = 0;
        for (var hi = 0; hi < p.units.length; hi++) if (isProUnit(p.units[hi]) && !state.openExcludedLocal[p.id]) hiddenPro++;
        h.push('<div class="hidden-note"><span>이 공고의 모집단위 ' + pc.total + '건은 모두 전문면허직·면허 확인 필요로 기본 목록에서 숨겨져 있습니다.'
          + (hiddenPro ? ' 내 조건 맨 아래의 ‘면허직 포함’을 켜면 전문면허직을 함께 볼 수 있어요.' : ' 공고 카드의 ‘제외 단위 보기’로 열어 볼 수 있어요.') + '</span>'
          + '<button type="button" data-action="toggle-excluded" data-pid="' + esc(p.id) + '">제외 단위 보기</button></div>');
      }

      if (hiddenCount > 0) {
        h.push('<div class="pcard-tools">');
        h.push('<button type="button" class="tool-btn' + (localOpen ? ' on' : '') + '" data-action="toggle-excluded" data-pid="' + esc(p.id) + '">제외 단위 ' + hiddenCount + '건 ' + (localOpen ? '숨기기' : '보기') + '</button>');
        h.push('</div>');
      }

      // v8.5.2 — 카드 맨 하단 1곳에 통합 액션 바: '원문 근거·근무조건 보기'(통합 펼침) + '지원하기 ↗'(원문 공고·접수처로 이동)
      var detailOpen = !!state.openWC[p.id];
      var applyMail = applyEmailOf(p);
      h.push('<div class="pcard-actions">');
      h.push('<button type="button" class="detail-toggle' + (detailOpen ? ' on' : '') + '" data-action="toggle-wc" data-pid="' + esc(p.id) + '" aria-expanded="' + (detailOpen ? 'true' : 'false') + '">원문 근거·근무조건 보기 ' + (detailOpen ? '▴' : '▾') + '</button>');
      h.push('<a class="apply-btn" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" title="원문 공고·접수처로 이동" aria-label="지원하기 — 원문 공고·접수처로 이동">지원하기 <span aria-hidden="true">↗</span></a>');
      h.push('</div>');
      h.push('<div class="apply-hint"><span>지원하기 → 원문 공고·접수처로 이동</span>'
        + (applyMail ? ' · <a class="apply-mail" href="mailto:' + esc(applyMail) + '" title="접수 이메일로 메일 앱 열기">✉ 접수 이메일</a>' : '') + '</div>');
      if (detailOpen) h.push(renderCardDetail(p, visibleUnits));
      h.push('</div>');
    }
    h.push('</article>');
    return h.join('');
  }

  // v8.5.2 — 카드 하단 통합 펼침: 근무조건(공고문 자동 추출) + 모집단위별 원문 근거(판정 규칙·인용·출처)를 한 번에.
  // 개별 모집단위 행에 반복하던 '원문 근거 보기' 토글은 없앴다.
  function renderCardDetail(p, visibleUnits) {
    var h = [];
    h.push('<div class="pcard-detail">');
    h.push(renderWorkConditions(p, true));
    var evUnits = (visibleUnits || []).filter(function (u) { return !isProUnit(u); });
    h.push('<div class="ev-block">');
    h.push('<div class="ev-head"><b>원문 근거</b><span>모집단위별 판정 사유 · 공고문 인용 · 출처</span></div>');
    if (evUnits.length) {
      h.push('<ul class="ev-list">');
      evUnits.forEach(function (u) {
        var v = state.verdicts[u.key] || null;
        h.push('<li class="ev-row" data-key="' + esc(u.key) + '">');
        h.push('<div class="ev-name"><span>' + esc(prettyUnitName(u.name)) + '</span>' + (v ? badgeHtml(v.status) : '') + '</div>');
        if (v) {
          h.push('<div class="orig-rule">' + (v.failed_rules || []).map(function (c) { return '<span class="rule-code">' + esc(c) + '</span>'; }).join('') + esc(plainRuleReason(v.reason)) + '</div>');
        }
        h.push('<div class="orig-quote">“' + esc(u.evidence.quote || '') + '”</div>');
        h.push('<div class="orig-src">' + esc(u.evidence.file || '공고문') + ' p.' + esc(u.evidence.page == null ? '?' : u.evidence.page) + '</div>');
        h.push('</li>');
      });
      h.push('</ul>');
    } else {
      h.push('<div class="wc-note">표시할 모집단위 근거가 없습니다.</div>');
    }
    h.push('</div></div>');
    return h.join('');
  }

  // v8.3 — 전문면허직 모집단위 행: 개별 행마다 반복하던 배지·문구·링크를 빼고 판정 배지 자리에 중립 대시 '—'만.
  // 임의로 분류하지 않는다(전문의 과목·임상경력 등 세부 요건이 많아 원문 확인이 기준). 안내·원문 링크는 상단 .pro-note 1회.
  function renderProUnitRow(u) {
    var st = unitStatus(u.key);
    var markCls = st === 'saved' ? ' on' : st === 'applied' ? ' applied' : '';
    var markGlyph = st === 'applied' ? '✓' : st === 'saved' ? '★' : '☆';
    var matched = (u.license_matched || []).join(', ');
    var localReveal = !!state.openExcludedLocal[u.pid];
    var h = [];
    h.push('<li class="unit-row pro-unit' + (localReveal ? ' excluded-unit' : '') + '" data-key="' + esc(u.key) + '">');
    h.push('<div class="unit-line">');
    h.push('<button type="button" class="unit-main" data-action="open-unit" data-key="' + esc(u.key) + '">');
    h.push('<span class="uname">' + esc(prettyUnitName(u.name)) + '</span>');
    h.push('<span class="umeta">' + (u.headcount == null ? '' : esc(u.headcount) + '명 · ') + esc((u.region || []).join('·') || '지역 미상') + ' · ' + esc(u.employment_type) + '</span>');
    h.push('<span class="unit-flag-row"><span class="tag-lic">전문면허직' + (matched ? ' · ' + esc(matched) : '') + '</span></span>');
    h.push('</button>');
    h.push('<span class="unit-side"><span class="pro-dash" role="img" aria-label="' + esc(PRO_DASH_ARIA) + '" title="' + esc(PRO_DASH_ARIA) + '">' + esc(PRO_DASH) + '</span>'
      + '<button type="button" class="mark-btn' + markCls + '" data-action="toggle-save" data-key="' + esc(u.key) + '" aria-label="관심 저장">' + markGlyph + '</button></span>');
    h.push('</div>');
    h.push('</li>');
    return h.join('');
  }

  function renderUnitRow(u, forceExcluded) {
    if (isProUnit(u)) return renderProUnitRow(u);   // 전문면허직은 임의 판정 배지·근거를 붙이지 않는다
    var v = state.verdicts[u.key] || null;
    var st = unitStatus(u.key);
    var markCls = st === 'saved' ? ' on' : st === 'applied' ? ' applied' : '';
    var markGlyph = st === 'applied' ? '✓' : st === 'saved' ? '★' : '☆';
    var excluded = u.license_flag !== 'NONE';
    var h = [];
    h.push('<li class="unit-row' + (excluded ? ' excluded-unit' : '') + '" data-key="' + esc(u.key) + '">');
    h.push('<div class="unit-line">');
    h.push('<button type="button" class="unit-main" data-action="open-unit" data-key="' + esc(u.key) + '">');
    h.push('<span class="uname">' + esc(prettyUnitName(u.name)) + '</span>');
    h.push('<span class="umeta">' + (u.headcount == null ? '' : esc(u.headcount) + '명 · ') + esc((u.region || []).join('·') || '지역 미상') + ' · ' + esc(u.employment_type) + '</span>');
    if (excluded) h.push('<span class="unit-flag-row">' + licTagHtml(u) + '</span>');
    if (v) h.push('<span class="ueasy t-' + verdictTone(v.status) + '">' + easySummaryHtml(v.status, easyReason(u, state.profile, v)) + '</span>');   // v8.5.3 — 카드와 같은 '<b>라벨</b> (근거)' 패턴
    h.push('</button>');
    h.push('<span class="unit-side">' + (v ? badgeHtml(v.status) : '') +
      '<button type="button" class="mark-btn' + markCls + '" data-action="toggle-save" data-key="' + esc(u.key) + '" aria-label="관심 저장">' + markGlyph + '</button></span>');
    h.push('</div>');
    // v8.5.2 — 행마다 반복하던 '원문 근거 보기' 토글은 공고 카드 맨 하단의 통합 펼침(원문 근거·근무조건 보기) 1곳으로 모았다.
    h.push('</li>');
    return h.join('');
  }

  var WC_LABELS = [
    ['employment', '고용형태'], ['salary', '급여·보수'], ['workplace', '근무지'], ['work_hours', '근무시간'],
    ['contract_period', '계약기간'], ['apply_period', '접수기간'], ['apply_method', '접수방법'], ['contact', '문의처']
  ];

  function renderWorkConditions(p, isCard) {
    var wc = p.work_conditions || {};
    var h = [];
    h.push('<div class="wcpanel">');
    // v8.5.1 — '— 표시는 원문 확인 필요' 안내는 상자 상단에 1회만(카드 펼침). 상세 화면은 바깥 <h2> 옆에 같은 안내 1회.
    if (isCard) h.push('<div class="wc-head"><b>근무조건 보기</b><span>' + esc(WC_HEAD_NOTE) + '</span></div>');
    h.push('<div class="wc-grid">');
    WC_LABELS.forEach(function (pair) {
      var key = pair[0], label = pair[1];
      var items = wc[key] || [];
      h.push('<div class="wc-k">' + label + '</div><div class="wc-v">');
      var hasVal = false;
      if (key === 'employment') {
        var fams = {};
        p.units.forEach(function (u) { if (u.employment_type) fams[u.employment_type] = 1; });
        var famList = Object.keys(fams);
        // v8.5.2 — '단위별 고용형태(…):' 같은 개발자투 접두어 없이 값만(좌측 라벨이 이미 '고용형태')
        if (famList.length) { h.push('<li>' + esc(famList.join(', ')) + '</li>'); hasVal = true; }
      }
      if (items.length) {
        // 줄머리 기호·좌측 라벨과 겹치는 접두어는 표시용으로만 정리(원문 데이터 그대로 · 숫자 불변)
        items.forEach(function (t) { h.push('<li>' + esc(cleanWcText(key, t)) + '</li>'); });
        hasVal = true;
      }
      if (!hasVal) {
        // v8.5.1 — 빈 칸 반복 문구를 없애고 중립 대시 '—' 1개(.pro-dash 재사용)만 둔다
        h.push('<li class="none"><span class="pro-dash" role="img" aria-label="' + esc(WC_DASH_ARIA) + '">' + esc(PRO_DASH) + '</span></li>');
      }
      h.push('</div>');
    });
    h.push('</div>');
    if (wc.deadline && wc.deadline.quote) {
      h.push('<div class="wc-note">마감일 원문 문구: “' + esc(wc.deadline.quote) + '” → 대표 마감일은 알리오 채용기간 종료일(' + esc(p.deadline.date || '미상') + (p.deadline.time ? ' ' + esc(p.deadline.time) : '') + ') 기준.</div>');
    } else {
      h.push('<div class="wc-note">대표 마감일은 알리오 채용기간 종료일(' + esc(p.deadline.date || '미상') + ') 기준이며, 공고문 마감일 문구는 원문 공고에서 확인해 주세요.</div>');
    }
    h.push('</div>');
    return h.join('');
  }

  // ---------- 상세 ----------
  // ---------- 상세 ----------
  function renderDetail() {
    var el = $('screen-detail');
    var rec = UNIT_BY_KEY[state.detailKey];
    if (!rec) { el.innerHTML = '<div class="empty">단위를 찾을 수 없습니다.</div>'; return; }
    var p = rec.posting, u = rec.unit;
    var isSet = state.profileSet;
    var v = state.verdicts[u.key] || null;
    var st = unitStatus(u.key);
    var today = todayStr();
    var required = (u.conditions || []).filter(function (c) { return c.kind === 'required'; });
    var preferred = (u.conditions || []).filter(function (c) { return c.kind !== 'required'; });
    var h = [];
    h.push('<div class="detail-top"><button type="button" class="back-btn" data-action="back">‹ 목록</button><span class="dt-label">모집단위 상세</span>'
      + '<button type="button" class="fb-mini dt-right" data-action="feedback-here" data-key="' + esc(u.key) + '">⚑ 피드백</button></div>');
    h.push('<div class="d-body">');
    h.push('<div class="d-badges">' + (isProUnit(u)
        ? '<span class="pro-dash lg" role="img" aria-label="' + esc(PRO_DASH_ARIA) + '" title="' + esc(PRO_DASH_ARIA) + '">' + esc(PRO_DASH) + '</span>'
        : ((isSet && v ? badgeHtml(v.status, true) : '') + licTagHtml(u))) + ddayHtml(p.deadline.date, today) + '</div>');
    h.push('<div class="d-org">' + esc(p.org) + '</div>');
    h.push('<h1 class="d-title">' + esc(prettyUnitName(u.name)) + '</h1>');
    if (isProUnit(u)) {
      // v8.3 — 전문면허직 상세: 반복 문구 대신 중립 대시 '—' + 1줄 안내(— 표시는 원문 확인 필요) + '원문 보기 ↗' 1개
      h.push('<div class="d-reason pro"><b class="dr-status pro">' + esc(PRO_DASH_NOTE) + '</b><span class="dr-easy">' + esc(PRO_DETAIL_BODY) + '</span>'
        + '<a class="act-btn primary pro-direct" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(PRO_LINK_LABEL) + '</a></div>');
    } else if (isSet && v) {
      h.push('<div class="d-reason"><b class="dr-status t-' + verdictTone(v.status) + '">' + esc(v.status) + '</b><span class="dr-easy">(' + esc(easyReason(u, state.profile, v)) + ')</span></div>');   // v8.5.3 — 근거는 괄호로
    } else {
      h.push('<div class="d-reason unset"><b class="dr-status">조건 미설정</b><span class="dr-easy">내 조건을 설정하면 지원 가능 여부를 판정해 드려요</span>'
        + '<button type="button" class="link-btn" data-action="goto-profile">내 조건 설정하기 →</button></div>');
    }

    h.push('<div class="grid4">');
    h.push('<div class="cell"><div class="k">고용형태</div><div class="v">' + esc(u.employment_type || '-') + '</div></div>');
    h.push('<div class="cell"><div class="k">채용 인원</div><div class="v">' + (u.headcount == null ? '미상' : esc(u.headcount) + '명') + '</div></div>');
    h.push('<div class="cell"><div class="k">근무지</div><div class="v">' + esc((u.region || []).join(' · ') || '미상') + '</div></div>');
    h.push('<div class="cell"><div class="k">지원 마감</div><div class="v">' + esc(fmtDateKo(p.deadline.date)) + '<br><small>' + (p.deadline.time ? esc(p.deadline.time) + ' · ' : '') + esc(ddayInfo(p.deadline.date, today).label) + '</small></div></div>');
    h.push('</div>');

    h.push('<div class="d-actions">');
    h.push('<button type="button" class="act-btn' + (st === 'saved' ? ' saved' : '') + '" data-action="toggle-save" data-key="' + esc(u.key) + '">' + (st === 'saved' ? '★ 관심 저장됨' : '☆ 관심 저장') + '</button>');
    h.push('<button type="button" class="act-btn' + (st === 'applied' ? ' applied' : '') + '" data-action="toggle-apply" data-key="' + esc(u.key) + '">' + (st === 'applied' ? '✓ 지원 공고로 저장됨' : '✓ 지원 공고로 저장') + '</button>');
    h.push('<button type="button" class="act-btn" data-action="ics-one" data-key="' + esc(u.key) + '">캘린더 저장</button>');
    h.push('</div>');

    h.push('<div class="sec"><h2>필수 자격요건 <small>' + required.length + '건</small></h2><div class="sec-body">');
    if (required.length) {
      h.push('<ul class="cond">');
      required.forEach(function (c) { h.push(condHtml(c, false)); });
      h.push('</ul>');
    } else {
      h.push('<div class="wc-note">표시할 필수 조건이 없습니다 — 원문 공고를 확인하세요.</div>');
    }
    h.push('</div></div>');

    if (preferred.length) {
      h.push('<div class="sec"><h2>우대사항 <small>참고 · 우대조건은 판정에 영향 없음</small></h2><div class="sec-body"><ul class="cond">');
      preferred.forEach(function (c) { h.push(condHtml(c, true)); });
      h.push('</ul></div></div>');
    }

    // 원문 인용구와 법·규칙 코드는 '원문 근거 보기' 아래에 그대로 보존
    h.push('<details class="orig-details sec" id="origDetails"><summary><span class="sec-title">원문 근거 보기</span><span class="od-hint">판정 규칙 · 근거 문구 · 출처</span></summary><div class="sec-body">');
    h.push('<div class="wc-grid">');
    if (isSet && v) {
      h.push('<div class="wc-k">판정 규칙</div><div class="wc-v"><li>' + (v.failed_rules || []).map(function (c) { return '<span class="rule-code">' + esc(c) + '</span>'; }).join('') + esc(plainRuleReason(v.reason)) + '</li></div>');
    }
    h.push('<div class="wc-k">근거 문구</div><div class="wc-v"><li class="ev-quote">“' + esc(u.evidence.quote || '') + '”</li></div>');
    h.push('<div class="wc-k">출처</div><div class="wc-v"><li>' + esc(u.evidence.file || '공고문') + ' p.' + esc(u.evidence.page == null ? '?' : u.evidence.page) + '</li></div>');
    h.push('<div class="wc-k">모집단위 코드</div><div class="wc-v"><li>' + esc(u.unit_code || u.unit_id || u.key) + '</li></div>');
    h.push('<div class="wc-k">면허 필터</div><div class="wc-v"><li>' + esc(licFilterText(u)) + '</li></div>');
    h.push('<div class="wc-k">판정 방식</div><div class="wc-v"><li>' + (isProUnit(u)
      ? esc('전문면허직 — 임의 판정 없음(‘' + PRO_DASH + '’ 표시 = ' + PRO_DASH_ARIA + ')') 
      : esc('공고문 요건에 판정 규칙 R0~R10 적용 · 모델 ' + String(META.model || '').split(' ')[0])) + '</li></div>');
    h.push('</div></div></details>');

    h.push('<div class="sec"><h2>근무조건 보기 <small>' + esc(WC_HEAD_NOTE) + '</small></h2><div class="sec-body">');
    h.push(renderWorkConditions(p, false));
    h.push('</div></div>');

    if (isProUnit(u)) {
      h.push('<div class="sec"><h2>면허 필터 안내</h2><div class="sec-body"><div class="wc-note">이 단위는 ' + esc(licFilterText(u)) + '. '
        + '‘' + esc(PRO_DASH) + '’ 표시는 ' + esc(PRO_DASH_ARIA) + '라는 뜻이에요. 전문의 과목·임상경력 등 세부 요건이 많아 지원 가능 여부를 임의 판정하지 않고 원문 확인을 안내합니다. '
        + '기본 목록에서는 숨겨지며, 내 조건 맨 아래의 “면허직 포함” 토글을 켜면 함께 볼 수 있습니다.</div></div></div>');
    } else if (u.license_flag === 'CHECK_REQUIRED') {
      h.push('<div class="sec"><h2>면허 필터 안내</h2><div class="sec-body"><div class="wc-note">이 단위는 ' + esc(licFilterText(u)) + '. '
        + '기본 목록에서는 숨겨지며, 홈 공고 카드의 “제외 단위 보기”로 열어 볼 수 있습니다.</div></div></div>');
    }

    h.push('<div class="sec"><h2>이 공고의 다른 정보</h2><div class="sec-body"><div class="wc-grid">'
      + '<div class="wc-k">공고</div><div class="wc-v"><li>' + esc(p.id) + ' · ' + esc(p.title) + '</li></div>'
      + '<div class="wc-k">채용기간</div><div class="wc-v"><li>' + esc((p.period && p.period.raw) || '-') + ' (알리오)</li></div>'
      + '<div class="wc-k">공고문</div><div class="wc-v"><li>' + esc((p.notice_files || []).join(', ') || '-') + '</li></div>'
      + '<div class="wc-k">원문 URL</div><div class="wc-v"><li><a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.url) + '</a></li></div>'
      + '</div></div></div>');

    // v8.5.2 — 상세 하단 CTA도 카드와 같은 '지원하기 ↗' + 보조 안내(원문 공고·접수처로 이동). 이메일 접수 공고만 '접수 이메일' 링크.
    var detailMail = applyEmailOf(p);
    h.push('<div class="d-foot"><div class="d-foot-main"><a class="orig-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" title="원문 공고·접수처로 이동">지원하기 ↗</a>'
      + '<div class="d-foot-hint">원문 공고·접수처로 이동'
      + (detailMail ? ' · <a class="apply-mail" href="mailto:' + esc(detailMail) + '">✉ 접수 이메일</a>' : '') + '</div></div>'
      + '<button type="button" class="fb-mini" data-action="feedback-here" data-key="' + esc(u.key) + '">⚑ 오판 신고</button></div>');
    h.push('</div>');
    el.innerHTML = h.join('');
  }

  function licFilterText(u) {
    if (u.license_flag === 'PRO_LICENSE') return '전문면허직 — 기본 피드 제외 · 임의 판정 없음(' + PRO_DASH_ARIA + ')' + ((u.license_matched || []).length ? ' (' + u.license_matched.join(', ') + ')' : '');
    if (u.license_flag === 'CHECK_REQUIRED') return '면허 여부 확인 필요 — 기본 피드 제외' + ((u.license_matched || []).length ? ' (' + u.license_matched.join(', ') + ')' : '');
    return '표시 (제외 아님)';
  }
  function condHtml(c, pref) {
    return '<li' + (pref ? ' class="pref"' : '') + '><div class="ctext">' + esc(c.text) + '</div>'
      + (c.quote ? '<div class="cquote">“' + esc(c.quote) + '”</div>' : '')
      + '<div class="csrc">' + esc(c.file || '') + (c.page != null ? ' p.' + esc(c.page) : '') + (pref ? ' · 우대' : ' · 필수') + '</div></li>';
  }

  // ---------- 플래너 v8.7.3 (단일 화면 · 달력 1개 · 범례 2개 · 마감 지난 공고 자동 숨김) ----------
  function monthOf(dateStr) { return String(dateStr || '').slice(0, 7); }
  function plannerSpOn() { return state.profileSet && specialSelectedCerts(state.profile).length > 0; }
  var plannerSwitchAnim = false;
  var plannerLastAction = null;
  function liveDdayHtml(j, today) {
    var dd = liveDday(j, today);
    var cls = 'dday' + (dd.tone === 'soon' ? ' soon' : dd.tone === 'today' ? ' today' : dd.tone === 'past' ? ' past' : '');
    return '<span class="' + cls + '">' + esc(dd.label) + '</span>';
  }
  function myMarkedList() {
    var out = [];
    for (var i = 0; i < UNITS.length; i++) {
      var rec = UNITS[i], st = unitStatus(rec.unit.key);
      if (st === 'saved' || st === 'applied') out.push({ rec: rec, st: st });
    }
    return out;
  }
  function postingCalInfo(p) {
    var shown = p.units.filter(isUnitShown);
    var c = { avail: 0, cond: 0, hold: 0, reject: 0, shown: shown.length };
    var saved = [], applied = [];
    for (var i = 0; i < p.units.length; i++) {
      var u = p.units[i];
      if (isUnitShown(u)) {
        var v = state.verdicts[u.key];
        if (v) c[verdictTone(v.status)]++;
      }
      var st = unitStatus(u.key);
      if (st === 'saved') saved.push(u);
      else if (st === 'applied') applied.push(u);
    }
    var best = null;
    if (state.profileSet) {
      if (c.avail) best = { tone: 'avail', status: AVAILABLE, n: c.avail };
      else if (c.cond) best = { tone: 'cond', status: CONDITIONAL, n: c.cond };
      else if (c.hold) best = { tone: 'hold', status: HOLD, n: c.hold };
      else if (c.reject) best = { tone: 'reject', status: REJECT, n: c.reject };
    }
    var ku = keyUnitFor(shown);
    if (!ku && saved.length) ku = saved[0];
    if (!ku && applied.length) ku = applied[0];
    return { shown: shown, counts: c, saved: saved, applied: applied, my: saved.length + applied.length, best: best, ku: ku };
  }
  function plannerIsPastJudged(p) { return isDeadlinePast(p && p.deadline && p.deadline.date, p && p.deadline && p.deadline.time, kstNow()); }
  function plannerIsPastLive(j) {
    if (!j || liveIsRolling(j)) return false;
    return isDeadlinePast(j.deadline, liveDeadlineTime(j), kstNow());   // v8.7.4.4 — 감지 시각(HH:MM)까지 반영
  }
  function plannerLikedLive() {
    var out = [];
    for (var id in (state.liveLikes || {})) {
      if (!Object.prototype.hasOwnProperty.call(state.liveLikes, id)) continue;
      var j = LIVE_BY_ID[id];
      if (j) out.push(j);
    }
    out.sort(liveCompare);
    return out;
  }
  // v8.7.4.11 — 실시간 공고 '지원' 목록(내 공고 · 플래너 공용)
  function plannerAppliedLive() {
    var out = [];
    for (var id in (state.liveApplied || {})) {
      if (!Object.prototype.hasOwnProperty.call(state.liveApplied, id)) continue;
      var j = LIVE_BY_ID[id];
      if (j) out.push(j);
    }
    out.sort(liveCompare);
    return out;
  }
  function plannerAvailKeys(p) {
    var out = [];
    for (var i = 0; i < p.units.length; i++) {
      var u = p.units[i];
      if (!isUnitShown(u) || isProUnit(u)) continue;
      var v = state.verdicts[u.key];
      if (v && verdictTone(v.status) === 'avail') out.push(u.key);
    }
    return out;
  }
  // 달력 점(●)은 딱 2개만: 관심 공고(saved) · 지원 공고(applied). 마감 지난 공고는 자동 숨김.
  function plannerMarkMap(today, now) {
    var map = {};
    function slot(ds) { if (!map[ds]) map[ds] = { saved: 0, applied: 0 }; return map[ds]; }
    var mine = myMarkedList();
    for (var i = 0; i < mine.length; i++) {
      var rec = mine[i].rec, p = rec.posting, ds = p.deadline.date;
      if (!ds || ds < today) continue;
      if (isDeadlinePast(ds, p.deadline.time, now)) continue;
      if (mine[i].st === 'applied') slot(ds).applied++;
      else slot(ds).saved++;
    }
    var liked = plannerLikedLive();
    for (var k = 0; k < liked.length; k++) {
      var j = liked[k];
      if (liveIsRolling(j)) continue;
      var d = String(j.deadline || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < today) continue;
      if (isDeadlinePast(d, liveDeadlineTime(j), now)) continue;   // v8.7.4.4 — 같은 날 마감 시각 지난 공고는 달력 점에서도 숨김
      slot(d).saved++;
    }
    var appliedLive = plannerAppliedLive();
    for (var ka = 0; ka < appliedLive.length; ka++) {
      var ja = appliedLive[ka];
      if (liveIsRolling(ja)) continue;
      var da = String(ja.deadline || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(da) || da < today) continue;
      if (isDeadlinePast(da, liveDeadlineTime(ja), now)) continue;
      slot(da).applied++;
    }
    return map;
  }
  function plannerDayMarks(map, ds, today) {
    if (ds < today) return { n: 0, dots: [], nara: false };
    var m = map[ds];
    if (!m) return { n: 0, dots: [], nara: false };
    var dots = [];
    if (m.applied > 0) dots.push('applied');
    if (m.saved > 0) dots.push('saved');
    return { n: m.saved + m.applied, dots: dots, nara: false };
  }
  function plannerSortJudged(arr) {
    var rank = { applied: 0, saved: 1, avail: 2 };
    function r(x) {
      if (x.info.applied.length) return rank.applied;
      if (x.info.saved.length) return rank.saved;
      return rank.avail;
    }
    return arr.slice().sort(function (a, b) {
      var d = r(a) - r(b);
      if (d) return d;
      return a.p.id < b.p.id ? -1 : 1;
    });
  }
  function plannerBestBadge(best) {
    if (!state.profileSet || !best) return '';
    var txt = best.tone === 'avail' ? '✓ 지원 가능 ' + best.n : best.tone === 'cond' ? '조건부 ' + best.n : best.tone === 'hold' ? '보류 ' + best.n : '지원 불가 ' + best.n;
    return '<span class="badge st-' + best.tone + '">' + esc(txt) + '</span>';
  }
  function plannerFavBtn(p, info, availKeys) {
    if (info.applied.length) return '<span class="di-fav applied" aria-label="지원 공고">✓ 지원</span>';
    if (info.saved.length) return '<button type="button" class="di-fav on" data-action="planner-like-judged" data-pid="' + esc(p.id) + '" aria-pressed="true" aria-label="관심 해제">★ 관심</button>';
    if (availKeys && availKeys.length) return '<button type="button" class="di-fav" data-action="planner-like-judged" data-pid="' + esc(p.id) + '" aria-pressed="false" aria-label="관심 공고로 저장">☆ 관심</button>';
    return '';
  }
  function plannerJudgedRow(x, today) {
    var p = x.p, info = x.info;
    var my = info.saved.length + info.applied.length;
    var h = [];
    h.push('<article class="day-item' + (my ? ' has-my' : '') + '" data-pid="' + esc(p.id) + '">');
    h.push(orgMarkHtml(p.org));
    h.push('<div class="di-body">');
    h.push('<div class="di-top"><span class="di-org">' + esc(p.org) + '</span><span class="di-flags">' + ddayHtml(p.deadline.date, today) + plannerBestBadge(info.best) + '</span></div>');
    if (info.ku) h.push('<div class="di-key">' + esc(prettyUnitName(info.ku.name)) + (info.shown.length > 1 ? ' <small>외 ' + (info.shown.length - 1) + '개 단위</small>' : '') + '</div>');
    else h.push('<div class="di-key">' + esc(p.title) + '</div>');
    h.push('<div class="di-meta">');
    h.push(plannerFavBtn(p, info, x.availKeys));
    if (my) h.push('<span class="pl-auto">✓ 자동 저장됨</span>');
    if (info.saved.length) h.push('<span class="tag-my saved">★ 관심 ' + info.saved.length + '</span>');
    if (info.applied.length) h.push('<span class="tag-my applied">✓ 지원 ' + info.applied.length + '</span>');
    h.push('<span class="di-when">' + esc(p.deadline.time ? p.deadline.time + ' 마감' : '마감일') + '</span>');
    var cs = [];
    if (state.profileSet) {
      if (info.counts.avail) cs.push('가능 ' + info.counts.avail);
      if (info.counts.cond) cs.push('조건부 ' + info.counts.cond);
      if (info.counts.hold) cs.push('보류 ' + info.counts.hold);
      if (info.counts.reject) cs.push('불가 ' + info.counts.reject);
    }
    if (cs.length) h.push('<span class="di-counts">' + esc(cs.join(' · ')) + '</span>');
    h.push('</div>');
    h.push('<div class="di-actions">');
    h.push('<a class="di-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>');
    h.push('<button type="button" class="di-ics" data-action="ics-posting" data-pid="' + esc(p.id) + '">캘린더 저장</button>');
    h.push('<button type="button" class="di-open" data-action="cal-open" data-pid="' + esc(p.id) + '">공고 보기</button>');
    h.push('</div></div></article>');
    return h.join('');
  }
  function plannerLiveRow(j, today) {
    var dd = liveDday(j, today);
    var pay = livePayText(j);
    var emp = liveEmpOf(j);
    var mark = liveMarkOf(j.id);
    var h = [];
    h.push('<article class="day-item live-item has-my" data-lid="' + esc(j.id) + '" data-mark="' + esc(mark || '') + '">');
    h.push(orgMarkHtml(j.org));
    h.push('<div class="di-body">');
    h.push('<div class="di-top"><span class="di-org">' + esc(j.org || '기관 미상') + '</span><span class="di-flags">' + liveDdayHtml(j, today) + '</span></div>');
    h.push('<div class="di-key">' + esc(j.title) + '</div>');
    h.push('<div class="di-meta">');
    if (mark === 'applied') h.push('<button type="button" class="di-fav on ap" data-action="live-to-saved" data-lid="' + esc(j.id) + '" aria-label="관심 공고로 내리기">✓ 지원</button>');
    else h.push('<button type="button" class="di-fav on" data-action="live-like" data-lid="' + esc(j.id) + '" aria-pressed="true" aria-label="관심 해제">★ 관심</button>');
    h.push('<span class="pl-auto">✓ 자동 저장됨</span>');
    h.push('<span class="di-when">' + (dd.rolling ? '상시 모집' : esc(shortDateKo(j.deadline)) + ' ' + esc(dd.label)) + ' · ' + esc(liveRegOf(j)) + (emp.text ? ' · ' + esc(emp.text) : '') + (pay ? ' · ' + esc(pay) : '') + '</span>');
    h.push('</div>');
    h.push('<div class="di-actions">');
    h.push('<a class="di-link" href="' + esc(j.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>');
    h.push('<button type="button" class="di-ics" data-action="ics-live" data-lid="' + esc(j.id) + '">캘린더 저장</button>');
    h.push('<button type="button" class="di-open" data-action="open-live" data-lid="' + esc(j.id) + '">공고 보기</button>');
    h.push('</div></div></article>');
    return h.join('');
  }
  function plannerNaraRow(p, today) {
    var h = [];
    h.push('<article class="day-item nara-item is-match" data-nid="' + esc(p.id) + '">');
    h.push(orgMarkHtml(p.org));
    h.push('<div class="di-body">');
    h.push('<div class="di-top"><span class="di-org">' + esc(p.org) + '</span><span class="di-flags"><span class="nbadge-match">목록 매칭</span>' + ddayHtml(p.deadline, today) + '</span></div>');
    h.push('<div class="di-key">' + esc(p.job) + ' <small>' + esc(p.level) + ' · ' + esc(p.region) + '</small></div>');
    h.push('<div class="di-title">' + esc(p.title) + '</div>');
    h.push('<div class="di-meta"><span class="di-when">교육청·학교 공고 · 목록 매칭 · 판정 없음(원문 확인)</span></div>');
    h.push('<div class="di-actions"><a class="di-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>'
      + '<button type="button" class="di-ics" data-action="ics-nara" data-nid="' + esc(p.id) + '">캘린더 저장</button></div>');
    h.push('</div></article>');
    return h.join('');
  }
  function plannerDayData(sel, today, now) {
    var out = { judged: [], live: [], nara: [] };
    for (var i = 0; i < POSTINGS.length; i++) {
      var p = POSTINGS[i];
      if (p.deadline.date !== sel) continue;
      if (sel < today) continue;
      if (isDeadlinePast(sel, p.deadline.time, now)) continue;
      var info = postingCalInfo(p);
      var showAvail = state.profileSet && info.counts.avail > 0;
      if (!showAvail && !info.my) continue;   // 지원 불가(또는 판정 불가) 공고는 기본에서 제외
      out.judged.push({ p: p, info: info, availKeys: plannerAvailKeys(p) });
    }
    out.judged = plannerSortJudged(out.judged);
    var liked = plannerLikedLive();
    for (var k = 0; k < liked.length; k++) {
      var j = liked[k];
      if (liveIsRolling(j)) continue;
      if (String(j.deadline || '').slice(0, 10) !== sel) continue;
      if (sel < today || isDeadlinePast(sel, liveDeadlineTime(j), now)) continue;
      out.live.push(j);
    }
    var appliedLive = plannerAppliedLive();
    for (var ka = 0; ka < appliedLive.length; ka++) {
      var ja = appliedLive[ka];
      if (liveIsRolling(ja)) continue;
      if (String(ja.deadline || '').slice(0, 10) !== sel) continue;
      if (sel < today || isDeadlinePast(sel, liveDeadlineTime(ja), now)) continue;
      out.live.push(ja);
    }
    if (plannerSpOn()) {
      for (var n = 0; n < SP_POSTINGS.length; n++) {
        var sp = SP_POSTINGS[n];
        if (sp.deadline !== sel || sel < today || !naraIsMatch(sp)) continue;
        out.nara.push(sp);
      }
    }
    return out;
  }
  function renderPlannerDayPanel(sel, today, now) {
    var data = plannerDayData(sel, today, now);
    var parts = String(sel).split('-');
    var md = Number(parts[1]) + '.' + parts[2];
    var total = data.judged.length + data.live.length + data.nara.length;
    var h = [];
    h.push('<section class="day-panel" data-date="' + esc(sel) + '" aria-label="선택한 날짜 일정">');
    h.push('<div class="day-head"><div class="day-title"><b>' + md + '</b><span class="day-dow">' + weekdayKo(sel) + '요일</span>'
      + (sel === today ? '<span class="day-today">오늘</span>' : '') + ddayHtml(sel, today) + '</div>'
      + '<span class="day-total">' + total + '건</span></div>');
    if (!total) {
      h.push('<div class="day-none">' + (sel < today ? '지난 날짜예요.' : '이 날은 예정된 마감·일정이 없어요.') + '</div>');
      h.push('</section>');
      return h.join('');
    }
    if (data.judged.length) {
      h.push('<div class="day-sec"><b>공공기관 공고 마감</b><span>' + data.judged.length + '건</span></div>');
      h.push('<div class="day-items">');
      data.judged.forEach(function (x) { h.push(plannerJudgedRow(x, today)); });
      h.push('</div>');
    }
    if (data.live.length) {
      var hasAppLive = data.live.some(function (lj) { return liveMarkOf(lj.id) === 'applied'; });
      h.push('<div class="day-sec"><b>' + (hasAppLive ? '관심·지원 공고' : '관심 공고') + '</b><span>' + data.live.length + '건</span></div>');
      h.push('<div class="day-items">');
      data.live.forEach(function (j) { h.push(plannerLiveRow(j, today)); });
      h.push('</div>');
    }
    if (data.nara.length) {
      h.push('<div class="day-sec"><b>교육청·학교 공고</b><span>' + data.nara.length + '건 · 목록 매칭</span></div>');
      h.push('<div class="day-items">');
      data.nara.forEach(function (p) { h.push(plannerNaraRow(p, today)); });
      h.push('</div>');
    }
    h.push('</section>');
    return h.join('');
  }
  function plannerUpcomingData(today, now) {
    var groups = {}, dates = [], total = 0;
    function add(ds, kind, x) {
      if (!groups[ds]) { groups[ds] = []; dates.push(ds); }
      groups[ds].push({ kind: kind, x: x });
      total++;
    }
    for (var i = 0; i < POSTINGS.length; i++) {
      var p = POSTINGS[i];
      if (!p.deadline.date || p.deadline.date < today) continue;
      if (isDeadlinePast(p.deadline.date, p.deadline.time, now)) continue;
      var info = postingCalInfo(p);
      var avail = state.profileSet && info.counts.avail > 0;
      if (!avail && !info.my) continue;
      add(p.deadline.date, 'judged', { p: p, info: info, availKeys: plannerAvailKeys(p) });
    }
    var liked = plannerLikedLive();
    for (var k = 0; k < liked.length; k++) {
      var j = liked[k];
      if (liveIsRolling(j)) continue;
      var d = String(j.deadline || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < today) continue;
      if (isDeadlinePast(d, liveDeadlineTime(j), now)) continue;   // v8.7.4.4 — 같은 날 마감 시각 지난 관심 공고는 다가오는 일정에서 숨김
      add(d, 'live', j);
    }
    var appliedLive = plannerAppliedLive();
    for (var ka = 0; ka < appliedLive.length; ka++) {
      var ja = appliedLive[ka];
      if (liveIsRolling(ja)) continue;
      var da = String(ja.deadline || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(da) || da < today) continue;
      if (isDeadlinePast(da, liveDeadlineTime(ja), now)) continue;
      add(da, 'live', ja);
    }
    if (plannerSpOn()) {
      for (var n = 0; n < SP_POSTINGS.length; n++) {
        var sp = SP_POSTINGS[n];
        if (!sp.deadline || sp.deadline < today || !naraIsMatch(sp)) continue;
        add(sp.deadline, 'nara', sp);
      }
    }
    dates.sort();
    return { groups: groups, dates: dates, total: total };
  }
  function renderPlannerUpcoming(today, now) {
    var up = plannerUpcomingData(today, now);
    var h = [];
    h.push('<section class="tl v873-upcoming" aria-label="다가오는 일정">');
    h.push('<div class="tl-head"><h2>다가오는 일정</h2><span>' + (up.total ? '오늘부터 ' + up.total + '건' : '') + '</span></div>');
    if (!up.total) {
      h.push('<div class="tl-empty">' + (state.profileSet
        ? '지금은 다가오는 일정이 없어요. 홈 카드에서 북마크(관심 공고)를 누른 공고가 여기에 모여요.'
        : '지금은 다가오는 일정이 없어요. 내 조건을 설정하면 지원 가능한 공고의 마감도 함께 모여요.') + '</div>');
      h.push('</section>');
      return h.join('');
    }
    h.push('<ol class="tl-list">');
    up.dates.forEach(function (ds) {
      var dd = ddayInfo(ds, today);
      var gp = ds.split('-');
      var items = up.groups[ds];
      var judged = items.filter(function (x) { return x.kind === 'judged'; });
      var lives = items.filter(function (x) { return x.kind === 'live'; });
      var naras = items.filter(function (x) { return x.kind === 'nara'; });
      h.push('<li class="tl-group t-' + dd.tone + '" data-date="' + esc(ds) + '">');
      h.push('<div class="tl-ghead"><span class="tl-date">' + Number(gp[1]) + '.' + gp[2] + ' <small>(' + weekdayKo(ds) + ')</small></span>' + ddayHtml(ds, today) + '<span class="tl-gcount">' + items.length + '건</span></div>');
      h.push('<div class="tl-items">');
      plannerSortJudged(judged.map(function (x) { return x.x; })).forEach(function (x) { h.push(plannerJudgedRow(x, today)); });
      lives.forEach(function (x) { h.push(plannerLiveRow(x.x, today)); });
      naras.forEach(function (x) { h.push(plannerNaraRow(x.x, today)); });
      h.push('</div></li>');
    });
    h.push('</ol>');
    h.push('</section>');
    return h.join('');
  }
  function todayBtnHtml(todayMd, isHere, today) {
    return '<button type="button" class="pl-today' + (isHere ? ' here' : '') + '" data-action="cal-today" aria-label="오늘(' + today + ')로 이동">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/><circle cx="12" cy="16" r="1.7" fill="currentColor" stroke="none"/></svg>'
      + '<span class="pl-today-txt">오늘<b>' + todayMd + '</b></span></button>';
  }
  function monthView(today) {
    var ym = state.calMonth || monthOf(today);
    state.calMonth = ym;
    var yr = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7));
    var firstDow = new Date(parseDateStr(ym + '-01')).getUTCDay();
    var daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    return { ym: ym, yr: yr, mo: mo, firstDow: firstDow, daysInMonth: daysInMonth, todayMonth: monthOf(today) };
  }
  function plannerGridHtml(ym, yr, mo, firstDow, daysInMonth, sel, today, marksFor) {
    var todayMonth = monthOf(today);
    var h = [];
    h.push('<div class="cal-head"><button type="button" class="cal-nav" data-action="cal-prev" aria-label="이전 달">‹</button>'
      + '<div class="cal-title"><b>' + yr + '년 ' + mo + '월</b>' + (ym === todayMonth ? '<span class="cal-this">이번 달</span>' : '') + '</div>'
      + '<button type="button" class="cal-nav" data-action="cal-next" aria-label="다음 달">›</button></div>');
    h.push('<div class="cal-grid">');
    WEEKDAYS.forEach(function (w, i) { h.push('<div class="cal-dow' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') + '">' + w + '</div>'); });
    for (var i = 0; i < firstDow; i++) h.push('<div class="cal-cell empty" aria-hidden="true"></div>');
    for (var d = 1; d <= daysInMonth; d++) {
      var ds = ym + '-' + pad2(d);
      var wd = new Date(parseDateStr(ds)).getUTCDay();
      var marks = marksFor(ds);
      var cls = 'cal-cell' + (wd === 0 ? ' sun' : wd === 6 ? ' sat' : '') + (marks.n ? ' has' : '') + (ds === today ? ' today' : '') + (sel === ds ? ' sel' : '') + (ds < today ? ' past' : '');
      var mk = '';
      if (marks.n) {
        mk = '<span class="cal-mk"><span class="cdot-row">' + marks.dots.map(function (c) { return '<i class="cdot ' + c + '"></i>'; }).join('') + '</span>'
          + '<span class="cal-cnt">' + marks.n + '</span></span>';
      }
      var aria = mo + '월 ' + d + '일 ' + weekdayKo(ds) + '요일' + (ds === today ? ' (오늘)' : '') + (marks.n ? ', 관심·지원 ' + marks.n + '건' : ', 일정 없음');
      h.push('<button type="button" class="' + cls + '" data-action="cal-select" data-date="' + ds + '" aria-pressed="' + (sel === ds) + '" aria-label="' + esc(aria) + '">'
        + '<span class="cal-num">' + d + '</span>' + mk + '</button>');
    }
    h.push('</div>');
    return h.join('');
  }
  function renderCalendar() {
    var el = $('screen-calendar');
    var today = todayStr();
    var now = kstNow();
    if (!state.calMonth) state.calMonth = monthOf(today);
    var mv = monthView(today);
    var ym = mv.ym, yr = mv.yr, mo = mv.mo, firstDow = mv.firstDow, daysInMonth = mv.daysInMonth, todayMonth = mv.todayMonth;
    var markMap = plannerMarkMap(today, now);
    var up = plannerUpcomingData(today, now);
    var myN = 0;
    Object.keys(markMap).forEach(function (ds) { myN += markMap[ds].saved + markMap[ds].applied; });
    var sel = state.calSelected;
    if (!sel) {
      var hasOn = function (ds) {
        return !!((markMap[ds] && (markMap[ds].saved + markMap[ds].applied)) || (up.groups[ds] && up.groups[ds].length));
      };
      var firstOn = null;
      for (var k = 1; k <= daysInMonth; k++) {
        var cand = ym + '-' + pad2(k);
        if (hasOn(cand)) { firstOn = cand; break; }
      }
      // 오늘에 일정이 있으면 오늘, 없으면 이번 달 가장 가까운 다가오는 일정 날(없으면 오늘 · 다른 달이면 첫 일정 날)
      if (ym === todayMonth && hasOn(today)) sel = today;
      else if (ym === todayMonth) {
        sel = null;
        for (k = 1; k <= daysInMonth; k++) {
          var c2 = ym + '-' + pad2(k);
          if (c2 >= today && hasOn(c2)) { sel = c2; break; }
        }
        if (!sel) sel = today;
      } else {
        sel = firstOn || (ym + '-01');
      }
    }
    var todayMd = Number(today.slice(5, 7)) + '/' + Number(today.slice(8, 10));
    var isHere = (ym === todayMonth && sel === today);

    var h = [];
    h.push('<div class="page-head"><h1>플래너</h1><p>관심·지원한 공고의 마감을 한눈에 봐요.</p></div>');
    h.push('<div class="pl-summary">');
    h.push('<div class="pl-stat"><span class="pl-stat-lbl"><i class="cdot avail"></i>다가오는 마감</span><span class="pl-stat-val"><b>' + up.total + '</b>건</span></div>');
    h.push('<div class="pl-stat"><span class="pl-stat-lbl"><i class="cdot saved"></i>내 관심·지원</span><span class="pl-stat-val"><b>' + myN + '</b>건</span></div>');
    h.push(todayBtnHtml(todayMd, isHere, today));
    h.push('</div>');
    h.push('<div class="cal-wrap">');
    h.push(plannerGridHtml(ym, yr, mo, firstDow, daysInMonth, sel, today, function (ds) { return plannerDayMarks(markMap, ds, today); }));
    h.push('<div class="cal-legend"><span><i class="cdot saved"></i>관심 공고</span><span><i class="cdot applied"></i>지원 공고</span></div>');
    if (plannerSpOn()) {
      h.push('<div class="cal-spnote">특수교사 자격증 선택됨 · 교육청·학교 공고는 목록 매칭만 표시해요(판정 없음 · 원문 확인)</div>');
    }
    h.push('</div>');
    h.push(renderPlannerDayPanel(sel, today, now));
    h.push(renderPlannerUpcoming(today, now));
    // v8.7.4 — ☆ 관심 · ✓ 지원 체크 → 자동 저장(내 공고·플래너) · 저장 버튼은 '지원 가능 마감 전체 저장' 단일
    // v8.7.4.11 — 캘린더 저장을 한 줄로 단순화(설명 문장 벽 제거 · 1줄 호환 안내만)
    h.push('<div class="pl-export"><div class="pl-export-h"><b>캘린더 저장</b></div>');
    h.push('<div class="cal-actions single"><button type="button" class="act-btn primary" data-action="ics-available">지원 가능 마감 전체 저장</button></div>');
    h.push('<div class="ics-note">.ics 파일 하나로 저장돼요 — 아이폰·갤럭시·구글 캘린더·PC 모두 열려요</div></div>');
    h.push('<div class="foot-note">현재 시각 기준 마감된 공고는 자동으로 숨겨요 · 관심·지원 표시는 이 브라우저에만 저장돼요.</div>');
    el.innerHTML = h.join('');

    if (plannerLastAction === 'cal-select') {
      plannerLastAction = null;
      var dp = el.querySelector('.day-panel');
      if (dp && dp.scrollIntoView) { try { dp.scrollIntoView({ block: 'nearest' }); } catch (e) { /* noop */ } }
    }
  }

  // ---------- 내 공고 (v8.7.4.11 — 관심 · 지원 · 마감 탭 · 지원 공고 분리 · 1탭 캘린더 저장) ----------
  function statusLiveCard(j, today, mark) {
    var dd = liveDday(j, today);
    var pay = livePayText(j);
    var emp = liveEmpOf(j);
    var isSaved = mark === 'saved';
    var h = [];
    h.push('<div class="st-card live" data-lid="' + esc(j.id) + '" data-mark="' + esc(mark) + '">');
    h.push('<div class="sc-top"><div style="min-width:0"><div class="sc-org">' + esc(j.org || '기관 미상') + '</div>'
      + '<div class="sc-name">' + esc(j.title || '') + '</div>'
      + '<div class="sc-meta">' + (dd.rolling ? '상시 모집' : esc(shortDateKo(j.deadline)) + ' ' + esc(dd.label)) + ' · ' + esc(liveRegOf(j)) + (emp.text ? ' · ' + esc(emp.text) : '') + (pay ? ' · ' + esc(pay) : '') + '</div></div>'
      + '<div class="sc-side">' + liveCardBadgesHtml(j, today, hasParsedDetail(j.id)) + '</div></div>');
    h.push('<div class="sc-actions">');
    if (isSaved) h.push('<button type="button" class="ok" data-action="live-to-applied" data-lid="' + esc(j.id) + '">지원 공고로 이동</button>');
    else h.push('<button type="button" class="ok back" data-action="live-to-saved" data-lid="' + esc(j.id) + '">관심 공고로 내리기</button>');
    h.push('<button type="button" data-action="ics-live" data-lid="' + esc(j.id) + '">캘린더 저장</button>');
    h.push('</div>');
    h.push('<div class="sc-links">'
      + '<button type="button" class="lnk" data-action="open-live" data-lid="' + esc(j.id) + '">상세 보기</button>'
      + '<a class="lnk" href="' + esc(j.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>'
      + '<button type="button" class="lnk rm" data-action="' + (isSaved ? 'live-like' : 'live-remove') + '" data-lid="' + esc(j.id) + '">' + (isSaved ? '☆ 관심 해제' : '✕ 지원 해제') + '</button></div>');
    h.push('</div>');
    return h.join('');
  }
  function statusUnitCard(rec, today, mark) {
    var p = rec.posting, u = rec.unit, v = state.verdicts[u.key];
    var isSaved = mark === 'saved';
    var h = [];
    h.push('<div class="st-card" data-key="' + esc(u.key) + '" data-mark="' + esc(mark) + '">');
    h.push('<div class="sc-top"><div style="min-width:0"><div class="sc-org">' + esc(p.org) + ' · ' + esc(p.id) + '</div>'
      + '<div class="sc-name">' + esc(prettyUnitName(u.name)) + '</div>'
      + '<div class="sc-meta">' + esc(fmtDateKo(p.deadline.date)) + (p.deadline.time ? ' ' + esc(p.deadline.time) : '') + ' · ' + esc(u.employment_type) + ' · ' + esc((u.region || []).join('·')) + '</div></div>'
      + '<div class="sc-side">' + (v ? badgeHtml(v.status) : '') + ddayHtml(p.deadline.date, today) + '</div></div>');
    h.push('<div class="sc-actions">');
    if (isSaved) h.push('<button type="button" class="ok" data-action="move-to-applied" data-key="' + esc(u.key) + '">지원 공고로 이동</button>');
    else h.push('<button type="button" class="ok back" data-action="move-to-saved" data-key="' + esc(u.key) + '">관심 공고로 내리기</button>');
    h.push('<button type="button" data-action="ics-one" data-key="' + esc(u.key) + '">캘린더 저장</button>');
    h.push('</div>');
    h.push('<div class="sc-links">'
      + '<button type="button" class="lnk" data-action="open-unit" data-key="' + esc(u.key) + '">상세 보기</button>'
      + '<a class="lnk" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>'
      + '<button type="button" class="lnk rm" data-action="toggle-clear" data-key="' + esc(u.key) + '">' + (isSaved ? '☆ 관심 해제' : '✕ 지원 해제') + '</button></div>');
    h.push('</div>');
    return h.join('');
  }
  function renderStatus() {
    var el = $('screen-status');
    var today = todayStr();
    var now = kstNow();
    var focus = state.statusFocus || 'all';   // 'all' | 'saved' | 'applied' | 'past'
    var saved = [], applied = [], past = [];
    function pushLive(j, mark) {
      var isPast = plannerIsPastLive(j);
      var item = { kind: 'live', j: j, mark: mark, past: isPast, deadline: String(j.deadline || '').slice(0, 10) };
      if (isPast) past.push(item); else if (mark === 'saved') saved.push(item); else applied.push(item);
    }
    plannerLikedLive().forEach(function (j) { pushLive(j, 'saved'); });
    plannerAppliedLive().forEach(function (j) { pushLive(j, 'applied'); });
    for (var i = 0; i < UNITS.length; i++) {
      var rec = UNITS[i], st = unitStatus(rec.unit.key);
      if (st !== 'saved' && st !== 'applied') continue;
      var pd = rec.posting.deadline, isP = isDeadlinePast(pd.date, pd.time, now);
      var it = { kind: 'unit', rec: rec, mark: st, past: isP, deadline: pd.date || '' };
      if (isP) past.push(it); else if (st === 'saved') saved.push(it); else applied.push(it);
    }
    function byDead(a, b) { return a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : 0; }
    saved.sort(byDead); applied.sort(byDead); past.sort(byDead);
    var totalN = saved.length + applied.length + past.length;

    var h = [];
    h.push('<div class="page-head"><h1>내 공고</h1><p>관심·지원 표시한 공고가 여기에 모여요 · 이 브라우저에만 저장돼요.</p></div>');
    // v8.7.4.11 — 상단 관심·지원·마감 숫자 전부 클릭 버튼(누르면 그 목록만 · 다시 누르면 전체)
    h.push('<div class="status-sum" role="tablist" aria-label="내 공고 구분">'
      + '<button type="button" class="cell' + (focus === 'saved' ? ' on' : '') + '" role="tab" aria-selected="' + (focus === 'saved' ? 'true' : 'false') + '" data-action="status-focus" data-val="saved"><div class="num">' + saved.length + '</div><div class="lbl">관심</div></button>'
      + '<button type="button" class="cell' + (focus === 'applied' ? ' on' : '') + '" role="tab" aria-selected="' + (focus === 'applied' ? 'true' : 'false') + '" data-action="status-focus" data-val="applied"><div class="num">' + applied.length + '</div><div class="lbl">지원</div></button>'
      + '<button type="button" class="cell' + (focus === 'past' ? ' on' : '') + '" role="tab" aria-selected="' + (focus === 'past' ? 'true' : 'false') + '" data-action="status-focus" data-val="past"><div class="num">' + past.length + '</div><div class="lbl">마감</div></button>'
      + '</div>');
    if (!totalN) {
      h.push('<div class="empty"><b>아직 저장한 공고가 없어요</b>홈 카드 오른쪽 위 북마크를 누르거나, 공고 상세에서 「관심」·「지원」을 누르면 여기에 모여요.</div>');
      el.innerHTML = h.join('');
      return;
    }
    if (focus !== 'all') {
      h.push('<div class="st-focus-bar"><span>' + (focus === 'saved' ? '관심 공고' : focus === 'applied' ? '지원 공고' : '마감 지난 공고') + '만 보고 있어요</span>'
        + '<button type="button" class="link-btn" data-action="status-focus" data-val="all">전체 보기</button></div>');
    }
    // 1탭 캘린더 저장(.ics) — 관심·지원 공고 전체를 한 파일로 · 개별 저장은 카드 안 '캘린더 저장' 버튼
    if (focus !== 'past' && (saved.length + applied.length) > 0) {
      h.push('<div class="st-ics-bar"><button type="button" class="act-btn primary" data-action="ics-saved">관심·지원 공고 전체 캘린더 저장</button>'
        + '<div class="ics-note">.ics 파일 하나로 저장돼요 — 아이폰·갤럭시·구글 캘린더·PC 모두 열려요</div></div>');
    }
    var self = { h: h };
    function renderSec(items, cls, label) {
      if (!items.length) return;
      if (focus !== 'all' && focus !== cls) return;
      self.h.push('<section class="st-sec st-sec-' + cls + '" id="stSec-' + cls + '">');
      self.h.push('<div class="month-label"><b>' + label + '</b><span>' + items.length + '건</span></div>');
      items.forEach(function (x) {
        if (x.kind === 'live') self.h.push(statusLiveCard(x.j, today, x.mark));
        else self.h.push(statusUnitCard(x.rec, today, x.mark));
      });
      self.h.push('</section>');
    }
    renderSec(saved, 'saved', '관심 공고');
    renderSec(applied, 'applied', '지원 공고');
    renderSec(past, 'past', '마감 지난 공고');
    if (focus !== 'all' && ((focus === 'saved' && !saved.length) || (focus === 'applied' && !applied.length) || (focus === 'past' && !past.length))) {
      h.push('<div class="empty"><b>' + (focus === 'saved' ? '관심 공고' : focus === 'applied' ? '지원 공고' : '마감 지난 공고') + '가 없어요</b>다른 탭을 눌러 확인해 보세요.</div>');
    }
    el.innerHTML = h.join('');
  }

  // ---------- 내 조건 ----------
  // 필수/선택 칩 — 판정 규칙(judgeRules R1~R10)이 그 값을 실제로 쓰는지로만 나눈다.
  function rqChip(kind) { return '<em class="rq-chip ' + (kind === '필수' ? 'req' : 'opt') + '">' + kind + '</em>'; }
  // v8.7.3 — 내 조건 다이어트: '면허직 포함' 한 줄 + ? 말풍선(모바일 탭 / PC 호버) + 스위치 · 7줄 설명문은 말풍선으로 이동
  //   v8.7.4.4 — 제목 옆 괄호 숫자 '(611)' 제거(직렬 칩·? 도움말·토글 동작은 그대로)
  function tipHtml(key, text, small) {
    var open = state.tipOpen === key;
    var tipLab = { lic: '면허직 포함 설명', org: '관심 기관 설명', cert: '자격증 설명', specup: '스펙업 추천 설명', cond: '미입력 항목 계산 기준 설명' }[key] || '설명';
    return '<span class="tip-wrap' + (open ? ' open' : '') + '"><button type="button" class="q-mark" data-action="tip-toggle" data-tip="' + key + '" aria-label="' + tipLab + '" aria-expanded="' + (open ? 'true' : 'false') + '">?</button>'
      + '<span class="tip-bubble" role="tooltip" id="tip-' + key + '">' + text + (small ? '<small>' + small + '</small>' : '') + '</span></span>';
  }
  function renderLicenseUnifiedSection() {
    var on = !!state.showLicenseFact;
    var cats = licenseCatList(LIVE_LICENSE);
    var total = LIVE_N.license;
    var chosen = (state.licenseCats || []).filter(function (c) { return cats.some(function (x) { return x.key === c; }); });
    var h = [];
    h.push('<div class="sec license-unified-sec" id="licenseFactSec"><div class="lic-row">');
    h.push('<b>면허직 포함</b>');
    h.push(tipHtml('lic', '교사·간호·약사·사회복지 등 면허 필수 공고만 따로 봅니다.<br><br>첨부 공고문은 아직 판독하지 않아 공고 정보만 제공해요. 자격 요건은 원문에서 확인하세요.'));
    h.push('<button type="button" class="switch' + (on ? ' on' : '') + '" id="licenseFactToggle" data-action="toggle-license-fact" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" aria-label="면허직 포함"></button>');
    h.push('</div>');
    if (on) {
      h.push('<div class="lic-cats" id="licenseCats">');
      h.push('<div class="lic-cats-head"><b>어떤 직렬을 볼까요?</b><span>여러 개 고를 수 있어요 · 공고 실측 기준</span></div>');
      h.push('<div class="lic-cat-grid" id="licenseCatChips" role="group" aria-label="면허직 직렬 선택">');
      h.push('<button type="button" class="lic-cat' + (!chosen.length ? ' on' : '') + '" data-action="license-cat" data-cat="all" aria-pressed="' + (!chosen.length ? 'true' : 'false') + '">전체 면허직 <span class="cnt">' + fmtNum(total) + '</span></button>');
      cats.forEach(function (c) {
        var sel = chosen.indexOf(c.key) !== -1;
        h.push('<button type="button" class="lic-cat' + (sel ? ' on' : '') + '" data-action="license-cat" data-cat="' + esc(c.key) + '" aria-pressed="' + (sel ? 'true' : 'false') + '">' + esc(c.key) + ' <span class="cnt">' + fmtNum(c.count) + '</span></button>');
      });
      h.push('</div>');
      h.push('<div class="fhint lic-cat-hint" id="licenseCatHint">' + (chosen.length
        ? '고른 직렬: <b>' + esc(chosen.join(' · ')) + '</b> — 홈을 열면 이 직렬 공고만 먼저 보여요.'
        : '직렬을 고르지 않으면 전체 면허직 ' + fmtNum(total) + '건을 보여요.') + '</div>');
      h.push('</div>');
    }
    h.push('</div>');
    return h.join('');
  }
  // v8.7.4.17 — 내 조건 맨 아래 '글씨 크기' 3단계(작게 / 보통 / 크게) · 조용한 1줄 설정(조건이 아니라 화면 표시 설정)
  function renderFontScaleSection() {
    var cur = sanitizeFontScale(state.fontScale);
    var h = [];
    h.push('<div class="sec font-scale-sec" id="fontScaleSec"><div class="fs-row">');
    h.push('<div class="fs-text"><b>글씨 크기</b><span>화면에 보이는 글씨만 바뀌어요</span></div>');
    h.push('<div class="seg fs-seg" id="fontScaleSeg" role="group" aria-label="글씨 크기">');
    FONT_SCALES.forEach(function (s) {
      var on = cur === s;
      h.push('<button type="button" class="' + (on ? 'on' : '') + '" data-action="set-font-scale" data-val="' + s + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + FONT_SCALE_LABELS[s] + '</button>');
    });
    h.push('</div></div></div>');
    return h.join('');
  }
  // v8.7.4.12 — 내 조건 안 ‘관심 기관’ 섹션 (검색·추가/삭제 칩)
  // v8.7.4.13 — 카드 다이어트: 헤더(관심 기관 + 선택 + ? 팝오버 + 우측 N곳) · 안내문/하단 캐프션 제거 · 빈 상태 1줄
  function renderFollowedOrgSectionHtml() {
    var followed = state.followedOrgs || [];
    var h = [];
    h.push('<div class="sec follow-org-sec" id="followedOrgSec"><h2 class="sec-h">관심 기관 ' + rqChip('선택')
      + tipHtml('org', '조건과 달라도 홈의 \'★ 관심 기관\'에서<br>따로 모아 볼 수 있어요.<br><br>여러 곳을 동시에 찜할 수 있어요.')
      + '<span class="sec-count" id="followedOrgCount">' + fmtNum(followed.length) + '곳</span></h2><div class="sec-body">');
    h.push('<div class="cert-search-wrap org-search-wrap"><input class="text-input" id="orgSearch" type="search" autocomplete="off" placeholder="기관 이름 검색 (예: 한국도로공사)" value="' + esc(state.orgQuery || '') + '" aria-label="관심 기관 검색"></div>');
    h.push('<div class="cert-results org-results" id="orgResults" hidden></div>');
    h.push('<div class="held-list org-held-list" id="followedOrgChips">');
    followed.forEach(function (name) { h.push(orgFavChipHtml(name)); });
    h.push('</div>');
    if (!followed.length) h.push('<div class="held-empty" id="followedOrgEmpty">아직 찜한 기관이 없어요.</div>');
    h.push('</div></div>');
    return h.join('');
  }
  function renderOrgResults() {
    var box = $('orgResults');
    if (!box) return;
    var q = state.orgQuery || '';
    if (!String(q).trim()) { box.hidden = true; box.innerHTML = ''; return; }
    var cat = orgCatalog(LIVE_JOBS, { now: kstNow(), digest: LIVE_PARSED_DIGEST });
    var res = orgSearchCatalog(cat, q, { limit: 30 });
    if (!res.length) {
      box.hidden = false;
      box.innerHTML = '<div class="noresult">활성 공고가 있는 기관 중 검색 결과가 없어요 — 기관명 일부만 입력해 보세요 (예: 도로공사).</div>';
      return;
    }
    box.hidden = false;
    box.innerHTML = res.map(function (o) {
      var on = isOrgFollowed(o.name);
      return '<button type="button" class="org-res' + (on ? ' on' : '') + '" data-action="org-add" data-org="' + esc(o.name) + '"><span class="org-res-n">' + esc(o.name) + '</span><span class="org-res-c">' + (on ? '찜함' : '공고 ' + fmtNum(o.count) + '건') + '</span></button>';
    }).join('');
  }
  function toggleFollowedOrg(org, forceState) {
    // 관심 기관 추가/삭제 — 정규화 이름 기준 중복 방지 · localStorage(njbeta.followed_orgs.v1)에만 저장
    var name = String(org || '').replace(/\s+/g, ' ').trim();
    var n = orgNorm(name);
    if (!n) return null;
    var cur = (state.followedOrgs || []).slice();
    var idx = -1;
    for (var i = 0; i < cur.length; i++) if (orgNorm(cur[i]) === n) { idx = i; break; }
    var add = forceState === true ? true : (forceState === false ? false : idx === -1);
    if (add) { if (idx === -1) cur.push(name); }
    else if (idx !== -1) cur.splice(idx, 1);
    state.followedOrgs = followedOrgSanitize(cur);
    saveFollowedOrgs();
    return add;
  }
  function renderProfile() {
    var el = $('screen-profile');
    var p = state.profile;
    var h = [];
    h.push('<div class="page-head"><h1>내 조건' + tipHtml('cond', '일부만 입력하면 비워 둔 학력·경력·자격증은 \'없음\'으로 계산해요.<br><br>예: 지역만 입력하고 학력을 비워 두면 학력 제한(고졸·학사·석사 이상) 공고는 조건 미달로 빠지고, 학력 무관 공고만 보여요.<br><br>조건을 하나도 입력하지 않으면 전체 공고를 보여줘요. 나이·지역은 비워 두어도 조건 미달로 빠지지 않아요.') + '</h1><p>바꾸면 홈의 공고 판정이 바로 바뀌어요.</p></div>');
    // v8.7.4.13 — '면허직 포함' 토글은 다른 조건 섹션 뒤(내 조건 맨 아래)로 이동 · '예시로 체험' 카드는 제거
    if (!state.profileSet) {
      // v8.7.4 — 빈 상태로 시작: 예시 값 자동 채움 금지(내 정보 오인 방지)
      h.push('<div class="empty-banner" id="condEmptyBanner"><span class="empty-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.2"/><circle cx="8" cy="17" r="2.2"/></svg></span>'
        + '<div><div class="et">아직 내 조건이 비어 있어요</div><div class="es">아래 항목을 직접 입력해 보세요 · 입력한 값만 저장돼요</div></div></div>');
    } else if (isExamplePresetId(p.presetId)) {
      h.push('<div class="ex-banner" id="condExampleBanner">예시 조건 <b>' + esc(p.presetId) + '</b>으로 채워져 있어요 — 내 정보가 아니에요</div>');
    }

    // 기본 — v8.7.4.11: 비워 둘 수 있는 항목은 '선택'으로 통일(필수 ↔ '안 써도 된다' 모순 제거) · 안내 다이어트
    h.push('<div class="sec"><h2>기본</h2><div class="sec-body">');
    h.push('<div class="row2"><div class="field"><div class="flabel"><b>나이 (만)</b>' + rqChip('선택') + '</div>'
      + '<input class="num-input" type="number" inputmode="numeric" min="15" max="80" step="1" data-field="age" placeholder="직접 입력" value="' + esc(p.age == null ? '' : p.age) + '">'
      + '<div class="fhint">비워두면 연령·정년 요건은 확인 필요로 표시</div></div>'
      + '<div class="field"><div class="flabel"><b>경력 (년)</b>' + rqChip('선택') + '</div>'
      + '<input class="num-input" type="number" inputmode="numeric" min="0" max="60" step="1" data-field="experience_years" placeholder="직접 입력" value="' + esc(p.experience_years == null ? '' : p.experience_years) + '">'
      + '<div class="fhint">비워두면 경력 없음으로 계산 — 경력 요구 공고는 조건 미달</div></div></div>');
    h.push('<div class="field"><div class="flabel"><b>성별</b>' + rqChip('선택') + '</div><div class="seg">'
      + ['남성', '여성'].map(function (g) { return '<button type="button" class="' + (p.gender === g ? 'on' : '') + '" data-action="set-gender" data-val="' + g + '">' + g + '</button>'; }).join('')
      + '</div><div class="fhint">비워두면 성별 제한 문구만 확인 필요로 표시</div></div>');
    // v8.7.4.24 — 병역 복무기간: 성별 '남성'일 때만 '성별' 바로 아래 노출(여성·미선택이면 숨김 — 첫 방문 중립 화면 유지)
    if (p.gender === '남성') {
      var msVal = pvMilitaryServiceOf(p);
      h.push('<div class="field" id="militaryField"><div class="flabel"><b>병역 복무기간</b>' + rqChip('선택') + '</div><div class="seg mil-seg" role="group" aria-label="병역 복무기간">'
        + PV_MILITARY_OPTS.map(function (o) { return '<button type="button" class="' + (msVal === o[0] ? 'on' : '') + '" data-action="set-military" data-val="' + o[0] + '" aria-pressed="' + (msVal === o[0]) + '">' + o[1] + '</button>'; }).join('')
        + '</div><div class="fhint">청년(만 34세 이하) 공고는 복무기간만큼 연령 상한이 늘어나요(최대 만 37세) · 미입력이면 확인 필요</div></div>');
    }
    h.push('<div class="field"><div class="flabel"><b>최종 학력</b>' + rqChip('선택') + '</div>'
      + '<select class="sel-input" data-field="education"><option value=""' + (!p.education ? ' selected' : '') + '>학력 선택</option>' + EDUS.map(function (e) { return '<option value="' + e + '"' + (p.education === e ? ' selected' : '') + '>' + e + '</option>'; }).join('') + '</select>'
      + '<div class="fhint">비워두면 학력 없음으로 계산 — 학력 제한 공고는 조건 미달</div></div>');
    h.push('<div class="fhint cond-hint">입력한 값은 바로 저장돼요 · 일부만 입력하면 비워 둔 학력·경력·자격증은 \'없음\'으로 계산해요</div>');
    h.push('</div></div>');

    // 지역 (v8.7.4.11 — 희망지역 복수 선택 칩 · 전남/광주 독립 선택지 17개 시·도)
    var myRegs = profileRegions(p);
    h.push('<div class="sec"><h2>희망 지역 ' + rqChip('선택') + ' <small>복수 선택</small></h2><div class="sec-body">');
    h.push('<div class="emp-chips region-chips" role="group" aria-label="희망 지역">');
    REGION_OPTIONS.forEach(function (r) {
      var on = myRegs.indexOf(r) !== -1;
      h.push('<button type="button" class="chip' + (on ? ' active' : '') + '" data-action="toggle-region" data-val="' + esc(r) + '" aria-pressed="' + on + '">' + esc(r) + '</button>');
    });
    h.push('</div>');
    h.push('<div class="fhint">여러 곳 고를 수 있어요 · 전국 공고는 자동 노출 · 비워두면 근무지 요건은 확인 필요로 표시</div>');
    h.push('<div class="field" style="margin-top:10px"><div class="toggle-row"><div class="t-text"><b>지역 무관 (전국 지원)' + rqChip('선택') + '</b><span>켜면 지역과 관계없이 모든 공고를 판정해요</span></div>'
      + '<button type="button" class="switch' + (p.region_flexible ? ' on' : '') + '" data-action="toggle-region-flex" role="switch" aria-checked="' + (!!p.region_flexible) + '" aria-label="지역 무관"></button></div></div>');
    h.push('</div></div>');

    // v8.7.4.12 — 관심 기관(기관 단위 찜) · 검색해서 추가/삭제
    h.push(renderFollowedOrgSectionHtml());

    // 고용형태
    h.push('<div class="sec" id="empSec"><h2>허용 고용형태 ' + rqChip('필수') + ' <small>복수 선택</small></h2><div class="sec-body"><div class="emp-chips emp-chips-6">');
    EMP_FAMILIES.forEach(function (f) {
      var on = (p.employment_allowed || []).indexOf(f) !== -1;
      h.push('<button type="button" class="chip' + (on ? ' active' : '') + '" data-action="toggle-emp" data-val="' + f + '">' + f + '</button>');
    });
    h.push('</div><div class="fhint">1개 이상 고르세요 · 모두 해제하면 지원 불가로 판정돼요</div></div></div>');

    // 자격증 — v8.7.4.13: 헤더 ? 팝오버 + 검색 입력만(안내문·하단 4줄 문단 제거 · 선택 칩은 유지)
    h.push('<div class="sec"><h2 class="sec-h">자격증 ' + rqChip('선택')
      + tipHtml('cert', '비워 두면 자격증 없음으로 판정해요.<br><br>목록에 없는 자격증은 검색어 그대로 직접 추가할 수 있어요.<br><br>전문면허(의사·약사·간호사 등)는 맨 아래 \'면허직 포함\'에서 따로 봐요.')
      + '</h2><div class="sec-body">');
    h.push('<div class="cert-search-wrap"><input class="text-input" id="certSearch" type="search" autocomplete="off" placeholder="자격증 이름 검색 (예: 컴활, 전산회계)" value="' + esc(state.certQuery) + '" aria-label="자격증 검색"></div>');
    h.push('<div class="cert-results" id="certResults" hidden></div>');
    h.push('<div class="cert-custom" id="certCustom" hidden></div>');
    h.push('<div class="held-list" id="heldList">');
    if ((p.licenses || []).length) {
      p.licenses.forEach(function (name) {
        h.push('<span class="held">' + esc(name) + '<button type="button" data-action="cert-remove" data-name="' + esc(name) + '" aria-label="' + esc(name) + ' 제거">×</button></span>');
      });
    }
    h.push('</div>');
    if (!(p.licenses || []).length) h.push('<div class="held-empty" id="heldEmpty">보유 자격증이 없습니다.</div>');
    h.push('</div></div>');

    // 스펙업 추천 (v7)
    h.push(specupSectionHtml(todayStr()));

    // 기타 자격
    h.push('<div class="sec"><h2>기타 자격·우대</h2><div class="sec-body">');
    h.push('<div class="field"><div class="toggle-row"><div class="t-text"><b>장애인' + rqChip('선택') + '</b><span>비워두면 해당 없음으로 보고, 장애인 제한경쟁 공고는 조건 미달로 판정</span></div>'
      + '<div class="seg" style="width:132px"><button type="button" class="' + (p.disability === '없음' ? 'on' : '') + '" data-action="set-disability" data-val="없음">없음</button><button type="button" class="' + (p.disability === '있음' ? 'on' : '') + '" data-action="set-disability" data-val="있음">있음</button></div></div></div>');
    h.push('<div class="field"><div class="toggle-row"><div class="t-text"><b>보훈 취업지원대상자' + rqChip('선택') + '</b><span>비워두면 아님으로 보고, 보훈 제한경쟁 공고는 조건 미달로 판정</span></div>'
      + '<div class="seg" style="width:132px"><button type="button" class="' + (p.veteran !== '취업지원대상자' ? 'on' : '') + '" data-action="set-veteran" data-val="없음">아님</button><button type="button" class="' + (p.veteran === '취업지원대상자' ? 'on' : '') + '" data-action="set-veteran" data-val="취업지원대상자">대상자</button></div></div></div>');
    h.push('</div></div>');

    // v8.7.4.13 — '면허직 포함' 통합 토글을 다른 조건 섹션 뒤(내 조건 맨 아래)로 이동
    h.push(renderLicenseUnifiedSection());

    // v8.7.4.17 — 글씨 크기 3단계(작게 / 보통 / 크게) · 조건 비우기로 초기화되지 않는다
    h.push(renderFontScaleSection());

    h.push('<div class="profile-foot"><button type="button" class="ghost-btn" data-action="profile-reset">조건 비우기</button><button type="button" class="ghost-btn go" data-action="goto-home">피드 보기 →</button></div>');
    h.push('<div class="foot-note">내 조건은 이 브라우저에만 저장돼요. 서버로 보내지 않아요.</div>');
    el.innerHTML = h.join('');
    renderCertResults();
    renderOrgResults();
  }

  function certCatalogCounts() {
    var c = { qnet: 0, legacy: 0, driver: 0, other: 0, teacher: 0, pro: 0 };
    for (var i = 0; i < CERTS.length; i++) {
      var g = CERTS[i].group || '';
      if (g === '국가기술자격' || g === '국가기술자격(기술사)') c.qnet++;
      else if (g === '국가기술자격(과거·통합)') c.legacy++;
      else if (g === '운전면허') c.driver++;
      else if (g === '기타 자격·면허') c.other++;
      else if (g === '교원자격') c.teacher++;
      else if (g === '전문면허') c.pro++;
    }
    return c;
  }
  function certHeldNormList() {
    var out = [];
    var l = (state.profile && state.profile.licenses) || [];
    for (var i = 0; i < l.length; i++) out.push(licNorm(l[i]));
    return out;
  }
  function searchCerts(q) {
    // v8.2 — 일반 자격증 목록(GENERAL_CERTS)만 검색한다. 전문면허 그룹(의사·약사·간호사 등)은 절대 섞지 않는다.
    // v8.6.1 — 공백 무시·한글 초성(ㅅㅁㅂㅎ → 식물보호) 검색은 certSearchList 공용 헬퍼가 처리한다.
    var pool = [];
    for (var i = 0; i < GENERAL_CERTS.length; i++) pool.push(GENERAL_CERTS[i]);
    return certSearchList(pool, q, { limit: 40 });
  }
  function renderCertResults() {
    var box = $('certResults');
    var cbox = $('certCustom');
    if (!box) return;
    var q = state.certQuery || '';
    var qt = cleanCustomCertName(q);
    if (!qt) {
      box.hidden = true; box.innerHTML = '';
      if (cbox) { cbox.hidden = true; cbox.innerHTML = ''; }
      return;
    }
    var res = searchCerts(q);
    var proLike = certIsProLike(qt, CERTS);
    if (!res.length) {
      box.hidden = false;
      box.innerHTML = '<div class="noresult">' + (proLike
        ? '전문면허 자격은 일반 자격증 목록에서 고를 수 없어요 — 의사·약사·간호사·변호사 등 전문면허직은 별도로 보여요.'
        : '목록에 없는 자격이에요 — 검색어 그대로 아래 ‘직접 추가’로 내 자격증에 담을 수 있어요.') + '</div>';
    } else {
      box.hidden = false;
      box.innerHTML = res.map(function (c) {
        return '<button type="button" data-action="cert-add" data-name="' + esc(c.name) + '">' + esc(c.name) + '<span>' + esc(c.group) + '</span></button>';
      }).join('');
    }
    // v8.6.1 — 목록 외 직접 추가: 검색어가 사전의 정확한 명칭이 아니고, 전문면허·이미 보유한 자격과 겹치지 않을 때만
    if (cbox) {
      var nq = licNorm(qt);
      var exact = false;
      for (var ci = 0; ci < CERTS.length; ci++) if (licNorm(CERTS[ci].name) === nq) { exact = true; break; }
      var heldDup = certHeldNormList().indexOf(nq) !== -1;
      if (!exact && !heldDup && !proLike && qt.length <= 40) {
        cbox.hidden = false;
        cbox.innerHTML = '<button type="button" class="cert-custom-add" data-action="cert-add-custom" data-name="' + esc(qt) + '">‘' + esc(qt) + '’ 직접 추가<span>목록 외 자격증</span></button>'
          + '<div class="cert-custom-hint">목록에 없는 자격증이면 검색어 그대로 내 자격증에 추가돼요. 원문 공고의 자격 명칭과 같은지 확인해 주세요.</div>';
      } else if (heldDup && !exact) {
        cbox.hidden = false;
        cbox.innerHTML = '<div class="cert-custom-hint">이미 내 자격증에 있어요: ' + esc(qt) + '</div>';
      } else {
        cbox.hidden = true; cbox.innerHTML = '';
      }
    }
  }

  // ---------- 교육청·학교 공고 (나라일터 실측 50건 · 내 조건 자격증 → 홈 통합 매칭) ----------
  var NARA_LEVELS = ['유치원', '초등학교', '중학교', '고등학교', '특수학교', '교육지원청', '교육청'];
  var NARA_JOBS = ['특수교사', '특수교육강사', '기간제교원', '시간강사', '교육청 공무원'];

  function naraIsMatch(p) { return naraMatchTerms(p).length > 0; }

  function naraOption(label, val, n, cur) {
    return '<option value="' + esc(val) + '"' + (cur === val ? ' selected' : '') + '>' + esc(label) + (n == null ? '' : ' (' + n + ')') + '</option>';
  }

  // v8.5.2 — 나라일터 카드 3초 스캔 슬림화: ① 기관명 + 마감 D-day(사실 배지 '목록 매칭')
  //          ② 공고 제목(최대 2줄) ③ 핵심 메타 1줄(학교급 · 직무 · 지역) ④ 우측 '지원하기 ↗'(원문 공고·접수처로 이동)
  // 첨부 원문을 판독하지 않으므로 지원 가능/불가 판정 배지는 절대 붙이지 않는다.
  function renderNaraCard(p, today) {
    var terms = naraMatchTerms(p);
    var matched = terms.length > 0;
    var h = [];
    h.push('<article class="ncard' + (matched ? ' is-match' : '') + '" data-nid="' + esc(p.id) + '">');
    h.push('<div class="ncard-top"><span class="norg">' + esc(p.org) + '</span>'
      + '<span class="nara-flags">' + (matched ? '<span class="nbadge-match">목록 매칭</span>' : '') + ddayHtml(p.deadline, today) + '</span></div>');
    h.push('<div class="ntitle">' + esc(p.title) + '</div>');
    h.push('<div class="ncard-bot"><span class="nmeta1">' + esc(p.level) + ' · ' + esc(p.job) + ' · ' + esc(p.region) + '</span>'
      + '<a class="nlink" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" title="원문 공고·접수처로 이동" aria-label="지원하기 — 원문 공고·접수처로 이동">지원하기 <span aria-hidden="true">↗</span></a></div>');
    h.push('</article>');
    return h.join('');
  }

  // v8.5.2 — 내 조건 지역 자동 연동: 조건 설정 + '지역 무관' 아님 → 나라일터 공고도 내 지역만 기본 표시
  //          ('다른 지역도 보기' 1탭 토글 · 0건이면 '선택 지역(○) 매칭 공고가 없어요' + '전체 지역 보기').
  function naraEffectiveRegion() {
    // v8.7.4.11 — 희망지역이 여러 곳이면 한 곳으로 잠그지 않고 전체 지역으로 보여준다(1곳일 때만 기존처럼 잠금).
    if (state.naraRegionAuto && state.profileSet && !state.profile.region_flexible) {
      var nrs = profileRegions(state.profile);
      if (nrs.length === 1) return nrs[0];
      return 'all';
    }
    return state.naraRegion;
  }

  function renderNaraBlock(today, spCerts) {
    var total = SP_POSTINGS.length;
    var matchN = SP_POSTINGS.filter(naraIsMatch).length;
    var regionLocked = !!(state.profileSet && !state.profile.region_flexible && profileRegions(state.profile).length === 1);
    var effRegion = naraEffectiveRegion();
    var f = { level: state.naraLevel, job: state.naraJob, region: effRegion };
    var list = SP_POSTINGS.filter(function (p) {
      if (state.naraView === 'match' && !naraIsMatch(p)) return false;
      if (f.level !== 'all' && p.level !== f.level) return false;
      if (f.job !== 'all' && p.job !== f.job) return false;
      if (f.region !== 'all' && p.region !== f.region) return false;
      return true;
    });
    list = list.slice().sort(function (a, b) {
      if (a.deadline !== b.deadline) return a.deadline < b.deadline ? -1 : 1;
      return a.nara_id < b.nara_id ? -1 : 1;
    });

    var cLevel = {}, cJob = {}, cRegion = {};
    SP_POSTINGS.forEach(function (p) {
      cLevel[p.level] = (cLevel[p.level] || 0) + 1;
      cJob[p.job] = (cJob[p.job] || 0) + 1;
      cRegion[p.region] = (cRegion[p.region] || 0) + 1;
    });
    var regOpts = Object.keys(cRegion).sort(function (a, b) { return cRegion[b] - cRegion[a]; });
    if (effRegion !== 'all' && regOpts.indexOf(effRegion) === -1) regOpts.push(effRegion);

    var h = [];
    h.push('<section class="nara" aria-label="교육청·학교 공고">');
    h.push('<div class="nara-head">'
      + '<div class="nara-hrow"><h2 class="nara-h">교육청·학교 공고</h2>'
      + '<span class="nara-chip-match">목록 매칭 <b>' + matchN + '</b></span></div>'
      + '<div class="nara-sub">내 자격증 <b>' + esc(spCerts.join(', ')) + '</b> · 나라일터 실측 <b>' + total + '건</b> · 2026-12-25 수집 스냅샷</div>'
      + '</div>');
    h.push('<div class="nara-note">이 공고들은 <b>목록 매칭</b>입니다 — 자격증 이름과 공고 직무·교과 키워드가 일치하는 공고를 찾아준 것(자격 키워드 일치 · 원문 확인)이며, 첨부 원문은 판독하지 않아 <b>지원 가능 여부 판정이 아닙니다</b>. 위 요약 숫자(지원 가능 등)에는 포함되지 않습니다.</div>');
    h.push('<div class="nara-chips" role="group" aria-label="교육청·학교 공고 보기">'
      + '<button type="button" class="chip' + (state.naraView === 'match' ? ' active' : '') + '" data-action="nara-view" data-val="match">자격 키워드 일치 <span class="cnt">' + matchN + '</span></button>'
      + '<button type="button" class="chip' + (state.naraView === 'all' ? ' active' : '') + '" data-action="nara-view" data-val="all">전체 ' + total + '</button>'
      + '</div>');
    h.push('<div class="nara-selects">'
      + '<label class="nsel"><span>학교급</span><select data-nara="level" aria-label="학교급 필터">' + naraOption('전체', 'all', null, f.level)
      + NARA_LEVELS.map(function (lv) { return naraOption(lv, lv, cLevel[lv] || 0, f.level); }).join('') + '</select></label>'
      + '<label class="nsel"><span>직무</span><select data-nara="job" aria-label="직무 필터">' + naraOption('전체', 'all', null, f.job)
      + NARA_JOBS.map(function (jb) { return naraOption(jb, jb, cJob[jb] || 0, f.job); }).join('') + '</select></label>'
      + '<label class="nsel"><span>지역</span><select data-nara="region" aria-label="지역 필터">' + naraOption('전체', 'all', null, f.region)
      + regOpts.map(function (r) { return naraOption(r, r, cRegion[r] || 0, f.region); }).join('') + '</select></label>'
      + '</div>');
    if (regionLocked) {
      if (effRegion === 'all') {
        h.push('<div class="nara-regionbar"><span>전체 지역 공고를 보고 있어요</span>'
          + '<button type="button" class="link-btn" data-action="nara-region-toggle">내 지역(' + esc(state.profile.region) + ')만 보기</button></div>');
      } else {
        h.push('<div class="nara-regionbar"><span>' + (state.naraRegionAuto ? '내 조건 지역 ' : '선택한 지역 ') + '<b>' + esc(effRegion) + '</b> 공고만 보고 있어요</span>'
          + '<button type="button" class="link-btn" data-action="nara-region-toggle">' + (state.naraRegionAuto ? '다른 지역도 보기' : '내 지역(' + esc(state.profile.region) + ')만 보기') + '</button></div>');
      }
    }
    h.push('<div class="list-meta nara-meta"><span><b>' + list.length + '</b>건 · 마감 임박순</span>'
      + '<button type="button" class="link-btn" data-action="nara-reset">필터 초기화</button></div>');

    if (!list.length) {
      if (regionLocked && effRegion !== 'all' && state.naraRegionAuto) {
        h.push('<div class="empty nara-empty"><b>선택 지역(' + esc(effRegion) + ') 매칭 공고가 없어요</b>'
          + '내 조건 지역을 바꾸거나 전체 지역 공고를 확인해 보세요. '
          + '<button type="button" class="link-btn" data-action="nara-region-toggle">전체 지역 보기</button></div>');
      } else {
        h.push('<div class="empty nara-empty"><b>조건에 맞는 교육청·학교 공고가 없습니다</b>'
          + (state.naraView === 'match'
            ? '학교급·직무·지역 필터를 풀거나 전체 ' + total + '건에서 확인하세요. '
            : '필터를 바꿔 다시 보세요. ')
          + '<button type="button" class="link-btn" data-action="nara-reset">필터 초기화</button></div>');
      }
    } else {
      h.push('<div class="ncards">');
      list.forEach(function (p) { h.push(renderNaraCard(p, today)); });
      h.push('</div>');
    }
    h.push('<div class="nara-foot">교육청·학교 공고 ' + total + '건 — 나라일터(gojobs.go.kr) 2026-12-25 수집 스냅샷 · 판정 없음(목록 매칭만) · 외부 요청 없음</div>');
    h.push('</section>');
    return h.join('');
  }

  // ---------- 초간단 1장 온보딩 (v8.1) ----------
  // 첫 방문(저장된 프로필 없음 · onboardingDone=false)에 스플래시가 끝난 직후 1회만 띄운다.
  // 고른 값은 내 조건 탭과 같은 profile 필드로 저장되고, goTab('home') → render() → recomputeVerdicts()로
  // 홈의 지원 가능/불가 배지와 specupResult() 스펙업 +N곳이 첫 화면에 바로 반영된다.
  var obSel = { regions: [], all: false, education: '', certs: [], none: false };

  function onboardingEligible() {
    return !state.profileSet && !state.onboardingDone;
  }
  function onboardingCertOptions() {
    // CERTS(certificates)에 실제로 있는 표준 명칭만 남긴다(없는 이름은 칩을 만들지 않는다).
    var names = [];
    for (var i = 0; i < ONBOARDING_CERT_CHIPS.length; i++) {
      var nm = ONBOARDING_CERT_CHIPS[i];
      for (var j = 0; j < CERTS.length; j++) if (CERTS[j].name === nm) { names.push(nm); break; }
    }
    return names;
  }
  function renderOnboarding() {
    var rBox = $('obRegionChips'), eBox = $('obEduChips'), cBox = $('obCertChips');
    if (!rBox || !eBox || !cBox) return;
    var h = [];
    REGION_OPTIONS.forEach(function (r) {
      var on = !obSel.all && (obSel.regions || []).indexOf(r) !== -1;
      h.push('<button type="button" class="ob-chip' + (on ? ' on' : '') + '" data-action="ob-region" data-val="' + esc(r) + '" aria-pressed="' + on + '">' + esc(r) + '</button>');
    });
    var allOn = !!obSel.all;
    h.push('<button type="button" class="ob-chip all' + (allOn ? ' on' : '') + '" data-action="ob-region" data-val="' + ONBOARDING_REGION_ALL + '" aria-pressed="' + allOn + '">상관없음 · 전국</button>');
    rBox.innerHTML = h.join('');

    eBox.innerHTML = EDUS.map(function (e) {
      var on = obSel.education === e;
      return '<button type="button" class="ob-chip' + (on ? ' on' : '') + '" data-action="ob-edu" data-val="' + esc(e) + '" aria-pressed="' + on + '">' + esc(e) + '</button>';
    }).join('');

    var ch = [];
    ch.push('<button type="button" class="ob-chip' + (obSel.none ? ' on' : '') + '" data-action="ob-cert-none" aria-pressed="' + (!!obSel.none) + '">없음</button>');
    onboardingCertOptions().forEach(function (nm) {
      var on = obSel.certs.indexOf(nm) !== -1;
      ch.push('<button type="button" class="ob-chip' + (on ? ' on' : '') + '" data-action="ob-cert" data-val="' + esc(nm) + '" aria-pressed="' + on + '">' + esc(nm) + '</button>');
    });
    cBox.innerHTML = ch.join('');

    var ready = onboardingReady(obSel);
    var btn = $('obSubmit');
    if (btn) { btn.classList.toggle('ready', ready); btn.setAttribute('data-ready', ready ? '1' : '0'); }
    var v = $('onboardingView');
    if (v) {
      ['region', 'education', 'certs'].forEach(function (g) {
        var f = v.querySelector('.ob-field[data-ob-group="' + g + '"]');
        if (!f) return;
        var done = g === 'region' ? (obSel.all || (obSel.regions || []).length > 0) : g === 'education' ? !!obSel.education : (obSel.none || obSel.certs.length > 0);
        f.classList.toggle('done', done);
      });
    }
  }
  function showOnboardingIfNeeded() {
    if (!onboardingEligible()) return false;
    obSel = { regions: [], all: false, education: '', certs: [], none: false };
    renderOnboarding();
    var v = $('onboardingView');
    if (!v) return false;
    v.hidden = false;
    return true;
  }
  function hideOnboarding() {
    var v = $('onboardingView');
    if (v) v.hidden = true;
  }
  function skipOnboarding() {
    markOnboardingDone();          // '먼저 둘러보기' → 다시 띄우지 않는다(프로필은 저장하지 않음 = 조건 미설정 홈)
    hideOnboarding();
    goTab('home');
  }
  function submitOnboarding() {
    if (!onboardingReady(obSel)) { showToast('희망 지역 · 학력 · 보유 자격증을 모두 골라 주세요'); return; }
    var base = state.profile || profileFromPreset(presetById('P4'));
    state.profile = sanitizeProfile(onboardingProfile(obSel, base));
    state.filter = 'avail';   // v8.5.2 — 온보딩 저장 직후 홈은 '지원 가능' 공고만
    state.sortMode = null;
    state.calSelected = null;
    state.detailKey = null;
    state.plannerTab = 'mine';
    state.naraView = 'match'; state.naraLevel = 'all'; state.naraJob = 'all'; state.naraRegion = 'all'; state.naraRegionAuto = true;
    saveProfile();                 // 실제 profile 저장 + onboardingDone = true
    hideOnboarding();
    goTab('home');                 // render() → recomputeVerdicts() → 홈 배지·스펙업 +N곳 즉시 재계산
  }

  // ---------- 탭/상세 전환 ----------
  var TAB_SCREENS = { home: 'screen-home', calendar: 'screen-calendar', status: 'screen-status', profile: 'screen-profile' };

  function render() {
    recomputeVerdicts();
    var activeScreen = state.detailKey ? 'screen-detail' : TAB_SCREENS[state.tab];
    Object.keys(TAB_SCREENS).forEach(function (k) {
      var el = $(TAB_SCREENS[k]);
      if (el) el.classList.toggle('active', TAB_SCREENS[k] === activeScreen);
    });
    $('screen-detail').classList.toggle('active', activeScreen === 'screen-detail');
    if (activeScreen === 'screen-home') renderHome();
    else if (activeScreen === 'screen-calendar') renderCalendar();
    else if (activeScreen === 'screen-status') renderStatus();
    else if (activeScreen === 'screen-profile') renderProfile();
    else if (activeScreen === 'screen-detail') renderDetail();

    var activeIdx = -1;
    document.querySelectorAll('.tab').forEach(function (b, i) {
      var on = !state.detailKey && b.dataset.tab === state.tab;
      b.classList.toggle('active', on);
      if (on) activeIdx = i;
    });
    var pill = $('tabPill');
    if (pill) {
      pill.style.opacity = activeIdx >= 0 ? '1' : '0';
      pill.style.transform = 'translateX(' + (Math.max(0, activeIdx) * 100) + '%)';
    }
    var nStatus = Object.keys(state.statuses).length + liveMarkedCount();
    var bd = $('statusBadge');
    if (bd) { bd.hidden = !nStatus; bd.textContent = String(nStatus); }
  }
  function updateStatusBadge() {
    var n = Object.keys(state.statuses).length + liveMarkedCount();
    var bd = $('statusBadge');
    if (bd) { bd.hidden = !n; bd.textContent = String(n); }
  }

  function goTab(tab) {
    state.detailKey = null;
    state.tab = tab;
    render();
    var m = $('main'); if (m) m.scrollTop = 0;
  }
  function openUnit(key) {
    state.detailKey = key;
    render();
    var m = $('main'); if (m) m.scrollTop = 0;
  }
  function backToList() {
    state.detailKey = null;
    render();
    var m = $('main'); if (m) m.scrollTop = 0;
  }

  // ---------- 토스트 ----------
  var toastTimer = null;
  function showToast(msg) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2300);
  }

  // ---------- v8.7.4.14 판정 배지 첫 탭 1줄 툴팁 ----------
  // 배지 종류(지원 가능 · 확인 필요 · 조건 미달)마다 딱 1번만 — 배지 바로 위에 띄우고 탭/3.2초 뒤 사라짐(카드 열기 방해 0 · pointer-events:none)
  var badgeTipTimer = null;
  function hideBadgeTipHint() {
    var el = document.getElementById('badgeTipHint');
    if (el && el.parentNode) el.parentNode.removeChild(el);
    state.badgeTipHint = null;
    if (badgeTipTimer) { clearTimeout(badgeTipTimer); badgeTipTimer = null; }
  }
  function showBadgeTipHint(kind, anchorEl) {
    var txt = badgeTipText(kind);
    if (!txt) return false;
    hideBadgeTipHint();
    var el = document.createElement('div');
    el.id = 'badgeTipHint';
    el.className = 'badge-tip-hint';
    el.setAttribute('role', 'status');
    el.textContent = txt;
    document.body.appendChild(el);
    var r = (anchorEl && anchorEl.getBoundingClientRect) ? anchorEl.getBoundingClientRect() : null;
    var vw = window.innerWidth || 390, vh = window.innerHeight || 844;
    var w = el.offsetWidth || 260, hh = el.offsetHeight || 34;
    var left = r ? (r.left + r.width / 2 - w / 2) : (vw - w) / 2;
    if (left < 8) left = 8;
    if (left + w > vw - 8) left = vw - 8 - w;
    var top = r ? (r.top - hh - 8) : 60;
    if (top < 8) top = r ? (r.bottom + 8) : 60;
    if (top + hh > vh - 8) top = Math.max(8, vh - hh - 8);
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
    state.badgeTipHint = { kind: kind, text: txt };
    badgeTipTimer = setTimeout(function () { hideBadgeTipHint(); }, 3200);
    return true;
  }
  function maybeShowBadgeTip(kind, anchorEl) {
    if (!kind || !badgeTipText(kind)) return false;
    var seen = state.badgeTips || (state.badgeTips = {});
    if (seen[kind]) return false;   // 이미 본 배지 종류는 다시 안 띄운다
    seen[kind] = 1;
    saveBadgeTips();
    return showBadgeTipHint(kind, anchorEl);
  }

  // ---------- 시트 (기준 보기 / 피드백) ----------
  function openSheet(html) {
    var bd = $('sheetBackdrop');
    $('sheetContent').innerHTML = html;
    bd.hidden = false;
  }
  function closeSheet() {
    $('sheetBackdrop').hidden = true;
    state.feedback = null;
    state.infoOpen = false;
  }

  // ---------- v8.7.3 공고 상세 시트(핵심 1줄 + 2열 요약표 9행 + 접힌 아코디언 3개 + 하단 고정 CTA) ----------
  function pfItem(f) { return (f && f.items && f.items.length) ? f.items[0] : null; }
  function pfVal(f) { var it = pfItem(f); return it ? String(it.value) : ''; }
  function pfShort(f, n) {
    var v = String(pfVal(f) || '').replace(/\s+/g, ' ').trim();
    return v.length > n ? v.slice(0, n - 1).trim() + '…' : v;
  }
  function parsedEduShort(f) {
    if (!f || f.status !== PARSED_STATUS.OK) return '학력 원문 확인';
    var v = pfVal(f);
    if (/학력\s*무관|제한\s*없음/.test(v)) return '학력무관';
    return pfShort(f, 14) || '학력 원문 확인';
  }
  function parsedExpShort(f) {
    if (!f || f.status !== PARSED_STATUS.OK) return '경력 원문 확인';
    var all = f.items.map(function (x) { return String(x.value || ''); }).join(' ');
    if (/경력\s*무관|신입|제한\s*없음/.test(all)) return '경력무관';
    var m = all.match(/만\s*(\d+)\s*년\s*이상/);
    if (m) return '경력 만 ' + m[1] + '년 이상';
    m = all.match(/(\d+)\s*년\s*이상/);
    if (m) return '경력 ' + m[1] + '년 이상';
    return pfShort(f, 20) || '경력 원문 확인';
  }
  function parsedLicShort(f) {
    if (!f || f.status !== PARSED_STATUS.OK) return '자격 요건 원문 확인';
    var all = f.items.map(function (x) { return String(x.value || ''); }).join(' ');
    var lv = all.match(/(기술사|기능장|기사|산업기사|기능사)\s*이상/);
    if (lv) return lv[1] + ' 이상 자격 ' + f.items.length + '개';
    if (f.items.length > 1) return '자격 요건 ' + f.items.length + '개';
    return pfShort(f, 22) || '자격 요건 원문 확인';
  }
  function parsedSummaryValue(f, name) {
    var need = f.status !== PARSED_STATUS.OK;
    if (need) {
      var fb = f.apiMetaFallback ? ' <span class="apifb">(' + esc(f.apiMetaFallback) + ')</span>' : '';
      return '<span class="needv">원문 확인 필요</span>' + fb;
    }
    var more = f.items.length > 1 ? ' <span class="more">요건 ' + f.items.length + '개</span>' : '';
    if (name === '경력') return esc(parsedExpShort(f)) + more;
    if (name === '필수 자격증' && f.items.length > 1) {
      var all = f.items.map(function (x) { return String(x.value || ''); }).join(' ');
      var lv = all.match(/(기술사|기능장|기사|산업기사|기능사)\s*이상/);
      return esc(lv ? lv[1] + ' 이상 자격' : pfShort(f, 30)) + more;
    }
    return esc(pfShort(f, 46)) + more;
  }
  function parsedHostOf(url) {
    try { return String(url || '').split('/')[2] || '원문'; } catch (e) { return '원문'; }
  }
  function homeVdBadgeHtml(v, plainLabel) {
    if (!v) return '<span class="vd plain">' + esc(plainLabel || '원문 판독') + '</span>';
    if (v.status === PV_AVAIL) return '<span class="vd ok">✓ 지원 가능</span>';
    if (v.status === PV_CHECK) return '<span class="vd chk">? 확인 필요</span>';
    return '<span class="vd no">✗ 조건 미달</span>';
  }
  function parsedFieldLabel(fn) {
    return fn === '급여/보수' ? '급여' : (fn === '접수마감' ? '마감 시각' : fn);
  }
  function parsedSheetHtml(id) {
    var j = LIVE_BY_ID[id], p = LIVE_PARSED[id];
    if (!j || !p) return '';
    var today = todayStr();
    var fields = parsedFields(p);
    var byName = {};
    for (var i = 0; i < fields.length; i++) byName[fields[i].name] = fields[i];
    var sum = parsedSummary(p);
    var req = pvRecordReq(p, j);
    var dg = LIVE_PARSED_DIGEST[id] || [];
    var v = state.profileSet ? pvVerdict(req, state.profile) : null;
    var dd = liveDday(j, today);
    var srcName = LIVE_SOURCES[j.src] || j.src;
    var lmark = liveMarkOf(id);
    var liked = lmark === 'saved';
    var lapplied = lmark === 'applied';
    var isEx = state.profileSet && isExamplePresetId(state.profile.presetId);
    var host = parsedHostOf(j.url);
    var chkByKey = {};
    if (v) for (i = 0; i < v.checks.length; i++) chkByKey[v.checks[i].key] = v.checks[i];
    var h = [];
    h.push('<div class="psheet v874" data-lid="' + esc(id) + '">');
    h.push('<div class="ps-topbar"><h2 id="sheetTitle">공고 상세</h2><button type="button" class="sheet-x" data-action="sheet-close" aria-label="닫기">✕</button></div>');
    h.push('<div class="d-head-row"><div class="d-orgwrap"><div class="d-org">' + esc(j.org || '기관 미상') + '</div>' + orgFavBtnHtml(j.org) + '</div><div class="d-badges">' + homeVdBadgeHtml(v) + (dd.rolling ? '<span class="vd dday' + (dd.tone === 'soon' ? ' soon' : dd.tone === 'today' ? ' today' : '') + '">상시 모집</span>' : '<span class="vd dday' + (dd.tone === 'soon' ? ' soon' : dd.tone === 'today' ? ' today' : '') + '">' + esc(dd.label) + ' · ' + esc(shortDateKo(j.deadline)) + (dg[PV_DI.TIME] ? ' ' + esc(dg[PV_DI.TIME]) : '') + '</span>') + '</div></div>');
    h.push('<div class="d-title">' + esc(j.title || '') + '</div>');
    var empP = liveEmpOf(j);
    h.push('<div class="d-src">' + esc(srcName) + ' · ' + esc(liveRegOf(j)) + (empP.text ? ' · ' + esc(empP.text) + (empP.inferred ? ' <span class="emp-src">(' + esc(EMP_INFER_BASIS) + ')</span>' : '') : '') + (j.posted ? ' · 등록 ' + esc(j.posted) : '')
      + (state.profileSet ? ' · <span class="excond' + (isEx ? ' ex' : '') + '">' + esc(homeCondLabel()) + '</span>' : '') + '</div>');
    // ① 판정 배지 + 사유 요약
    if (v) {
      var vcls = v.status === PV_AVAIL ? 'ok' : v.status === PV_CHECK ? 'chk' : 'no';
      var vminis = (v.minis || []).map(function (m) { return '<span class="mini ' + m.cls + '">' + esc(m.text) + '</span>'; }).join('');
      h.push('<div class="vbanner ' + vcls + '" data-vstatus="' + v.status + '"><div class="v1">' + homeVdBadgeHtml(v).replace(/<[^>]+>/g, '') + '</div>'
        + '<div class="v2">' + esc(v.core) + '</div>'
        + '<div class="v3">' + (v.failN ? '미달 ' + v.failN + '개' : '') + (v.failN && v.okN ? ' · ' : '') + (v.okN ? '충족 ' + v.okN + '개' : '') + (v.okN || v.failN ? '' : '원문에서 확인된 요건으로 대조했어요')
        + (vminis ? ' <span class="vminis">' + vminis + '</span>' : '') + '</div></div>');
    } else {
      h.push('<div class="vbanner none"><div class="v1">내 조건 입력 전</div><div class="v2">내 조건을 입력하면 이 공고 요건과 1:1 대조해 드려요</div><div class="v3">지금은 공고문에서 확인된 요건만 보여 드려요</div></div>');
    }
    // ② 내 조건 ↔ 공고 요건 1:1 대조 (명시된 요건만)
    var CMP_KEYS = ['학력', '경력', '필수 자격증', '지역'];
    var cmpRows = [];
    function ageCmpRowHtml(ac, set, prof) {
      // v8.7.4.19 P1-6 — 연령·특별전형(고령친화·청년·만 N세) 대조 줄
      if (!ac) return '';
      var cls = ac.r === 'ok' ? 'ok' : ac.r === 'fail' ? 'no' : 'chk';
      var ico = ac.r === 'ok' ? '✓' : ac.r === 'fail' ? '✗' : '?';
      var rtx = ac.r === 'ok' ? '✓ 충족' : ac.r === 'fail' ? '✗ 미달' : '? 확인 필요';
      var reqTxt = ac.label || ac.why || ac.text || '';
      return '<div class="cmp-row" data-field="연령" data-res="' + esc(ac.r) + '">'
        + '<div class="cmp-top"><span class="cmp-name"><span class="ico ' + cls + '">' + ico + '</span>연령</span><span class="cmp-res ' + cls + '">' + rtx + '</span></div>'
        + '<div class="cmp-lines">' + (set ? '<span class="cmp-k">내 조건</span><span class="cmp-v mine">' + esc(pvMineText('연령', prof)) + '</span>' : '')
        + '<span class="cmp-k">공고 요건</span><span class="cmp-v">' + esc(reqTxt) + '</span></div></div>';
    }
    for (i = 0; i < CMP_KEYS.length; i++) {
      var fn = CMP_KEYS[i], f = byName[fn];
      if (!f || f.status !== PARSED_STATUS.OK) continue;
      var ck = chkByKey[fn];
      var rcls = ck ? (ck.r === 'ok' ? 'ok' : ck.r === 'fail' ? 'no' : 'chk') : 'na';
      var rtx = ck ? (ck.r === 'ok' ? '✓ 충족' : ck.r === 'fail' ? '✗ 미달' : '? 확인 필요') : (state.profileSet ? '' : '대조 전');
      var ico = ck ? (ck.r === 'ok' ? '✓' : ck.r === 'fail' ? '✗' : '?') : '·';
      var reqTxt = f.items.map(function (x) { return String(x.value || ''); }).join(' · ');
      cmpRows.push('<div class="cmp-row" data-field="' + esc(fn) + '" data-res="' + esc(ck ? ck.r : '') + '">'
        + '<div class="cmp-top"><span class="cmp-name"><span class="ico ' + rcls + '">' + ico + '</span>' + esc(fn) + '</span><span class="cmp-res ' + rcls + '">' + esc(rtx) + '</span></div>'
        + '<div class="cmp-lines">' + (state.profileSet ? '<span class="cmp-k">내 조건</span><span class="cmp-v mine">' + esc(pvMineText(fn, state.profile)) + '</span>' : '')
        + '<span class="cmp-k">공고 요건</span><span class="cmp-v">' + esc(reqTxt.length > 150 ? reqTxt.slice(0, 149) + '…' : reqTxt) + (f.items.length > 1 ? ' <span class="more">요건 ' + f.items.length + '개</span>' : '') + '</span></div></div>');
    }
    h.push('<div class="sect-h"><span class="h">내 조건 ↔ 공고 요건 1:1 대조</span><span class="s">명시된 요건만</span></div>');
    h.push('<div class="cmp">' + (cmpRows.length || (chkByKey['연령'] ? 1 : 0) ? cmpRows.join('') + ageCmpRowHtml(chkByKey['연령'], state.profileSet, state.profile) : '<div class="cmp-empty">원문에서 확인된 요건이 없어요</div>') + '</div>');
    // ③ 미기재·미추출 압축 박스 (3단계 상태: 서류 내 제한문구 없음[회색] / 원문 직접 확인[주황])
    var needRows = [];
    for (i = 0; i < fields.length; i++) {
      var ff = fields[i];
      if (ff.status === PARSED_STATUS.OK) continue;
      var tier = parsedFieldTier(p, ff.name);
      var tag;
      if (tier === TIER_NORESTRICT) tag = '<span class="tag2 gray">서류 내 제한문구 없음</span>';
      else {
        var note = parsedFieldNote(p, ff.name);
        if (ff.apiMetaFallback) note = (note ? note + ' · ' : '') + ff.apiMetaFallback;
        tag = '<span class="tag2 orange">원문 직접 확인</span>' + (note ? '<span class="note">' + esc(note) + '</span>' : '');
      }
      needRows.push('<div class="needrow" data-field="' + esc(ff.name) + '" data-tier="' + tier + '"><span class="nk">' + esc(parsedFieldLabel(ff.name)) + '</span>' + tag + '</div>');
    }
    if (needRows.length) {
      h.push('<div class="needbox" id="parsedNeedBox">');
      h.push('<div class="nh"><span>미기재·미추출 ' + needRows.length + '건</span><span class="cnt">원문 링크에서 확인</span></div>');
      h.push(needRows.join(''));
      h.push('<div class="needlink"><span>원문 공고문에서 직접 확인</span><a href="' + esc(j.url) + '" target="_blank" rel="noopener noreferrer">' + esc(host) + ' ↗</a></div>');
      h.push('</div>');
    }
    // ④ 공고 요약 4칸
    h.push('<div class="sect-h"><span class="h">공고 요약</span><span class="s">확인 항목 ' + req.ok + '개</span></div>');
    h.push('<div class="dsum">'
      + '<div class="cell"><span class="fk">채용</span><span class="fv">' + esc(dg[PV_DI.COUNT] || '—') + '</span></div>'
      + '<div class="cell"><span class="fk">급여</span><span class="fv">' + esc(dg[PV_DI.PAYCARD] || '—') + '</span></div>'
      + '<div class="cell"><span class="fk">근무지</span><span class="fv">' + esc(dg[PV_DI.REG_SHORT] || liveRegOf(j)) + '</span></div>'
      + '<div class="cell"><span class="fk">마감</span><span class="fv">' + (dd.rolling ? '상시 모집' : esc(shortDateKo(j.deadline) + (dg[PV_DI.TIME] ? ' ' + dg[PV_DI.TIME] : ''))) + '</span></div>'
      + '</div>');
    // ⑤ 접힌 아코디언 3개: 원문 근거 · 판정 이유 & 체크리스트 · API 원본
    h.push('<div class="accs" id="parsedAccs">');
    h.push('<details class="acc ev-acc" data-acc="ev"><summary class="acc-h"><svg class="tri" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>원문 근거 문장 ' + sum.items + '개 보기<span class="sub">공고문 원문 ›</span></summary><div class="acc-b">');
    var evAny = false;
    for (i = 0; i < fields.length; i++) {
      var fe = fields[i];
      if (fe.status !== PARSED_STATUS.OK || !fe.items.length) continue;
      evAny = true;
      h.push('<div class="ev" data-field="' + esc(fe.name) + '"><div class="fn">' + esc(fe.name) + '</div>');
      for (var ii = 0; ii < fe.items.length; ii++) {
        var it = fe.items[ii];
        h.push('<div class="vv">' + esc(it.value) + '</div>' + (it.quote ? '<div class="qq">' + esc(it.quote) + '</div>' : ''));
      }
      h.push('</div>');
    }
    if (!evAny) h.push('<p class="acc-note">공고문에서 확인된 근거 문장이 없어요.</p>');
    h.push('</div></details>');
    h.push('<details class="acc" data-acc="check"><summary class="acc-h"><svg class="tri" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>판정 이유 &amp; 체크리스트<span class="sub">요건 ' + fields.length + '개 · 확인됨 ' + sum.ok + '</span></summary><div class="acc-b">');
    h.push('<p class="acc-note">첨부 공고문에서 확인된 요건을 공고 요건 그대로 정리했어요. 명시되지 않은 제한은 <b>서류 내 제한문구 없음</b>(회색), 원문에서 직접 확인해야 하는 항목은 <b>원문 직접 확인</b>(주황)으로 구분해요. 최종 자격은 원문 공고로 확인해 주세요.</p>');
    for (i = 0; i < fields.length; i++) {
      var fc = fields[i], okc = fc.status === PARSED_STATUS.OK;
      var tct = parsedFieldTier(p, fc.name);
      h.push('<div class="chk" data-field="' + esc(fc.name) + '" data-status="' + esc(fc.status) + '" data-tier="' + tct + '"><span class="ic' + (okc ? '' : (tct === TIER_NORESTRICT ? ' nr' : ' q')) + '">' + (okc ? '✓' : (tct === TIER_NORESTRICT ? '–' : '!')) + '</span><div>');
      h.push('<span class="fn">' + esc(fc.name) + '</span>');
      if (okc) {
        h.push('<b>' + esc(pfShort(fc, 90)) + '</b>' + (fc.items.length > 1 ? ' <span class="muted">외 ' + (fc.items.length - 1) + '개 요건</span>' : ''));
      } else if (tct === TIER_NORESTRICT) {
        h.push('<b class="nr-tx">서류 내 제한문구 없음</b>');
      } else {
        h.push('<b class="dr-tx">원문 직접 확인</b>');
        var nn = parsedFieldNote(p, fc.name);
        if (nn) h.push(' <span class="muted">' + esc(nn) + '</span>');
        if (fc.apiMetaFallback) h.push(' <span class="api-fb">' + esc(fc.apiMetaFallback) + '</span>');
      }
      if (fc.need && fc.need.length) {
        h.push('<ul class="ps-needs">');
        for (var nk = 0; nk < fc.need.length; nk++) {
          var nd = fc.need[nk];
          h.push('<li class="ps-needitem"><div class="ps-nline"><span class="ps-ntag">원문 확인 필요</span><span class="ps-nval">' + esc(nd.value) + '</span></div>' + (nd.note ? '<div class="ps-nnote">' + esc(nd.note) + '</div>' : '') + '</li>');
        }
        h.push('</ul>');
      }
      h.push('</div></div>');
    }
    h.push('</div></details>');
    h.push('<details class="acc" data-acc="api"><summary class="acc-h"><svg class="tri" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>API 원본 · 판독 주의사항<span class="sub">' + esc(srcName) + ' · 주의 ' + (sum.need + sum.api) + '</span></summary><div class="acc-b">');
    h.push('<div class="kv"><span class="k">출처</span><span class="v">' + esc(srcName) + ' (공공데이터포털 공식 OpenAPI 4종 · ' + esc(LIVE_N.snapshot) + ')</span></div>');
    h.push('<div class="kv"><span class="k">공고 ID</span><span class="v">' + esc(j.id) + '</span></div>');
    h.push('<div class="kv"><span class="k">지역 · 고용</span><span class="v">' + esc(liveRegOf(j)) + ' · ' + (empP.text ? esc(empP.text) + (empP.inferred ? ' <span class="emp-src">(' + esc(EMP_INFER_BASIS) + ')</span>' : '') : '—') + '</span></div>');
    h.push('<div class="kv"><span class="k">등록 · 마감</span><span class="v">' + esc(j.posted || '—') + ' · ' + esc(String(j.deadline || '—').slice(0, 10)) + '</span></div>');
    h.push('<div class="kv"><span class="k">원문 URL</span><span class="v">' + esc(j.url) + '</span></div>');
    h.push('<div class="kv"><span class="k">판독</span><span class="v">확인됨 ' + sum.ok + '필드 · 원문 확인 필요 ' + (sum.need + sum.api) + '필드(제한문구 없음 ' + (dg[PV_DI.LIM] | 0) + ' · 원문 직접 확인 ' + ((sum.need + sum.api) - (dg[PV_DI.LIM] | 0)) + ') · 판독 참고 메모 ' + ((p.notes || []).length) + '건</span></div>');
    if (p.notes && p.notes.length) {
      h.push('<ul class="ps-notes">');
      for (var ni = 0; ni < p.notes.length; ni++) h.push('<li>' + esc(p.notes[ni]) + '</li>');
      h.push('</ul>');
    }
    h.push('<p class="acc-note">첨부 공고문을 판독해 요건을 정리한 내용이에요. 자동 판독이라 누락·오류가 있을 수 있으며, 최종 확인은 원문 공고로 해 주세요.</p>');
    h.push('<div class="ps-foot">첨부 공고문 자동 판독 결과' + (LIVE_PARSED_META.generated_at ? ' (' + esc(String(LIVE_PARSED_META.generated_at).slice(0, 10)) + ' 기준)' : '') + ' · 확인됨 ' + sum.items + '개 항목 · 원문 확인 필요 ' + (sum.ungrounded + sum.need + sum.api) + '개 항목</div>');
    h.push('</div></details>');
    h.push('</div>');
    h.push('<div class="hint">확인된 요건은 공고문 원문 근거로 대조했어요 · 최종 자격은 원문 공고로 확인하세요</div>');
    // 하단 고정 CTA — ☆ 관심 토글 + 지원하기(원문) ↗
    h.push('<div class="ps-cta"><button type="button" class="fav' + (liked ? ' on' : '') + '" data-action="live-like" data-lid="' + esc(id) + '" aria-pressed="' + (liked ? 'true' : 'false') + '"><span class="fav-ic">' + (liked ? '★' : '☆') + '</span><span>관심</span></button>'
      + '<button type="button" class="fav ap' + (lapplied ? ' on' : '') + '" data-action="live-apply" data-lid="' + esc(id) + '" aria-pressed="' + (lapplied ? 'true' : 'false') + '"><span class="fav-ic">' + (lapplied ? '✓' : '○') + '</span><span>지원</span></button>'
      + '<a class="go ps-orig" href="' + esc(j.url) + '" target="_blank" rel="noopener noreferrer">지원하기 ↗</a></div>');
    h.push('</div>');
    return h.join('');
  }
  function liveDetailSheetHtml(id) {
    // 첨부 공고문 판독 전 실시간 공고 — 판정 없이 공고 정보 + 관심 토글 + 원문 링크
    var j = LIVE_BY_ID[id];
    if (!j) return '';
    var today = todayStr();
    var dd = liveDday(j, today);
    var srcName = LIVE_SOURCES[j.src] || j.src;
    var lmark = liveMarkOf(id);
    var liked = lmark === 'saved';
    var lapplied = lmark === 'applied';
    var pay = livePayText(j);
    var h = [];
    h.push('<div class="psheet" data-lid="' + esc(id) + '">');
    h.push('<div class="ps-topbar"><h2 id="sheetTitle">공고 상세</h2><button type="button" class="sheet-x" data-action="sheet-close" aria-label="닫기">✕</button></div>');
    h.push('<div class="d-head-row"><div class="d-orgwrap"><div class="d-org">' + esc(j.org || '기관 미상') + '</div>' + orgFavBtnHtml(j.org) + '</div><div class="d-badges">' + liveCardBadgesHtml(j, today, hasParsedDetail(id)) + '</div></div>');
    h.push('<div class="d-title">' + esc(j.title || '') + '</div>');
    var empD = liveEmpOf(j);
    h.push('<div class="d-src">' + esc(srcName) + ' · ' + esc(liveRegOf(j)) + (empD.text ? ' · ' + esc(empD.text) + (empD.inferred ? ' <span class="emp-src">(' + esc(EMP_INFER_BASIS) + ')</span>' : '') : '') + (j.posted ? ' · 등록 ' + esc(j.posted) : '') + '</div>');
    h.push('<div class="tbl ps-summary">');
    h.push('<div class="row"><div class="k">근무지</div><div class="v">' + esc(liveRegOf(j)) + '</div></div>');
    h.push('<div class="row"><div class="k">고용형태</div><div class="v">' + (empD.text ? esc(empD.text) + (empD.inferred ? ' <span class="emp-src">(' + esc(EMP_INFER_BASIS) + ')</span>' : '') : '원문 확인 필요') + '</div></div>');
    if (j.cat) h.push('<div class="row"><div class="k">구분</div><div class="v">' + esc(j.cat) + '</div></div>');
    if (j.job) h.push('<div class="row"><div class="k">모집분야</div><div class="v">' + esc(j.job) + '</div></div>');
    h.push('<div class="row"><div class="k">급여</div><div class="v' + (pay ? '' : ' need') + '">' + (pay ? esc(pay) : '원문 확인 필요') + '</div></div>');
    h.push('<div class="row"><div class="k">마감 시각</div><div class="v">' + (dd.rolling ? '상시 모집' : esc(dotDateKo(j.deadline)) + ' <span class="dd9">· ' + esc(dd.label) + '</span>') + '</div></div>');
    h.push('</div>');
    h.push('<p class="acc-note">이 공고는 첨부 공고문을 아직 판독하지 않아 <b>공고 목록 · 원문 확인</b> 단계예요. 합격·지원 가능 여부를 판정하지 않으며, 자격 요건은 원문 공고에서 확인해 주세요.</p>');
    h.push('<div class="accs"><details class="acc" data-acc="api"><summary class="acc-h"><svg class="tri" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>API 원본 정보<span class="sub">' + esc(srcName) + '</span></summary><div class="acc-b">');
    h.push('<div class="kv"><span class="k">출처</span><span class="v">' + esc(srcName) + ' (공공데이터포털 공식 OpenAPI 4종 · ' + esc(LIVE_N.snapshot) + ')</span></div>');
    h.push('<div class="kv"><span class="k">공고 ID</span><span class="v">' + esc(j.id) + '</span></div>');
    h.push('<div class="kv"><span class="k">등록 · 마감</span><span class="v">' + esc(j.posted || '—') + ' · ' + esc(String(j.deadline || '—').slice(0, 10)) + '</span></div>');
    h.push('<div class="kv"><span class="k">원문 URL</span><span class="v">' + esc(j.url) + '</span></div>');
    h.push('</div></details></div>');
    h.push('<div class="ps-cta"><button type="button" class="fav' + (liked ? ' on' : '') + '" data-action="live-like" data-lid="' + esc(id) + '" aria-pressed="' + (liked ? 'true' : 'false') + '"><span class="fav-ic">' + (liked ? '★' : '☆') + '</span><span>관심</span></button>'
      + '<button type="button" class="fav ap' + (lapplied ? ' on' : '') + '" data-action="live-apply" data-lid="' + esc(id) + '" aria-pressed="' + (lapplied ? 'true' : 'false') + '"><span class="fav-ic">' + (lapplied ? '✓' : '○') + '</span><span>지원</span></button>'
      + '<a class="go ps-orig" href="' + esc(j.url) + '" target="_blank" rel="noopener noreferrer">지원하기 ↗</a></div>');
    h.push('</div>');
    return h.join('');
  }
  function openLiveSheet(id) {
    if (!LIVE_BY_ID[id]) return;
    if (LIVE_PARSED[id] || Object.prototype.hasOwnProperty.call(LIVE_PARSED_CHUNK_OF, id)) { openParsedSheet(id); return; }
    var html = liveDetailSheetHtml(id);
    if (html) openSheet(html);
  }
  function toggleLiveLike(id) {
    if (!id || !LIVE_BY_ID[id]) return;
    var cur = liveMarkOf(id);
    // v8.7.4.12 — 공고 1건 북마크 토스트(기관 찜 토스트와 문구를 분리: '이 공고를 …')
    if (cur === 'saved') { setLiveMark(id, null); showToast('관심 공고에서 뺐어요'); }
    else if (cur === 'applied') { setLiveMark(id, 'saved'); showToast('관심 공고로 내렸어요'); }
    else { setLiveMark(id, 'saved'); showToast('이 공고를 관심 공고에 담았어요'); }
  }
  function toggleLiveApply(id) {
    if (!id || !LIVE_BY_ID[id]) return;
    var cur = liveMarkOf(id);
    if (cur === 'applied') { setLiveMark(id, null); showToast('지원 해제'); }
    else { setLiveMark(id, 'applied'); showToast('지원 공고로 저장 ✓'); }
  }
  function parsedLoadingSheetHtml() {
    return '<h2 id="sheetTitle">원문 판독 결과</h2>'
      + '<p class="sheet-sub">첨부 공고문 판독 결과를 불러오는 중이에요…</p>'
      + '<div class="sheet-actions"><button type="button" class="act-btn" data-action="sheet-close">닫기</button></div>';
  }
  function parsedErrorSheetHtml() {
    return '<h2 id="sheetTitle">원문 판독 결과</h2>'
      + '<p class="sheet-sub">판독 결과를 불러오지 못했어요. 잠시 후 다시 시도하거나 원문 공고를 확인해 주세요.</p>'
      + '<div class="sheet-actions"><button type="button" class="act-btn primary" data-action="sheet-close">닫기</button></div>';
  }
  function openParsedSheet(id) {
    if (LIVE_PARSED[id]) {
      var html = parsedSheetHtml(id);
      if (html) openSheet(html);
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(LIVE_PARSED_CHUNK_OF, id)) return;
    var ci = LIVE_PARSED_CHUNK_OF[id];
    if (LIVE_PARSED_LOAD[ci] !== 'loaded') openSheet(parsedLoadingSheetHtml());
    loadParsedChunk(ci, function (ok) {
      // 로딩 중에 시트를 닫았으면 다시 열지 않는다
      if ($('sheetBackdrop').hidden) return;
      if (ok && LIVE_PARSED[id]) { var h = parsedSheetHtml(id); if (h) openSheet(h); }
      else if (!ok) openSheet(parsedErrorSheetHtml());
      else openSheet(parsedErrorSheetHtml());
    });
  }

  function openInfoSheet() {
    // v8.7.4 — 우상단 ? 안내 모달: 3줄 핵심 + 아이콘 + 수집일·품질 컷 1줄 (긴 설명·API 목록 제거)
    var q = homeQualityPool().length;
    var icCal = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>';
    var icDoc = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/><path d="m10 14 2 2 4-4"/></svg>';
    var icLink = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1"/></svg>';
    var h = [];
    h.push('<div class="help-sheet" id="helpSheet">');
    h.push('<div class="sh-row"><div><h2 id="sheetTitle">NEXT JOB, 이렇게 동작해요</h2><div class="sub">수집·판독 기준 — 딱 3줄이면 충분해요</div></div><button type="button" class="sheet-x" data-action="sheet-close" aria-label="닫기">✕</button></div>');
    h.push('<div class="hrow"><span class="hic i1">' + icCal + '</span><div><div class="hnum">01</div><div class="htx">공식 4곳에서 자동 수집</div></div></div>');
    h.push('<div class="hrow"><span class="hic i2">' + icDoc + '</span><div><div class="hnum">02</div><div class="htx">첨부공고문과 내 조건 바로 대조</div></div></div>');
    h.push('<div class="hrow"><span class="hic i3">' + icLink + '</span><div><div class="hnum">03</div><div class="htx">미확인·최종 요건은 원문 링크로 확인</div></div></div>');
    h.push('<div class="hfoot"><span>수집 ' + esc(LIVE_N.snapshot) + ' · ' + fmtNum(LIVE_N.parsed) + '건 판독</span><span>확인된 공고 ' + fmtNum(q) + '건</span></div>');
    h.push('<button type="button" class="act-btn primary help-ok" data-action="sheet-close">확인</button>');
    h.push('</div>');
    openSheet(h.join(''));
  }

  function nowKstStr() {
    // 로컬 시각을 KST 표기 문자열로
    var d = new Date();
    var utc = d.getTime() + d.getTimezoneOffset() * 60000;
    var k = new Date(utc + 9 * 3600000);
    return k.getFullYear() + '-' + pad2(k.getMonth() + 1) + '-' + pad2(k.getDate()) + ' ' + pad2(k.getHours()) + ':' + pad2(k.getMinutes()) + ' KST';
  }

  function openFeedback(key) {
    var rec = key ? UNIT_BY_KEY[key] : (state.detailKey ? UNIT_BY_KEY[state.detailKey] : null);
    var memo = lsGet(LS.FEEDBACK_MEMO) || '';
    state.feedback = { key: rec ? rec.unit.key : null, memo: memo };
    var screenLabel = rec ? '모집단위 상세' : (state.tab === 'home' ? '홈(공고 피드)' : state.tab === 'calendar' ? '플래너' : state.tab === 'status' ? '내 공고' : '내 조건');
    state.feedback.screenLabel = screenLabel;
    renderFeedbackSheet();
  }

  function feedbackContext() {
    var fb = state.feedback || {};
    var rec = fb.key ? UNIT_BY_KEY[fb.key] : null;
    var ctx = {
      nowKst: nowKstStr(), version: META.version, profileSummary: state.profileSet ? profileSummary(state.profile) : '조건 미설정',
      screen: fb.screenLabel || '홈', memo: fb.memo || ''
    };
    if (rec) {
      ctx.posting = { id: rec.posting.id, org: rec.posting.org, title: rec.posting.title, url: rec.posting.url, deadline: rec.posting.deadline };
      ctx.unit = rec.unit;
      ctx.verdict = state.verdicts[rec.unit.key];
      ctx.status = unitStatus(rec.unit.key);
    }
    return ctx;
  }

  function renderFeedbackSheet() {
    var fb = state.feedback || {};
    var rec = fb.key ? UNIT_BY_KEY[fb.key] : null;
    var memo = fb.memo || '';
    var h = [];
    h.push('<h2 id="sheetTitle">베타 피드백</h2>');
    h.push('<p class="sheet-sub">오판이나 이상한 공고를 발견하면 아래 리포트를 복사해 진행자(시우님)께 카톡·메일로 보내 주세요. <b>외부 서버 전송은 없습니다.</b></p>');
    h.push('<textarea id="fbMemo" placeholder="어떤 점이 이상했나요? (예: 이 단위는 경력이 필요 없는데 불가로 나옴 / 마감일이 틀림)" aria-label="이상한 점 메모">' + esc(memo) + '</textarea>');
    h.push('<pre class="fb-report" id="fbReport">' + esc(buildFeedbackReport(feedbackContext())) + '</pre>');
    h.push('<div class="sheet-actions"><button type="button" class="act-btn primary" data-action="fb-copy">리포트 복사하기</button><button type="button" class="act-btn" data-action="sheet-close">닫기</button></div>');
    h.push('<div class="wc-note">대상: ' + (rec ? esc(rec.posting.org + ' · ' + rec.unit.name) : '화면 전체 (공고 카드의 ⚑ 또는 상세 화면의 ⚑로 특정 단위를 지정할 수 있습니다)') + '</div>');
    openSheet(h.join(''));
  }

  function copyText(text) {
    if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
      return global.navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  // ---------- .ics 내보내기 ----------
  function downloadText(filename, text, mime) {
    try {
      var blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch (e) { return false; }
  }
  function icsItemForUnit(rec) {
    var p = rec.posting, u = rec.unit, v = state.verdicts[u.key];
    var verdictLine = v ? ('판정: ' + v.status + ' (' + v.reason + ')')
      : (isProUnit(u) ? ('판정: ' + PRO_DASH + ' (' + PRO_DASH_ARIA + ') — 임의 판정 없음') : '판정: 없음');
    return {
      uid: 'nextjob-' + u.key.replace('#', '-'),
      date: p.deadline.date,
      title: '[NEXT JOB] ' + p.org + ' · ' + u.name + ' 마감',
      description: verdictLine + '\n고용형태: ' + u.employment_type + ' · 근무지: ' + (u.region || []).join(', ')
        + '\n근거: ' + (u.evidence.quote || '') + '\n원문: ' + p.url + '\nNEXT JOB 비공개 베타 · 2026-12-25 스냅샷',
      url: p.url
    };
  }
  function icsItemForPosting(p) {
    return {
      uid: 'nextjob-posting-' + p.id,
      date: p.deadline.date,
      title: '[NEXT JOB] ' + p.org + ' — ' + p.title + ' 마감',
      description: '공고번호 ' + p.id + ' · 채용기간 ' + ((p.period && p.period.raw) || p.deadline.date) + '\n원문: ' + p.url + '\nNEXT JOB 비공개 베타 · 2026-12-25 스냅샷',
      url: p.url
    };
  }
  function exportSavedIcs() {
    // v8.7.4.11 — 내 공고 1탭 저장: 관심·지원 공고 전부(실시간 + 옛 43공고 단위) · 마감 지난 공고·상시 공고는 제외 · 개별 저장은 카드의 '캘린더 저장'
    var items = [], nw = kstNow();
    Object.keys(state.statuses).forEach(function (k) {
      var rec = UNIT_BY_KEY[k]; if (!rec) return;
      if (isDeadlinePast(rec.posting.deadline.date, rec.posting.deadline.time, nw)) return;
      items.push(icsItemForUnit(rec));
    });
    plannerLikedLive().forEach(function (j) { if (!liveIsRolling(j) && !liveDeadlinePast(j, nw)) items.push(icsItemForLive(j)); });
    plannerAppliedLive().forEach(function (j) { if (!liveIsRolling(j) && !liveDeadlinePast(j, nw)) items.push(icsItemForLive(j)); });
    if (!items.length) { showToast('캘린더에 저장할 관심·지원 공고가 없어요'); return null; }
    var ics = buildICS(items);
    downloadText('nextjob-saved-deadlines.ics', ics, 'text/calendar');
    showToast('관심·지원 공고 ' + items.length + '건을 캘린더 파일로 저장했어요');
    return ics;
  }
  function icsItemForLive(j) {
    var emp = liveEmpOf(j);
    var raw = String(j.deadline || '');
    // v8.7.4.10 — 마감 시각(HH:MM) 보존: deadline 문자열에 시각이 있으면 우선(예: '2027-01-06 13:00', '2027-01-06T13:00:00'),
    //   없으면 판독 다이제스트의 마감 시각(liveDeadlineTime · 예: '18:00'). 00:00 은 자리표시자로 보고 버린다(종일 일정 유지).
    var tm = raw.match(/[ T](\d{1,2}):(\d{2})(?::\d{2})?/);
    var time = tm ? (('0' + tm[1]).slice(-2) + ':' + tm[2]) : '';
    if (!time) {
      var dt = String(liveDeadlineTime(j) || '');
      var dm = dt.match(/^(\d{1,2}):(\d{2})/);
      if (dm) time = ('0' + dm[1]).slice(-2) + ':' + dm[2];
    }
    if (time === '00:00') time = '';
    return {
      uid: 'nextjob-live-' + String(j.id).replace(/[^A-Za-z0-9]/g, '-'),
      date: raw.slice(0, 10),
      time: time,
      title: '[NEXT JOB] ' + (j.org || '') + ' — ' + (j.title || '') + ' 마감',
      description: '공고 ID ' + j.id + ' · ' + (j.reg || '') + (emp.text ? ' · ' + emp.text : '') + '\n원문: ' + j.url + '\nNEXT JOB 비공개 베타 · 공식 OpenAPI 공고 목록(원문 확인)',
      url: j.url
    };
  }
  function exportLiveIcs(id) {
    var j = LIVE_BY_ID[id]; if (!j) return null;
    var ics = buildICS([icsItemForLive(j)]);
    downloadText('nextjob-' + String(id).replace(/[^A-Za-z0-9]/g, '-') + '-deadline.ics', ics, 'text/calendar');
    showToast('이 공고 마감일을 캘린더 파일로 저장했어요');
    return ics;
  }
  function exportAvailableIcs() {
    // v8.7.4.9 — 실시간 모드(기본 홈)에서는 옛 43공고 스냅샷(UNITS)을 섞지 않는다.
    //   실시간 판독(homeQualityPool) 중 지원 가능(PV_AVAIL) · 상시 아님 · 마감 전 공고만 .ics 에 담는다.
    //   레거시 보기(state.homeLegacy)에서만 기존 43공고 스냅샷 저장 동작을 유지한다.
    if (!state.profileSet) { showToast('내 조건을 설정하면 지원 가능한 공고 마감을 한 번에 저장할 수 있어요'); return null; }
    var items = [], i;
    var pool = homeQualityPool();
    var nw = kstNow();
    for (i = 0; i < pool.length; i++) {
      var j = pool[i], v = liveVerdictOf(j.id);
      // v8.7.4.7 — 마감 날짜·시각이 지난 공고는 홈처럼 저장 대상에서도 제외
      if (v && v.status === PV_AVAIL && !liveIsRolling(j) && !liveDeadlinePast(j, nw)) items.push(icsItemForLive(j));
    }
    if (state.homeLegacy) {
      for (i = 0; i < UNITS.length; i++) {
        var rec = UNITS[i], u = rec.unit;
        if (!isUnitShown(u) || isProUnit(u)) continue;
        var vv = state.verdicts[u.key];
        if (vv && verdictTone(vv.status) === 'avail') items.push(icsItemForUnit(rec));
      }
    }
    if (plannerSpOn()) {
      for (i = 0; i < SP_POSTINGS.length; i++) { var sp = SP_POSTINGS[i]; if (sp.deadline && naraIsMatch(sp)) items.push(icsItemForNara(sp)); }
    }
    if (!items.length) { showToast('지원 가능한 공고 마감이 없어요'); return null; }
    var ics = buildICS(items);
    downloadText('nextjob-available-deadlines.ics', ics, 'text/calendar');
    showToast('지원 가능 마감 ' + items.length + '건을 캘린더 파일로 저장했어요');
    return ics;
  }
  function exportAllIcs() {
    var items = POSTINGS.filter(function (p) { return !!p.deadline.date; }).map(icsItemForPosting);
    var ics = buildICS(items);
    downloadText('nextjob-all-deadlines-20261225.ics', ics, 'text/calendar');
    showToast('전체 마감 43공고를 캘린더 파일로 저장했어요');
    return ics;
  }
  function exportOneIcs(key) {
    var rec = UNIT_BY_KEY[key]; if (!rec) return null;
    var ics = buildICS([icsItemForUnit(rec)]);
    downloadText('nextjob-' + rec.posting.id + '-' + rec.unit.key.split('#')[1] + '-deadline.ics', ics, 'text/calendar');
    showToast('이 공고 마감일을 캘린더 파일로 저장했어요');
    return ics;
  }
  function exportPostingIcs(pid) {
    var p = POSTING_BY_ID[pid]; if (!p) return null;
    var myKeys = p.units.filter(function (u) { return !!unitStatus(u.key); }).map(function (u) { return u.key; });
    var ics;
    if (myKeys.length) {
      ics = buildICS(myKeys.map(function (k) { return icsItemForUnit(UNIT_BY_KEY[k]); }));
      downloadText('nextjob-' + p.id + '-saved-deadline.ics', ics, 'text/calendar');
      showToast('관심·지원 ' + myKeys.length + '건을 캘린더 파일로 저장했어요');
    } else {
      ics = buildICS([icsItemForPosting(p)]);
      downloadText('nextjob-' + p.id + '-deadline.ics', ics, 'text/calendar');
      showToast('공고 마감일을 캘린더 파일로 저장했어요');
    }
    return ics;
  }
  function icsItemForNara(p) {
    return {
      uid: 'nextjob-nara-' + p.nara_id,
      date: p.deadline,
      title: '[NEXT JOB] ' + p.org + ' — ' + p.job + ' 마감',
      description: '교육청·학교 공고(나라일터 실측 · 목록 매칭)\n공고: ' + p.title + '\n원문: ' + p.url + '\nNEXT JOB 비공개 베타 · 2026-12-25 스냅샷 · 판정 없음(원문 확인)',
      url: p.url
    };
  }
  function exportNaraIcs(id) {
    var p = null;
    for (var i = 0; i < SP_POSTINGS.length; i++) if (SP_POSTINGS[i].id === id) { p = SP_POSTINGS[i]; break; }
    if (!p) return null;
    var ics = buildICS([icsItemForNara(p)]);
    downloadText('nextjob-nara-' + p.nara_id + '-deadline.ics', ics, 'text/calendar');
    showToast('교육청·학교 공고 마감일을 캘린더 파일로 저장했어요');
    return ics;
  }

  // ---------- 프로필 조작 ----------
  function markCustom() { state.profile.presetId = 'custom'; }
  function applyPresetById(id) {
    var pr = presetById(id);
    state.profile = profileFromPreset(pr);
    state.filter = 'avail';   // v8.5.2 — 프리셋 적용으로 조건을 새로 설정하면 '지원 가능'부터
    state.sortMode = null;
    state.calSelected = null;
    if (pr.id === SPECIAL_PRESET_ID) { state.naraView = 'match'; state.naraLevel = 'all'; state.naraJob = 'all'; state.naraRegion = 'all'; }
    state.naraRegionAuto = true;
    saveProfile();
    showToast(presetTitle(pr) + ' 조건 적용');
    render();
  }
  function toggleArr(arr, v) {
    var i = arr.indexOf(v);
    if (i === -1) arr.push(v); else arr.splice(i, 1);
    return arr;
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', function (e) {
    // v8.7.4.14 — 판정 배지(지원 가능/확인 필요/조건 미달) 첫 탭 → 1줄 툴팁(배지 종류당 1회 · 흐름은 그대로 카드 열림)
    var bdgTipEl = e.target && e.target.closest ? e.target.closest('[data-badge]') : null;
    if (bdgTipEl) maybeShowBadgeTip(bdgTipEl.getAttribute('data-badge'), bdgTipEl);
    else if (state.badgeTipHint) hideBadgeTipHint();
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) {
      var tabBtn = e.target.closest ? e.target.closest('.tab') : null;
      if (tabBtn) goTab(tabBtn.dataset.tab);
      return;
    }
    var action = el.dataset.action;
    var key = el.dataset.key;
    if (action === 'home-sort') {
      state.homeSort = el.dataset.val === 'latest' ? 'latest' : 'deadline';
      state.liveG.limit = LIVE_PAGE_SIZE;
      render();
      var hms = $('main'); if (hms) hms.scrollTop = 0;
    }
    else if (action === 'feed-mode') {
      // v8.7.4.20 — 맞춤 조건(기본) ↔ 전체 공고 토글 · localStorage njbeta.feedMode.v1 저장
      state.feedMode = sanitizeFeedMode(el.dataset.val);
      saveFeedMode(state.feedMode);
      state.homePartial = false;
      state.liveG.limit = LIVE_PAGE_SIZE;
      state.followedLimit = LIVE_PAGE_SIZE;
      render();
      var hfm = $('main'); if (hfm) hfm.scrollTop = 0;
    }
    else if (action === 'field-filter') {
      // v8.7.4.20 — 직무 필터 칩(가로 스크롤 1줄) · 전체/맞춤 모드·검색·관심 기관과 함께 동작
      var ffv = el.dataset.val || 'all';
      state.fieldFilter = (ffv !== 'all' && JOB_FIELDS.indexOf(ffv) !== -1) ? ffv : 'all';
      state.liveG.limit = LIVE_PAGE_SIZE;
      state.followedLimit = LIVE_PAGE_SIZE;
      render();
    }
    else if (action === 'home-partial') {
      state.homePartial = true; state.scanFilterOpen = false; state.liveG.limit = LIVE_PAGE_SIZE;
      render();
      var hmp = $('main'); if (hmp) hmp.scrollTop = 0;
    }
    else if (action === 'home-partial-back') {
      state.homePartial = false; state.liveG.limit = LIVE_PAGE_SIZE;
      render();
      var hmb = $('main'); if (hmb) hmb.scrollTop = 0;
    }
    else if (action === 'live-star') {
      // v8.7.4.12 — 우상단 북마크: 이 공고 1건만 관심 공고 저장/해제(인라인 SVG 아이콘 유지 · 기관 찜과 독립)
      var slid = el.dataset.lid;
      toggleLiveLike(slid);
      var onNow = isLiveLiked(slid);
      el.classList.toggle('on', onNow);
      el.setAttribute('aria-pressed', onNow ? 'true' : 'false');
      el.setAttribute('aria-label', onNow ? '이 공고를 관심 공고에서 빼기' : '이 공고를 관심 공고에 담기');
      el.innerHTML = bookmarkSvg(onNow);
      updateStatusBadge();
    }
    else if (action === 'org-fav') {
      // v8.7.4.12 — 좌측 기관 찜 토글(카드 · 상세 시트 공용) · 기관 단위 상태만 바뀜
      var ofOrg = el.dataset.org || '';
      var ofAdd = toggleFollowedOrg(ofOrg);
      if (ofAdd !== null) showToast(ofOrg + (ofAdd ? '을(를) 관심 기관에 담았어요' : '을(를) 관심 기관에서 뺐어요'));
      var ofSb = $('sheetBackdrop');
      var ofSheet = (ofSb && !ofSb.hidden && $('sheetContent')) ? $('sheetContent').querySelector('.psheet') : null;
      var ofLid = ofSheet ? ofSheet.getAttribute('data-lid') : '';
      render();
      if (ofLid) {
        if (LIVE_PARSED[ofLid]) openSheet(parsedSheetHtml(ofLid));
        else if (LIVE_BY_ID[ofLid]) openSheet(liveDetailSheetHtml(ofLid));
      }
    }
    else if (action === 'org-add') {
      // 내 조건 관심 기관 검색 결과 추가
      var oaName = el.dataset.org || '';
      if (isOrgFollowed(oaName)) { showToast('이미 관심 기관에 있어요'); return; }
      var oaAdded = toggleFollowedOrg(oaName);
      if (oaAdded) showToast(oaName + '을(를) 관심 기관에 담았어요');
      state.orgQuery = '';
      renderProfile();
      var oaInp = $('orgSearch'); if (oaInp) { oaInp.value = ''; try { oaInp.focus(); } catch (e0) { /* noop */ } }
    }
    else if (action === 'org-remove') {
      // 내 조건 관심 기관 칩 × 제거
      var orName = el.dataset.org || '';
      var orAdded = toggleFollowedOrg(orName);
      if (orAdded === false) showToast(orName + '을(를) 관심 기관에서 뺐어요');
      state.orgQuery = '';
      renderProfile();
    }
    else if (action === 'followed-toggle') {
      // v8.7.4.12 — 홈 상단 ★ 관심 기관 필터 칩
      state.followedOnly = !state.followedOnly;
      state.followedLimit = LIVE_PAGE_SIZE;
      if (state.followedOnly) state.homePartial = false;
      render();
      var mf = $('main'); if (mf) mf.scrollTop = 0;
    }
    else if (action === 'followed-more') {
      state.followedLimit = (state.followedLimit || LIVE_PAGE_SIZE) + LIVE_PAGE_SIZE;
      render();
    }
    else if (action === 'goto-followed-profile') {
      goTab('profile');
      var fos = $('followedOrgSec');
      if (fos && fos.scrollIntoView) { try { fos.scrollIntoView({ block: 'start' }); } catch (e3b) { /* noop */ } }
    }
    else if (action === 'status-focus') {
      // v8.7.4.11 — 내 공고 상단 관심·지원·마감 탭: 누르면 그 목록만 · 열린 탭을 다시 누르면 전체
      var sfv = el.dataset.val || 'all';
      state.statusFocus = (sfv !== 'all' && state.statusFocus === sfv) ? 'all' : sfv;
      render();
      var mstf = $('main'); if (mstf) mstf.scrollTop = 0;
    }
    else if (action === 'home-scan-tab') {
      state.homeScan = (el.dataset.val === 'parsed' || el.dataset.val === 'due') ? el.dataset.val : 'all';
      state.liveG.limit = LIVE_PAGE_SIZE;
      render();
      var hm0 = $('main'); if (hm0) hm0.scrollTop = 0;
    }
    else if (action === 'scan-filter-toggle') { state.scanFilterOpen = !state.scanFilterOpen; render(); }
    else if (action === 'home-legacy') { state.homeLegacy = true; render(); var hm1 = $('main'); if (hm1) hm1.scrollTop = 0; }
    else if (action === 'toggle-closed-legacy') { state.includeClosedLegacy = !state.includeClosedLegacy; render(); }
    else if (action === 'home-scan') { state.homeLegacy = false; state.homePartial = false; render(); var hm2 = $('main'); if (hm2) hm2.scrollTop = 0; }
    else if (action === 'open-live') { openLiveSheet(el.dataset.lid); }
    else if (action === 'live-like' || action === 'live-apply' || action === 'live-to-applied' || action === 'live-to-saved' || action === 'live-remove') {
      var llid = el.dataset.lid;
      if (action === 'live-like') toggleLiveLike(llid);
      else if (action === 'live-apply') toggleLiveApply(llid);
      else if (action === 'live-to-applied') { setLiveMark(llid, 'applied'); showToast('지원 공고로 이동 ✓'); }
      else if (action === 'live-to-saved') { setLiveMark(llid, 'saved'); showToast('관심 공고로 내렸어요'); }
      else if (action === 'live-remove') { setLiveMark(llid, null); showToast('지원 해제'); }
      var sb = $('sheetBackdrop');
      if (sb && !sb.hidden && $('sheetContent') && $('sheetContent').querySelector('.ps-cta')) {
        if (LIVE_PARSED[llid]) openSheet(parsedSheetHtml(llid));
        else if (LIVE_BY_ID[llid]) openSheet(liveDetailSheetHtml(llid));
        // 시트를 다시 그릴 때도 하단 탭 '내 공고' 배지는 바로 갱신
        updateStatusBadge();
      } else render();
    }
    else if (action === 'tip-toggle') { state.tipOpen = state.tipOpen === el.dataset.tip ? null : el.dataset.tip; renderProfile(); }
    else if (action === 'planner-like-judged') {
      var ljpid = el.dataset.pid, ljp = POSTING_BY_ID[ljpid];
      if (ljp) {
        var ljinfo = postingCalInfo(ljp);
        if (ljinfo.applied.length) { showToast('이미 지원 공고로 저장된 공고예요'); }
        else if (ljinfo.saved.length) { ljinfo.saved.forEach(function (u) { setUnitStatus(u.key, null); }); showToast('관심 공고에서 뺐어요'); render(); }
        else {
          var akeys = plannerAvailKeys(ljp);
          var akey = akeys.length ? akeys[0] : (ljinfo.ku ? ljinfo.ku.key : (ljinfo.shown[0] && ljinfo.shown[0].key));
          if (akey) { setUnitStatus(akey, 'saved'); showToast('이 공고를 관심 공고에 담았어요'); render(); }
        }
      }
    }
    else if (action === 'ics-live') { exportLiveIcs(el.dataset.lid); }
    else if (action === 'set-filter') { state.filter = el.dataset.filter; render(); }
    else if (action === 'set-sort') { state.sortMode = el.dataset.sort; render(); }
    else if (action === 'nara-view') { state.naraView = el.dataset.val === 'all' ? 'all' : 'match'; render(); }
    else if (action === 'nara-reset') { state.naraView = 'match'; state.naraLevel = 'all'; state.naraJob = 'all'; state.naraRegion = 'all'; state.naraRegionAuto = true; render(); }
    else if (action === 'nara-region-toggle') {
      // v8.5.2 — 내 조건 지역 자동 연동 ↔ 전체 지역 보기 1탭 토글
      if (state.naraRegionAuto) { state.naraRegionAuto = false; state.naraRegion = 'all'; }
      else { state.naraRegionAuto = true; state.naraRegion = 'all'; }
      render();
    }
    else if (action === 'apply-special-preset') { applyPresetById(SPECIAL_PRESET_ID); }
    else if (action === 'goto-profile') goTab('profile');
    else if (action === 'goto-home') goTab('home');
    else if (action === 'guide-dismiss') {
      // v8.7.4.14 — 첫 진입 안내 ✕ 닫기 → localStorage 저장(다시 안 뜸)
      var gd = state.firstGuide || (state.firstGuide = { s2: 0, s3: 0, dismissed: 0 });
      gd.dismissed = 1; saveFirstGuide(); render();
    }
    else if (action === 'followed-off') {
      // v8.7.4.14 — ★ 관심 기관 필터 해제(0건일 때 원탭 출구)
      state.followedOnly = false; render();
      var mzf = $('main'); if (mzf) mzf.scrollTop = 0;
    }
    else if (action === 'zero-escape') {
      // v8.7.4.14 — 0건 원탭 출구: 지금 막고 있는 필터/조건을 바로 조정
      var zk = el.dataset.key;
      if (zk === 'q') { state.liveG.q = ''; state.liveG.limit = LIVE_PAGE_SIZE; render(); }
      else if (zk === 'src') { state.liveG.src = 'all'; state.liveG.limit = LIVE_PAGE_SIZE; render(); }
      else if (zk === 'reg') { state.liveG.reg = 'all'; state.liveG.limit = LIVE_PAGE_SIZE; render(); }
      else if (zk === 'dday') { state.liveG.dday = 'all'; state.liveG.limit = LIVE_PAGE_SIZE; render(); }
      else if (zk === 'widen') {
        markCustom(); state.profile.region_flexible = true; saveProfile(); render();
        showToast('지역 무관(전국 지원)으로 넓혔어요');
      }
      else if (zk === 'emp') {
        goTab('profile');
        var zeEmp = $('empSec');
        if (zeEmp && zeEmp.scrollIntoView) { try { zeEmp.scrollIntoView({ block: 'start' }); } catch (eze) { /* noop */ } }
      }
      else if (zk === 'profile') goTab('profile');
    }
    else if (action === 'onboarding-skip') skipOnboarding();
    else if (action === 'onboarding-submit') submitOnboarding();
    else if (action === 'ob-region') {
      // v8.7.4.11 — 희망지역 복수 선택(토글) · '상관없음·전국'은 단일 선택
      var obv = el.dataset.val;
      if (obv === ONBOARDING_REGION_ALL) { obSel.all = !obSel.all; if (obSel.all) obSel.regions = []; }
      else { obSel.all = false; toggleArr(obSel.regions, obv); }
      renderOnboarding();
    }
    else if (action === 'ob-edu') { obSel.education = el.dataset.val; renderOnboarding(); }
    else if (action === 'ob-cert-none') { if (obSel.none) obSel.none = false; else { obSel.none = true; obSel.certs = []; } renderOnboarding(); }
    else if (action === 'ob-cert') { if (obSel.none) obSel.none = false; toggleArr(obSel.certs, el.dataset.val); renderOnboarding(); }
    else if (action === 'toggle-posting') { var pid = el.dataset.pid; if (state.openPostings[pid]) delete state.openPostings[pid]; else state.openPostings[pid] = 1; render(); }
    else if (action === 'toggle-wc') { var pw = el.dataset.pid; if (state.openWC[pw]) delete state.openWC[pw]; else state.openWC[pw] = 1; render(); }
    else if (action === 'toggle-excluded') { var pe = el.dataset.pid; if (state.openExcludedLocal[pe]) delete state.openExcludedLocal[pe]; else state.openExcludedLocal[pe] = 1; render(); }
    else if (action === 'open-unit') { openUnit(key); }
    else if (action === 'back') { backToList(); }
    else if (action === 'toggle-save') {
      var cur = unitStatus(key);
      setUnitStatus(key, cur === 'saved' ? null : 'saved');
      showToast(cur === 'saved' ? '관심 공고에서 뺐어요' : (cur === 'applied' ? '관심 공고로 내렸어요' : '이 공고를 관심 공고에 담았어요'));
      render();
    }
    else if (action === 'toggle-apply') {
      var cur2 = unitStatus(key);
      setUnitStatus(key, cur2 === 'applied' ? null : 'applied');
      showToast(cur2 === 'applied' ? '지원 해제' : '지원 공고로 저장 ✓');
      render();
    }
    else if (action === 'toggle-clear') {
      setUnitStatus(key, null); showToast('내 공고에서 뺐어요'); render();
    }
    else if (action === 'move-to-applied') {
      setUnitStatus(key, 'applied'); showToast('지원 공고로 이동 ✓'); render();
    }
    else if (action === 'move-to-saved') {
      setUnitStatus(key, 'saved'); showToast('관심 공고로 내렸어요'); render();
    }
    else if (action === 'open-info') openInfoSheet();
    else if (action === 'open-parsed') { openParsedSheet(el.dataset.lid); }
    else if (action === 'specup-open') {
      var spHtml = specupSheetHtml(el.dataset.name, el.dataset.mode || '');
      if (spHtml) openSheet(spHtml);
    }
    else if (action === 'specup-fold') {
      // v8.7.4.16 — 내 조건 스펙업 추천 접기/펼치기(기본 접힘)
      state.specupExpanded = !state.specupExpanded;
      render();
    }
    else if (action === 'specup-toggle') {
      var spName = el.dataset.name;
      if (state.openSpecup[spName]) delete state.openSpecup[spName]; else state.openSpecup[spName] = 1;
      render();
    }
    else if (action === 'specup-add') {
      var addName = el.dataset.name;
      if (addName && state.profile.licenses.indexOf(addName) === -1) {
        var addLive = el.dataset.mode === 'live';
        var addN = Number(el.dataset.n || 0) || 0;
        var addNa = Number(el.dataset.na || 0) || 0;
        var addNc = Number(el.dataset.nc || 0) || 0;
        state.profile.licenses.push(addName);
        markCustom();
        state.certQuery = '';
        saveProfile();
        if (!$('sheetBackdrop').hidden) closeSheet();
        render();
        if (addLive && addNc > 0) showToast(addName + ' 추가 · 홈 목록 +' + addN + '곳 (지원 가능 ' + addNa + ' · 확인 필요 ' + addNc + ')');
        else if (addLive) showToast(addName + ' 추가 · 지원 가능 +' + addN + '곳');
        else showToast(addName + ' 추가 · 지원 가능 +' + (el.dataset.n || '0') + '곳');
      }
    }
    else if (action === 'specup-goto-profile') {
      closeSheet();
      state.specupExpanded = true;   // v8.7.4.16 — '전체 추천 보기'로 들어오면 접힌 목록을 펼쳐서 보여준다
      goTab('profile');
      var spSec = $('specupSec');
      if (spSec && spSec.scrollIntoView) {
        try { spSec.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e2) { spSec.scrollIntoView(); }
      }
    }
    else if (action === 'feedback-here') openFeedback(key || null);
    else if (action === 'sheet-close') closeSheet();
    else if (action === 'fb-copy') {
      var report = buildFeedbackReport(feedbackContext());
      Promise.resolve(copyText(report)).then(function (ok) {
        showToast(ok ? '리포트가 복사됐습니다 — 카톡·메일로 붙여넣어 보내 주세요' : '복사 실패 — 리포트를 길게 눌러 직접 복사해 주세요');
      });
    }
    else if (action === 'cal-prev' || action === 'cal-next') {
      var ym = state.calMonth || monthOf(todayStr());
      var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) + (action === 'cal-next' ? 1 : -1);
      if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
      state.calMonth = y + '-' + pad2(m); state.calSelected = null; render();
    }
    else if (action === 'cal-today') {
      state.calMonth = monthOf(todayStr()); state.calSelected = todayStr(); plannerLastAction = 'cal-select'; render();
    }
    else if (action === 'cal-select') { state.calSelected = el.dataset.date; plannerLastAction = 'cal-select'; render(); }
    else if (action === 'planner-tab') { state.plannerTab = el.dataset.val === 'all' ? 'all' : 'mine'; state.calSelected = null; plannerSwitchAnim = true; render(); }   // (v8.7.3 단일 플래너 — 호환용)
    else if (action === 'cal-open') {
      var cpid = el.dataset.pid;
      state.homeLegacy = true;
      state.openPostings[cpid] = 1;
      goTab('home');
      var cpel = document.querySelector('#screen-home .pcard[data-pid="' + cpid + '"]');
      if (cpel && cpel.scrollIntoView) { try { cpel.scrollIntoView({ block: 'start' }); } catch (e3) { /* noop */ } }
    }
    else if (action === 'ics-available') { exportAvailableIcs(); }
    else if (action === 'ics-saved') { exportSavedIcs(); }
    else if (action === 'ics-all') { exportAllIcs(); }
    else if (action === 'ics-one') { exportOneIcs(key); }
    else if (action === 'ics-posting') { exportPostingIcs(el.dataset.pid); }
    else if (action === 'ics-nara') { exportNaraIcs(el.dataset.nid); }
    else if (action === 'preset') {
      applyPresetById(el.dataset.preset);
    }
    else if (action === 'profile-reset') {
      clearProfile();
      state.naraView = 'match'; state.naraLevel = 'all'; state.naraJob = 'all'; state.naraRegion = 'all'; state.naraRegionAuto = true;
      showToast('조건을 비웠어요'); render();
    }
    else if (action === 'set-font-scale') {
      // v8.7.4.17 — 글씨 크기 즉시 적용(html[data-fs] → --fs 배율) · 저장 · 조건 비우기와 무관 · #main 스크롤 위치 유지
      var fsMain = $('main'); var fsTop = fsMain ? fsMain.scrollTop : 0;
      setFontScale(el.dataset.val);
      render();
      if (fsMain) fsMain.scrollTop = fsTop;
    }
    else if (action === 'set-gender') {
      markCustom(); state.profile.gender = el.dataset.val;
      if (state.profile.gender !== '남성') state.profile.military_service = '';   // v8.7.4.24 — 여성·미선택이면 병역 복무기간 초기화(숨김)
      saveProfile(); render();
    }
    else if (action === 'set-military') {
      // v8.7.4.24 — 병역 복무기간 칩: '' (미입력) · none · under1 · 1to2 · 2plus
      markCustom();
      var mv = el.dataset.val || '';
      state.profile.military_service = Object.prototype.hasOwnProperty.call(PV_MILITARY_EXT, mv) ? mv : '';
      saveProfile(); render();
    }
    else if (action === 'toggle-emp') { markCustom(); toggleArr(state.profile.employment_allowed, el.dataset.val); saveProfile(); render(); }
    else if (action === 'toggle-region') {
      // v8.7.4.11 — 희망지역 복수 선택 칩 토글(전남·광주 포함 17개 시·도 각각 독립)
      var rgVal = el.dataset.val;
      if (REGION_OPTIONS.indexOf(rgVal) !== -1) {
        markCustom();
        var curRegs = profileRegions(state.profile);
        toggleArr(curRegs, rgVal);
        state.profile.regions = sanitizeRegionList(curRegs);
        state.profile.region = state.profile.regions.length ? state.profile.regions[0] : '';
        saveProfile(); render();
      }
    }
    else if (action === 'toggle-region-flex') { markCustom(); state.profile.region_flexible = !state.profile.region_flexible; saveProfile(); render(); }
    else if (action === 'set-disability') { markCustom(); state.profile.disability = el.dataset.val; saveProfile(); render(); }
    else if (action === 'set-veteran') { markCustom(); state.profile.veteran = el.dataset.val; saveProfile(); render(); }
    else if (action === 'toggle-pro-license') {
      // v8.7.2 — 예전 ‘전문면허직 포함’ 단독 토글은 내 조건 맨 위 ‘면허직 포함’ 통합 토글로 합쳤다(호환용 별칭)
      toggleLicenseFact();
    }
    else if (action === 'toggle-license-fact') { toggleLicenseFact(); }
    else if (action === 'license-cat') {
      // v8.7.2 — 면허직 직렬 칩(다중 선택 · 'all' = 전체로 초기화)
      var lcval = el.dataset.cat || 'all';
      if (lcval === 'all') {
        state.licenseCats = [];
      } else {
        var curCats = (state.licenseCats || []).slice();
        var cidx = curCats.indexOf(lcval);
        if (cidx === -1) curCats.push(lcval); else curCats.splice(cidx, 1);
        state.licenseCats = sanitizeLicenseCats(curCats);
      }
      saveLicenseCats();
      state.liveL.limit = LIVE_PAGE_SIZE;
      state.liveL.rule = 'all';          // v8.7.4.15 — 직렬 선택 시 규칙 칩 무시
      state.licenseGeneralView = false;  // 직렬을 바꾸면 홈은 다시 집중 피드
      render();
    }
    else if (action === 'license-cat-clear') {
      state.licenseCats = [];
      saveLicenseCats();
      state.liveL.limit = LIVE_PAGE_SIZE;
      state.liveL.rule = 'all';
      state.licenseGeneralView = false;
      state.homeTrack = 'general';
      render();
    }
    else if (action === 'home-track') {
      state.homeTrack = el.dataset.track === 'license' ? 'license' : 'general';
      render();
      var hm = $('main'); if (hm) hm.scrollTop = 0;
    }
    else if (action === 'license-show-general') {
      // v8.7.4.15 — 집중 면허직 피드 하단 '일반 채용공고도 보기' → 일반 공고 보기(돌아가기 버튼 표시)
      state.licenseGeneralView = true;
      render();
      var hmS = $('main'); if (hmS) hmS.scrollTop = 0;
    }
    else if (action === 'license-back-focus') {
      // v8.7.4.15 — 일반 공고 보기에서 '← {직렬} 공고로 돌아가기' → 집중 피드
      state.licenseGeneralView = false;
      render();
      var hmB = $('main'); if (hmB) hmB.scrollTop = 0;
    }
    else if (action === 'focus-change-cats') {
      // v8.7.4.15 — 집중 피드 헤더 '직렬 변경' → 내 조건 면허직 직렬 칩으로
      goTab('profile');
      var lfs = $('licenseFactSec');
      if (lfs && lfs.scrollIntoView) { try { lfs.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e4) { lfs.scrollIntoView(); } }
    }
    else if (action === 'live-dday') {
      var ltr = el.dataset.track === 'license' ? 'license' : 'general';
      var lobj = liveTrackState(ltr);
      lobj.dday = el.dataset.val || 'all';
      lobj.limit = LIVE_PAGE_SIZE;
      render();
    }
    else if (action === 'live-rule') {
      state.liveL.rule = el.dataset.val || 'all';
      state.liveL.limit = LIVE_PAGE_SIZE;
      render();
    }
    // v8.7.2 — (아래는 변경 없음) 실시간 목록 필터 초기화 때 내 조건 직렬 선택은 유지한다(위 ‘직렬 선택 해제’로만 해제).
    else if (action === 'live-reset') {
      resetLiveFilters(el.dataset.track === 'license' ? 'license' : 'general');
      if (el.dataset.track !== 'license') state.fieldFilter = 'all';   // v8.7.4.20 직무 필터도 함께 초기화
      render();
    }
    else if (action === 'live-more') {
      var mtr = el.dataset.track === 'license' ? 'license' : 'general';
      liveTrackState(mtr).limit += LIVE_PAGE_SIZE;
      updateLiveWrap(mtr);
    }
    else if (action === 'cert-add') {
      var nm = el.dataset.name;
      var certDef = null;
      for (var ci = 0; ci < CERTS.length; ci++) if (CERTS[ci].name === nm) { certDef = CERTS[ci]; break; }
      if (!certDef || certDef.group === '전문면허') { showToast('전문면허 자격은 일반 자격증 목록에서 고를 수 없어요'); return; }
      markCustom();
      if (state.profile.licenses.indexOf(nm) === -1) state.profile.licenses.push(nm);
      state.certQuery = '';
      saveProfile();
      renderProfile();
      var inp = $('certSearch'); if (inp) { inp.value = ''; inp.focus(); }
      showToast(nm + ' 추가');
    }
    else if (action === 'cert-add-custom') {
      // v8.6.1 — 목록 외 자격증 직접 추가 (빈 문자열·전문면허·중복 방지, 기존 licenses 배열에 문자열로 저장 → localStorage 호환)
      var cname = cleanCustomCertName(el.dataset.name || state.certQuery || '');
      if (!cname) { showToast('자격증 이름을 입력해 주세요'); return; }
      if (cname.length > 40) { showToast('자격증 이름은 40자 이내로 입력해 주세요'); return; }
      if (certIsProLike(cname, CERTS)) { showToast('전문면허 자격은 일반 자격증 목록에서 고를 수 없어요'); return; }
      var cnorm = licNorm(cname), cdup = false;
      for (var cli = 0; cli < state.profile.licenses.length; cli++) if (licNorm(state.profile.licenses[cli]) === cnorm) { cdup = true; break; }
      if (cdup) { showToast('이미 담긴 자격증이에요'); return; }
      markCustom();
      state.profile.licenses.push(cname);
      state.certQuery = '';
      saveProfile();
      renderProfile();
      var cinp = $('certSearch'); if (cinp) { cinp.value = ''; cinp.focus(); }
      showToast('‘' + cname + '’ 자격증에 추가');
    }
    else if (action === 'cert-remove') {
      markCustom();
      state.profile.licenses = state.profile.licenses.filter(function (x) { return x !== el.dataset.name; });
      saveProfile(); renderProfile();
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.live) {
      // v8.6 — 실시간 목록 필터 select (general-src / general-reg / license-src / license-reg)
      var lparts = String(t.dataset.live).split('-');
      var ltr = lparts[0] === 'license' ? 'license' : 'general';
      var lkey = lparts[1];
      var lobj = liveTrackState(ltr);
      if (lkey === 'src') lobj.src = t.value || 'all';
      else if (lkey === 'reg') lobj.reg = t.value || 'all';
      lobj.limit = LIVE_PAGE_SIZE;
      render();
      return;
    }
    if (t.dataset.nara) {
      if (t.dataset.nara === 'level') state.naraLevel = t.value || 'all';
      else if (t.dataset.nara === 'job') state.naraJob = t.value || 'all';
      else if (t.dataset.nara === 'region') { state.naraRegion = t.value || 'all'; state.naraRegionAuto = false; }
      render();
      return;
    }
    if (!t.dataset.field) return;
    var f = t.dataset.field;
    if (f === 'age') state.profile.age = String(t.value).trim() === '' ? null : clampInt(t.value, 15, 80, state.profile.age == null ? 45 : state.profile.age);
    else if (f === 'experience_years') state.profile.experience_years = String(t.value).trim() === '' ? null : clampInt(t.value, 0, 60, state.profile.experience_years == null ? 0 : state.profile.experience_years);
    else if (f === 'education') state.profile.education = EDUS.indexOf(t.value) !== -1 ? t.value : '';
    else if (f === 'region') state.profile.region = REGION_OPTIONS.indexOf(t.value) !== -1 ? t.value : '';
    markCustom();
    saveProfile();
    renderProfile();
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.dataset && t.dataset.liveInput) {
      // v8.6 — 실시간 목록 검색어: 입력 중 포커스를 잃지 않게 리스트 영역만 갱신
      var itr = t.dataset.liveInput === 'license' ? 'license' : 'general';
      var iobj = liveTrackState(itr);
      iobj.q = t.value || '';
      iobj.limit = LIVE_PAGE_SIZE;
      updateLiveWrap(itr);
    }
    if (t && t.id === 'certSearch') {
      state.certQuery = t.value;
      renderCertResults();
    }
    if (t && t.id === 'orgSearch') {
      state.orgQuery = t.value;
      renderOrgResults();
    }
    if (t && t.id === 'fbMemo' && state.feedback) {
      state.feedback.memo = t.value;
      lsSet(LS.FEEDBACK_MEMO, t.value);
      var rep = $('fbReport');
      if (rep) rep.textContent = buildFeedbackReport(feedbackContext());
    }
  });

  var backdrop = $('sheetBackdrop');
  if (backdrop) backdrop.addEventListener('click', function (e) { if (e.target === backdrop) closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !backdrop.hidden) closeSheet(); });

  // ---------- 스플래시 ----------
  var splashTimer = null;
  function showSplash(force) {
    var sp = $('splash'), vid = $('splashVideo');
    if (!sp) return false;
    var reduce = false;
    try { reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* noop */ }
    if (!force && (ssGet(LS.SPLASH_SESSION) === '1' || reduce)) return false;
    sp.hidden = false;
    if (vid) {
      try { vid.currentTime = 0; } catch (e) { /* noop */ }
      try { var pr = vid.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) { /* noop */ }
    }
    if (splashTimer) clearTimeout(splashTimer);
    // v8.5.3 — 스플래시 v4(2.0초) 재생 + 0.4초 여유로 자동 종료(구 3.4초)
    splashTimer = setTimeout(function () { hideSplash(); }, 2400);
    return true;
  }
  function hideSplash() {
    var sp = $('splash'), vid = $('splashVideo');
    if (splashTimer) { clearTimeout(splashTimer); splashTimer = null; }
    if (sp) sp.hidden = true;
    if (vid) { try { vid.pause(); } catch (e) { /* noop */ } }
    ssSet(LS.SPLASH_SESSION, '1');
    showOnboardingIfNeeded();   // v8.1: 스플래시가 끝난 직후 1회 — 저장된 프로필이 없고 온보딩을 아직 안 했을 때만
  }

  function init() {
    // v8.7.4.12 — 스플래시 어디를 탭해도 바로 시작(건너뛰기 버튼 + 오버레이 탭 + Enter/Space)
    var spEl = $('splash');
    if (spEl) {
      spEl.addEventListener('click', function () { if (!spEl.hidden) hideSplash(); });
      spEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!spEl.hidden) hideSplash(); }
      });
    }
    var skip = $('splashSkip');
    if (skip) skip.addEventListener('click', function (e) { e.stopPropagation(); if (spEl && !spEl.hidden) hideSplash(); });
    var vid = $('splashVideo');
    if (vid) vid.addEventListener('ended', hideSplash);

    var btnReplay = $('btnSplashReplay');
    if (btnReplay) btnReplay.addEventListener('click', function () { showSplash(true); });
    var btnFb = $('btnFeedbackTop');
    if (btnFb) btnFb.addEventListener('click', function () { openFeedback(null); });

    document.querySelectorAll('.tab').forEach(function (b) {
      b.addEventListener('click', function () { goTab(b.dataset.tab); });
    });
    // 초기 상태: 오늘 날짜가 속한 달
    state.calMonth = monthOf(todayStr());
    // 첫 방문에는 프로필을 저장하지 않는다(조건 미설정 상태로 시작).
    if (!lsGet(LS.SETTINGS)) saveSettings();
    render();
    var splashShown = showSplash(false);
    // v8.1: 스플래시가 없거나(이미 본 세션 · 모션 줄이기) 스플래시가 끝난 직후 초간단 1장 온보딩 1회
    if (!splashShown) showOnboardingIfNeeded();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})(typeof window !== 'undefined' ? window : globalThis);
