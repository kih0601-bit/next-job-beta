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
  var EMP_FAMILIES = ['정규직', '무기계약직', '공무직', '기간제', '계약직', '인턴', '전공의'];
  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  // 온보딩(v8.1) — 초간단 1장에서 고른 값으로 내 조건 탭과 같은 profile을 만든다.
  // - 희망 지역: 17개 시·도 중 하나 또는 '상관없음 · 전국'(= region_flexible, 내 조건 탭의 '지역 무관(전국 지원)').
  // - 학력: 내 조건 탭과 같은 EDUS 값만. - 자격증: CERTS(certificates)에 실제로 있는 표준 명칭만(테스트 대조).
  var ONBOARDING_REGION_ALL = 'ALL';
  var ONBOARDING_CERT_CHIPS = ['운전면허', '컴퓨터활용능력1급', '컴퓨터활용능력2급', '한국사능력검정 1급', '전기기능사', '지게차운전기능사'];
  var ONBOARDING_EMPLOYMENT = ['정규직', '무기계약직', '공무직'];
  function onboardingProfile(sel, base) {
    sel = sel || {}; base = base || {};
    var regionAll = sel.region === ONBOARDING_REGION_ALL;
    var region = regionAll ? '서울' : sel.region;
    return {
      presetId: 'custom',
      age: null,                                          // 나이는 묻지 않음 → 연령·정년 제한 미확인(내 조건에서 입력)
      gender: base.gender === '여성' ? '여성' : '남성',     // 137개 표시 단위 전부 성별 무관 → 판정 영향 0
      education: EDUS.indexOf(sel.education) !== -1 ? sel.education : (base.education || '대졸'),
      region: REGION_OPTIONS.indexOf(region) !== -1 ? region : '서울',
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
    if (!sel.region || EDUS.indexOf(sel.education) === -1) return false;
    if (sel.region !== ONBOARDING_REGION_ALL && REGION_OPTIONS.indexOf(sel.region) === -1) return false;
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
      var home = profile.region;
      var flexible = !!profile.region_flexible;
      var matched = flexible || (!!home && regs.some(function (r) { return r.indexOf(home) !== -1; }));
      if (!matched) {
        return _res(REJECT, 'R4: 근무지 ' + '[' + regs.map(function (r) { return "'" + r + "'"; }).join(', ') + '] — 희망지역(' + home + ') 아님', ['R4']);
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
  function buildICS(items, dtstamp) {
    var stamp = dtstamp || (todayStr().replace(/-/g, '') + 'T000000Z');
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//NEXT JOB//Private Beta 2026-12-25//KO',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:NEXT JOB 마감일 (비공개 베타)',
      'X-WR-TIMEZONE:Asia/Seoul'
    ];
    var count = 0;
    for (var i = 0; i < (items || []).length; i++) {
      var it = items[i] || {};
      var ds = String(it.date || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) continue;
      var d = ds.replace(/-/g, '');
      var next = addDaysStr(ds, 1).replace(/-/g, '');
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + String(it.uid || ('evt-' + count + '-' + d)) + '@nextjob.beta');
      lines.push('DTSTAMP:' + stamp);
      lines.push('DTSTART;VALUE=DATE:' + d);
      lines.push('DTEND;VALUE=DATE:' + next);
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
    if (ctx.status) L.push('저장 상태: ' + (ctx.status === 'saved' ? '관심 저장' : ctx.status === 'applied' ? '지원함' : '없음'));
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
    if (!raw || !Array.isArray(raw.cols) || !Array.isArray(raw.jobs)) return { meta: {}, cols: [], jobs: [], parsed: {}, parsedIndex: [] };
    var cols = raw.cols, rows = raw.jobs, out = new Array(rows.length);
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], o = {};
      for (var j = 0; j < cols.length; j++) o[cols[j]] = r[j];
      out[i] = o;
    }
    // v8.7 분리 저장: 판독 상세는 live_jobs.js 에 없다(parsed_index = 청크별 key 목록, 실제 레코드는 지연 로드 청크).
    var parsedIndex = Array.isArray(raw.parsed_index) ? raw.parsed_index : [];
    return { meta: raw.meta || {}, cols: cols, jobs: out, parsed: (raw.parsed && typeof raw.parsed === 'object' && !Array.isArray(raw.parsed)) ? raw.parsed : {}, parsedIndex: parsedIndex };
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
      if (reg !== 'all' && j.reg !== reg) continue;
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

  // =====================================================================
  // v8.7.2 — 면허직 직렬(하위 카테고리) 분류 · 실측 license_fact 데이터 기반 순수 헬퍼
  //   · 내 조건의 '면허직 포함' 토글 아래에서 직렬 칩으로 고른다(1건 이상 있는 직렬만 노출)
  //   · 공고 제목·모집분야·구분 문자열만 사용(외부 요청 0 · 데이터에 없는 직렬을 만들지 않는다)
  // =====================================================================
  var LIC_CAT_ORDER = ['교사', '특수교사', '유치원/보육', '보건/간호', '영양', '사서', '상담', '약사', '사회복지', '의사', '기타 면허'];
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
  function licenseCatOf(j) {
    if (!j) return '';
    var t = licCatText(j), c = licCatContext(j), tc = t + ' ' + c;
    if (tc.indexOf('특수') !== -1) return '특수교사';
    if (t.indexOf('약사') !== -1 || t.indexOf('약무') !== -1 || c.indexOf('약무') !== -1) return '약사';
    if (tc.indexOf('영양') !== -1) return '영양';
    if (tc.indexOf('사서') !== -1) return '사서';
    if (tc.indexOf('상담') !== -1) return '상담';
    if (tc.indexOf('사회복지') !== -1) return '사회복지';
    if (t.indexOf('간호') !== -1 || t.indexOf('보건교사') !== -1 || c.indexOf('보건교사') !== -1 || t.indexOf('보건직') !== -1 || t.indexOf('보건관리') !== -1 || t.indexOf('보건의료') !== -1) return '보건/간호';
    if (licCatHasAny(t, LIC_CAT_DOCTOR_WORDS) || c.indexOf('의사직') !== -1 || c.indexOf('진료과장') !== -1) return '의사';
    if (tc.indexOf('유치원') !== -1 || tc.indexOf('보육') !== -1 || tc.indexOf('에듀케어') !== -1 || tc.indexOf('어린이집') !== -1) return '유치원/보육';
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

  var Core = {
    AVAILABLE: AVAILABLE, CONDITIONAL: CONDITIONAL, REJECT: REJECT, HOLD: HOLD,
    licChoseong: licChoseong, certQueryIsChoseong: certQueryIsChoseong, certSearchList: certSearchList,
    certIsProLike: certIsProLike, cleanCustomCertName: cleanCustomCertName,
    specupCompute: specupCompute,
    LICENSE_GUARD_MESSAGE: LICENSE_GUARD_MESSAGE, EDU_ORDER: EDU_ORDER, EDUS: EDUS,
    REGION_OPTIONS: REGION_OPTIONS, EMP_FAMILIES: EMP_FAMILIES,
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
    fmtNum: fmtNum, decodeLive: decodeLive, liveIsRolling: liveIsRolling, liveDday: liveDday,
    liveCompare: liveCompare, liveFilterJobs: liveFilterJobs, liveCountBy: liveCountBy, liveInterleaveByRule: liveInterleaveByRule,
    LIC_CAT_ORDER: LIC_CAT_ORDER, licenseCatOf: licenseCatOf, licenseCatCounts: licenseCatCounts, licenseCatList: licenseCatList, sanitizeLicenseCats: sanitizeLicenseCats,
    PARSED_FIELD_ORDER: PARSED_FIELD_ORDER, PARSED_STATUS: PARSED_STATUS, parsedFields: parsedFields, parsedSummary: parsedSummary,
    PARSED_CHUNK_VERSION: PARSED_CHUNK_VERSION, PARSED_CHUNK_PREFIX: PARSED_CHUNK_PREFIX,
    parsedChunkFileName: parsedChunkFileName, parsedIndexMap: parsedIndexMap,
    decodeParsedRecord: decodeParsedRecord, decodeParsedChunk: decodeParsedChunk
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
    LICENSE_CATS: 'njbeta.licenseCats.v1'      // v8.7.2 면허직 직렬 선택(다중 · 빈 배열 = 전체)
  };
  function loadLicenseCats() {
    try {
      var raw = lsGet(LS.LICENSE_CATS);
      if (!raw) return [];
      return sanitizeLicenseCats(JSON.parse(raw));
    } catch (e) { return []; }
  }
  function saveLicenseCats() { lsSet(LS.LICENSE_CATS, JSON.stringify(state.licenseCats || [])); }

  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsRemove(k) { try { global.localStorage.removeItem(k); return true; } catch (e) { return false; } }
  function ssGet(k) { try { return global.sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { global.sessionStorage.setItem(k, v); } catch (e) { /* noop */ } }

  function profileFromPreset(p) {
    return {
      presetId: p.id,
      age: p.age, gender: p.gender, education: p.education,
      region: p.region, region_flexible: !!p.region_flexible,
      employment_allowed: (p.employment_allowed || []).slice(),
      licenses: (p.licenses || []).slice(),
      experience_years: p.experience_years || 0,
      disability: p.disability || '없음', veteran: p.veteran || '없음',
      major: p.major || ''
    };
  }
  function presetById(id) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    for (var j = 0; j < PRESETS.length; j++) if (PRESETS[j].id === 'P4') return PRESETS[j];
    return PRESETS[0];
  }
  var SPECIAL_PRESET_ID = 'S1';
  function presetTitle(pr) { return pr.label || (pr.id + ' 예시'); }
  function sanitizeProfile(p) {
    var base = profileFromPreset(presetById('P4'));
    if (!p || typeof p !== 'object') return base;
    var out = {
      presetId: typeof p.presetId === 'string' ? p.presetId : 'custom',
      age: (p.age === null || p.age === undefined || p.age === '') ? null : clampInt(p.age, 15, 80, base.age),
      gender: (p.gender === '여성' || p.gender === '남성') ? p.gender : base.gender,
      education: EDUS.indexOf(p.education) !== -1 ? p.education : base.education,
      region: REGION_OPTIONS.indexOf(p.region) !== -1 ? p.region : base.region,
      region_flexible: !!p.region_flexible,
      employment_allowed: Array.isArray(p.employment_allowed) ? p.employment_allowed.filter(function (x) { return EMP_FAMILIES.indexOf(x) !== -1; }) : base.employment_allowed,
      licenses: Array.isArray(p.licenses) ? p.licenses.filter(function (x) { return typeof x === 'string' && x; }) : base.licenses,
      experience_years: clampInt(p.experience_years, 0, 60, base.experience_years),
      disability: p.disability === '있음' ? '있음' : '없음',
      veteran: p.veteran === '취업지원대상자' ? '취업지원대상자' : '없음',
      major: typeof p.major === 'string' ? p.major : ''
    };
    return out;
  }
  function clampInt(v, lo, hi, fallback) {
    var n = Number(v);
    if (!isFinite(n)) return fallback;
    n = Math.round(n);
    return Math.max(lo, Math.min(hi, n));
  }

  function loadProfileState() {
    var raw = lsGet(LS.PROFILE);
    if (raw) {
      try { return { profile: sanitizeProfile(JSON.parse(raw)), isSet: true }; } catch (e) { /* fallthrough */ }
    }
    return { profile: profileFromPreset(presetById('P4')), isSet: false };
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

  var INITIAL_PROFILE = loadProfileState();
  var state = {
    tab: 'home',
    // v8.5.2 — 조건을 설정한 사용자는 홈 기본 필터를 '지원 가능'으로 시작한다(조건 미설정이면 전체).
    filter: INITIAL_PROFILE.isSet ? 'avail' : 'all',
    sortMode: null,               // null → 조건 설정 시 '지원 가능 우선', 조건 미설정 시 '최신 공고순'
    plannerTab: 'mine',           // 'mine' = 내 일정(관심·지원만) | 'all' = 전체 마감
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
    homeTrack: (lsGet(LS.LICENSE_FACT) === '1' || lsGet(LS.PRO_LICENSE) === '1') ? 'license' : 'general',   // 'general' | 'license' (토글 ON일 때만 홈 탭)
    licenseCats: loadLicenseCats(),   // v8.7.2 — 면허직 직렬 선택(다중 · 빈 배열 = 전체 면허직)
    liveG: { q: '', src: 'all', reg: 'all', dday: 'all', limit: LIVE_PAGE_SIZE },
    liveL: { q: '', src: 'all', reg: 'all', dday: 'all', rule: 'all', limit: LIVE_PAGE_SIZE },
    settings: loadSettings(),
    statuses: loadStatuses(),
    verdicts: {},
    certQuery: '',
    openSpecup: {},   // 스펙업 추천 '열리는 공고 보기' 펼침 상태
    feedback: null,     // { key: unitKey|null, memo: string, screenLabel: string }
    infoOpen: false
  };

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
    state.profile = profileFromPreset(presetById('P4'));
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
    var reg = p.region_flexible ? '지역 무관' : p.region;
    return ageLabel(p) + ' ' + p.gender + ' · ' + p.education + ' · ' + reg + ' · 경력 ' + (p.experience_years || 0) + '년 · 허용 고용형태 ' + emp + ' · 자격증 ' + lic
      + (p.disability === '있음' ? ' · 장애 있음' : '') + (p.veteran === '취업지원대상자' ? ' · 취업지원대상자' : '');
  }
  function profileSummaryShort(p) {
    var reg = p.region_flexible ? '지역 무관' : p.region;
    return ageLabel(p) + ' ' + p.gender + ' · ' + reg + ' · ' + ((p.employment_allowed || []).join('/') || '고용형태 없음');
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
    return verdictTone(v.status) === filter;
  }

  function countsForShown() {
    // c.total·c.pro 는 표시 중인 전체(전문면허 포함), avail/cond/reject/hold 는 판정 대상(전문면허 제외)만 센다.
    var c = { avail: 0, cond: 0, reject: 0, hold: 0, saved: 0, total: 0, pro: 0, judged: 0 };
    for (var i = 0; i < UNITS.length; i++) {
      var u = UNITS[i].unit;
      if (!isUnitShown(u)) continue;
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
    var key = JSON.stringify([p.age, p.gender, p.education, p.region, !!p.region_flexible, p.employment_allowed, p.licenses, p.experience_years, p.disability, p.veteran, p.major, Object.keys(state.openExcludedLocal).sort()]);
    if (specupMemo.key === key && specupMemo.res) return specupMemo.res;
    var res = specupCompute(UNITS.map(function (r) { return r.unit; }), CERTS, p, { isShown: specupVisible });
    specupMemo.key = key;
    specupMemo.res = res;
    return res;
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
        h.push('<div class="sp-unit"><span class="u-org">' + esc(x.org) + '</span><span class="u-name">' + esc(x.unitName) + '</span>'
          + '<span class="badge st-' + verdictTone(x.status) + '">' + esc(verdictShort(x.status)) + '</span>' + ddayHtml(x.deadline, today) + '</div>');
      });
      if (!rows.length) h.push('<div class="sp-unit none">열리는 모집단위를 찾지 못했어요</div>');
      h.push('</div>');
    }
    h.push('</div>');
    return h.join('');
  }
  function specupHintText() { return '내 조건을 설정하면 따면 유리한 자격증을 찾아드려요'; }
  function specupSectionHtml(today) {
    var h = [];
    h.push('<div class="sec specup-sec" id="specupSec"><h2>스펙업 추천 <small>자격증 1개 추가 → 새로 지원 가능해지는 단위</small></h2><div class="sec-body">');
    if (!state.profileSet) {
      h.push('<div class="specup-empty">' + esc(specupHintText()) + '.</div>');
      h.push('</div></div>');
      return h.join('');
    }
    var res = specupResult();
    if (!res.items.length) {
      h.push('<div class="specup-empty" id="specupEmpty">현재 스냅샷(' + esc(META.counts.postings) + '공고)에서는 자격증 1개 추가로 새로 열리는 단위가 없어요.</div>');
    } else {
      h.push('<div class="specup-list">');
      res.items.slice(0, SPECUP_LIMIT).forEach(function (it) { h.push(specupRowHtml(it, today)); });
      h.push('</div>');
    }
    var shownTotal = countsForShown().judged;
    h.push('<div class="specup-foot">2026-12-25 스냅샷 ' + esc(META.counts.postings) + '공고 · 현재 판정 대상 ' + shownTotal + '단위 기준 즉석 계산 · 전문면허 자격증·전문면허직 ' + esc(META.counts.pro_license_units) + '·면허 확인 필요 ' + esc(META.counts.check_required_units) + '단위는 스펙업 추천에서 제외'
      + (res.total > SPECUP_LIMIT ? ' · 상위 ' + SPECUP_LIMIT + '개 표시(총 ' + res.total + '개)' : '') + '</div>');
    h.push('</div></div>');
    return h.join('');
  }
  function specupSheetHtml(name) {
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
    h.push('<img class="spc-emblem" src="specup-emblem.png?v=8.7.2" alt="SPEC UP" width="96" height="64" draggable="false">');
    h.push('<div class="spc-copy"><p class="spc-title">자격증 1개 더 따면</p><p class="spc-sub">바로 열리는 공고가 더 생겨요</p></div>');
    h.push('<span class="spc-base">' + esc(postings) + '공고 기준</span>');
    h.push('</div>');
    h.push('<div class="spc-div" aria-hidden="true"></div>');
    return h.join('');
  }
  function specupHeroHtml() {
    var postings = META.counts.postings;
    var h = [];
    if (!state.profileSet) {
      // ① 조건 미설정(먼저 둘러보기 후) — v8.5: 홈 대청소 · 컴팩트 한 줄 SPEC UP 스트립(가짜 숫자 0 · 공고 목록이 첫 화면 위로)
      h.push('<button type="button" class="specup-slim" id="specupHero" data-action="goto-profile" aria-label="SPEC UP · 내 조건을 입력하고 열리는 공고 찾아보기">');
      h.push('<img class="sps-emblem" src="specup-emblem.png?v=8.7.2" alt="SPEC UP" width="34" height="23" draggable="false">');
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
    var chips = res.items.slice(0, 3);
    h.push('<section class="specup-card specup-card-matched" id="specupHero" aria-label="스펙업">');
    h.push(specupHeroTopHtml(postings));
    h.push('<div class="spc-chips" role="group" aria-label="스펙업 후보 자격증">');
    chips.forEach(function (it) {
      h.push('<button type="button" class="spc-chip" data-action="specup-open" data-name="' + esc(it.name) + '" aria-label="' + esc(it.name) + ' +' + it.count + '곳 열리는 공고 보기">'
        + '<span class="spc-chip-label">' + esc(specupChipLabel(it.name)) + '</span>'
        + '<span class="spc-chip-count">+' + it.count + '곳</span>'
        + '<span class="spc-chip-arrow" aria-hidden="true">›</span></button>');
    });
    h.push('</div>');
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
    state.homeTrack = on ? 'license' : 'general';
    if (!on && state.filter === 'pro') state.filter = 'all';
    render();
  }
  function liveBannerText(shortMode) {
    // 토글 OFF: license_fact(611)는 숫자·문구까지 노출하지 않는다.
    if (state.showLicenseFact) {
      return '실시간 공식 <b>' + fmtNum(LIVE_N.total) + '건</b> · 일반 ' + fmtNum(LIVE_N.general) + ' · 교사·면허직 ' + fmtNum(LIVE_N.license) + ' · ' + esc(LIVE_N.snapshot);
    }
    if (shortMode) return '실시간 공식 <b>' + fmtNum(LIVE_N.general) + '건</b> · 12-28 06:09';
    return '실시간 공식 공고 <b>' + fmtNum(LIVE_N.general) + '건</b> · ' + esc(LIVE_N.snapshot);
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
  function liveCardHtml(j, today) {
    // 팩트 전용 카드 — 판정 배지·가능/불가 없음. 기관·공고명·지역·고용형태·모집분야/구분·마감·출처 배지·원문 직링크.
    var dd = liveDday(j, today);
    var dcls = 'dday' + (dd.rolling ? ' far' : (dd.tone === 'soon' ? ' soon' : dd.tone === 'today' ? ' today' : dd.tone === 'past' ? ' past' : ''));
    var srcName = LIVE_SOURCES[j.src] || j.src;
    var h = [];
    h.push('<article class="lcard" data-lid="' + esc(j.id) + '" data-src="' + esc(j.src) + '" data-reg="' + esc(j.reg) + '" data-track="' + esc(j.track) + '" data-rule="' + esc(j.rule) + '"' + (j.track === 'license_fact' ? ' data-lcat="' + esc(licenseCatOf(j)) + '"' : '') + '>');
    h.push('<div class="lc-top">' + orgMarkHtml(j.org, 'xs')
      + '<div class="lc-titles"><span class="lc-org">' + esc(j.org || '기관 미상') + '</span><h3 class="lc-title">' + esc(j.title || '(제목 없음)') + '</h3></div>'
      + '<span class="src-badge src-' + esc(j.src) + '" title="' + esc(srcName) + '">' + esc(srcName) + '</span></div>');
    h.push('<div class="lc-meta">');
    h.push('<span class="lc-mi"><i>지역</i>' + esc(j.reg || '—') + '</span>');
    h.push('<span class="lc-mi"><i>고용형태</i>' + esc(j.emp || '—') + '</span>');
    if (j.cat) h.push('<span class="lc-mi"><i>구분</i>' + esc(truncateKo(j.cat, 44)) + '</span>');
    if (j.job) h.push('<span class="lc-mi"><i>모집분야</i>' + esc(truncateKo(j.job, 30)) + '</span>');
    if (j.track === 'license_fact') h.push('<span class="lc-mi"><i>트랙</i>' + esc(LIVE_RULES[j.rule] || j.rule) + '</span>');
    h.push('</div>');
    if (hasParsedDetail(j.id)) {
      // v8.7 — 첨부 공고문 판독 완료 공고: 배지 + 판독 결과 모달 버튼 (카드에는 확정값을 새로 쓰지 않는다)
      h.push('<div class="lc-parsed"><span class="lc-pbadge">원문 판독 완료</span>'
        + '<button type="button" class="lc-pbtn" data-action="open-parsed" data-lid="' + esc(j.id) + '" aria-label="원문 판독 결과 보기">판독 결과 보기</button></div>');
    }
    h.push('<div class="lc-bot"><span class="lc-dl">' + (dd.rolling ? '상시 모집' : '마감 ' + esc(fmtDateKo(j.deadline))) + ' <span class="' + dcls + '">' + esc(dd.label) + '</span></span>');
    if (j.pay) h.push('<span class="lc-pay">급여 ' + esc(j.pay) + '</span>');
    h.push('<span class="lc-fact">공고 목록 · 원문 확인</span>');
    h.push('<a class="lc-link" href="' + esc(j.url) + '" target="_blank" rel="noopener noreferrer" aria-label="원문 공고로 이동">원문 공고 ↗</a>');
    h.push('</div></article>');
    return h.join('');
  }
  function liveListWrapHtml(track) {
    var today = todayStr();
    var st = liveTrackState(track);
    var pool = liveTrackPool(track);
    var isLic = track === 'license';
    var cats = isLic ? (state.licenseCats || []) : [];
    var filtered = liveFilterJobs(pool, {
      track: isLic ? 'license_fact' : 'general',
      rule: isLic ? (st.rule || 'all') : 'default',
      src: st.src, reg: st.reg, dday: st.dday, q: st.q, today: today,
      cats: cats   // v8.7.2 — 내 조건에서 고른 면허직 직렬(빈 배열 = 전체)
    });
    var total = filtered.length;
    var shown = filtered.slice(0, st.limit);
    var idp = isLic ? 'L' : 'G';
    var hasFilter = !!(st.q || st.src !== 'all' || st.reg !== 'all' || st.dday !== 'all' || (isLic && (st.rule !== 'all' || cats.length > 0)));
    var h = [];
    h.push('<div class="live-meta"><span><b id="live' + idp + 'Shown">' + fmtNum(total) + '</b>건 · 마감 임박순'
      + (st.q ? ' · 검색어 “' + esc(st.q) + '”' : '')
      + (isLic && cats.length ? ' · 직렬 ' + esc(cats.join('·')) : '')
      + (shown.length < total ? ' · ' + fmtNum(shown.length) + '건 표시' : '') + '</span>'
      + (hasFilter ? '<button type="button" class="link-btn" data-action="live-reset" data-track="' + track + '">필터 초기화</button>' : '')
      + '</div>');
    if (!shown.length) {
      h.push('<div class="live-empty"><b>조건에 맞는 공고가 없어요</b>'
        + '<span>' + (hasFilter ? '검색어·출처·지역·마감' + (isLic && cats.length ? '·직렬' : '') + ' 필터를 바꾸거나 필터 초기화를 눌러 주세요.' : '표시할 공고가 없어요.') + '</span>'
        + (hasFilter ? '<button type="button" class="link-btn" data-action="live-reset" data-track="' + track + '">필터 초기화</button>' : '') + '</div>');
    } else {
      h.push('<div class="live-cards" id="live' + idp + 'Cards">');
      for (var i = 0; i < shown.length; i++) h.push(liveCardHtml(shown[i], today));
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
    var pool = liveTrackPool(track);
    var idp = track === 'license' ? 'L' : 'G';
    var srcCount = liveCountBy(pool, function (j) { return j.src; });
    var regCount = liveCountBy(pool, function (j) { return j.reg; });
    var h = [];
    h.push('<div class="live-filters" id="liveFilters' + idp + '">');
    h.push('<div class="lf-top"><input class="lf-q" id="live' + idp + 'Q" type="search" autocomplete="off" placeholder="공고명·기관 검색" value="' + esc(st.q) + '" data-live-input="' + track + '" aria-label="실시간 공고 검색"></div>');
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
  function renderLiveGeneralSection(today) {
    var h = [];
    h.push('<section class="live-sec" id="liveGeneralSec" aria-label="실시간 공식 목록 일반">');
    h.push('<div class="live-head">');
    h.push('<div class="live-hrow"><h2 class="live-h">실시간 공식 목록 · 일반 <span class="live-count" id="liveGTotal">' + fmtNum(LIVE_N.general) + '건</span></h2></div>');
    var pgN = 0, restN = 0;
    for (var pk in LIVE_PARSED_CHUNK_OF) { if (Object.prototype.hasOwnProperty.call(LIVE_PARSED_CHUNK_OF, pk) && LIVE_BY_ID[pk] && LIVE_BY_ID[pk].track === 'general') pgN++; }
    restN = Math.max(0, LIVE_N.general - pgN);
    var subTail = pgN > 0
      ? '(대구·경북 ' + fmtNum(pgN) + '건 첨부 공고문 판독 완료 · 나머지 ' + fmtNum(restN) + '건은 판독 전)'
      : '(첨부 공고문 판독 전)';
    h.push('<div class="live-sub">공공데이터포털 공식 OpenAPI 4종 · ' + esc(LIVE_N.snapshot) + ' · <b>공고 목록 · 원문 확인</b> ' + subTail + '</div>');
    if (pgN > 0) {
      h.push('<div class="live-honest">위 원문 판정 43공고와는 별개로 공식 API에서 수집한 활성 공고 목록이에요. 대구·경북 일반 ' + fmtNum(pgN) + '건은 첨부 공고문까지 판독해 요건을 정리했어요(합격·지원 판정은 하지 않아요). 나머지 ' + fmtNum(restN) + '건은 첨부 공고문 판독 전이라 판정 없이 공고 정보만 보여 드려요.</div>');
      h.push('<div class="live-parsed-note" id="liveParsedNote"><span class="lc-pbadge">원문 판독 완료</span> 배지가 붙은 공고는 모집분야·인원·급여·근거 문장을 <b>판독 결과 보기</b>에서 바로 볼 수 있어요. 공고문에서 확인되지 않은 항목은 <b>원문 확인 필요</b>로 표시돼요.</div>');
    } else {
      h.push('<div class="live-honest">위 원문 판정 43공고와는 별개로 공식 API에서 수집한 활성 공고 목록이에요. 첨부 공고문은 아직 판독하지 않아 판정 없이 공고 정보만 보여 드려요.</div>');
    }
    h.push('</div>');
    h.push(renderLiveFilters('general'));
    h.push('<div id="liveGListWrap">' + liveListWrapHtml('general') + '</div>');
    h.push('<div class="live-foot">실시간 공식 목록 · 일반 ' + fmtNum(LIVE_N.general) + '건 — '
      + (pgN > 0 ? '대구·경북 ' + fmtNum(pgN) + '건 첨부 공고문 판독 완료 · 나머지 ' + fmtNum(restN) + '건 판독 전 · ' : '첨부 공고문 판독 전 · ')
      + '판정 없음 · 외부 요청 없음</div>');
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
  function renderLicenseFactTab(today) {
    // 교사·면허직 팩트 전용 탭 — 임의 판정 0 · 깔끔한 팩트 카드만
    var h = [];
    h.push('<section class="live-sec live-license" id="liveLicenseSec" aria-label="교사·면허직 팩트 모아보기">');
    h.push('<div class="live-head">');
    h.push('<div class="live-hrow"><h2 class="live-h">교사·면허직 <small>팩트 모아보기</small></h2><span class="live-count" id="liveLTotal">' + fmtNum(LIVE_N.license) + '건</span></div>');
    h.push('<div class="live-sub">교사 <b id="liveLTeacherN">' + fmtNum(LIVE_N.teacher) + '</b> · 전문면허직 <b id="liveLProN">' + fmtNum(LIVE_N.pro) + '</b> · 공공데이터포털 공식 OpenAPI 4종 · ' + esc(LIVE_N.snapshot) + '</div>');
    h.push('<div class="live-honest">임의 판정 없이 <b>공고 정보만</b> 보여 드려요 — 첨부 공고문은 아직 판독하지 않았어요. 자격 요건은 원문 공고에서 확인하세요.</div>');
    // v8.7.2 — 내 조건에서 고른 면허직 직렬이 있으면 이 탭의 목록에 적용된 상태를 보여 주고, 여기서 해제할 수 있다
    if ((state.licenseCats || []).length) {
      h.push('<div class="lic-active" id="liveLCatActive">내 조건 직렬 선택: <b>' + esc(state.licenseCats.join(' · ')) + '</b>'
        + ' <button type="button" class="link-btn" data-action="license-cat-clear">직렬 선택 해제</button></div>');
    }
    h.push('</div>');
    h.push(renderLicenseRuleChips());
    h.push(renderLiveFilters('license'));
    h.push('<div id="liveLListWrap">' + liveListWrapHtml('license') + '</div>');
    h.push('<div class="live-foot">교사·면허직 ' + fmtNum(LIVE_N.license) + '건 — 첨부 공고문 판독 전 목록 · 임의 판정 없음 · 외부 요청 없음'
      + ((state.licenseCats || []).length ? ' · 내 조건 직렬 ' + esc(state.licenseCats.join('·')) + '만 표시' : '') + '</div>');
    h.push('</section>');
    return h.join('');
  }
  function renderFootNote() {
    var scope = state.showLicenseFact
      ? '공식 OpenAPI 4종(잡알리오 433 · 나라일터 414 · 클린아이 310 · 서울교육일자리포털 426) 실시간 ' + fmtNum(LIVE_N.total) + '건(일반 ' + fmtNum(LIVE_N.general) + ' · 교사·면허직 ' + fmtNum(LIVE_N.license) + ')'
      : '공공데이터포털 공식 OpenAPI 4종(잡알리오 · 나라일터 · 클린아이 · 서울교육일자리포털) 실시간 일반 공고 ' + fmtNum(LIVE_N.general) + '건';
    return '<div class="foot-note">NEXT JOB 비공개 베타 · 판정 2026-12-25 스냅샷 · 실시간 목록 2026-12-28 06:09 · 저장은 이 브라우저에만'
      + '<br><span class="scope-line">수집 범위: ' + scope + ' + 판정 스냅샷 잡알리오 43공고 · 나라일터 교육청·학교 50건 · 시·도 교육청 자체 게시판(17곳)·시·군·구 지자체·보건소 자체 공고는 아직 미포함(실시간 수집 확대 예정) '
      + '<button type="button" class="link-btn" data-action="open-info">기준 보기</button></span></div>';
  }

  // ---------- 홈 ----------
  function renderHome() {
    var el = $('screen-home');
    var today = todayStr();
    var isSet = state.profileSet;
    var c = countsForShown();
    var h = [];

    // v8.5 — 홈 대청소: '전문면허직 포함' 토글 카드는 내 조건 탭('전문면허직 공고 보기')으로 이동했다.
    h.push('<div class="home-meta"><span>2026-12-25 스냅샷</span><span class="hm-dot">·</span><button type="button" data-action="open-info">기준 보기 ↗</button></div>');

    // v8.6 — 실시간 공식 목록 배너 · 교사·면허직 포함 토글 ON 일 때만 홈 트랙 탭(일반 | 교사·면허직)
    if (state.showLicenseFact) {
      h.push(renderLiveBanner(false));
      h.push(renderTrackTabs());
    }

    // v8.6 — 토글 ON 의 '교사·면허직' 탭: 팩트 전용 화면(판정·스펙업·43공고 판정 목록 숨김)
    if (state.showLicenseFact && state.homeTrack === 'license') {
      h.push(renderLicenseFactTab(today));
      h.push(renderFootNote());
      el.innerHTML = h.join('');
      return;
    }

    var proN = META.counts.pro_license_units;
    if (state.showProLicense) {
      h.push('<div class="pro-on-note" id="proOnNote">전문면허직 ' + esc(proN) + '단위는 지원 가능/불가를 임의 판정하지 않고 <b>' + esc(PRO_DASH) + '</b> 표시로만 보여 드려요. <b>' + esc(PRO_DASH_NOTE) + '</b> — 공고 카드 안 ‘' + esc(PRO_LINK_LABEL) + '’ 링크에서 원문을 확인해 주세요.</div>');
    }

    var filters = [
      { k: 'all', label: '전체', n: c.total },
      { k: 'avail', label: '지원 가능', n: c.avail },
      { k: 'cond', label: '조건부', n: c.cond },
      { k: 'reject', label: '지원 불가', n: c.reject },
      { k: 'hold', label: '보류', n: c.hold }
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
      [['avail', '지원 가능', c.avail], ['cond', '조건부', c.cond], ['reject', '불가', c.reject], ['hold', '보류', c.hold]].forEach(function (x) {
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

    // 게시글 목록
    var list = [];
    for (var i = 0; i < POSTINGS.length; i++) {
      var p = POSTINGS[i];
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

    if (!list.length) {
      if (isSet && state.filter === 'avail') {
        // v8.5.2 — 조건 설정 후 기본 '지원 가능' 필터가 0건일 때: 조건부·전체·조건 바꾸기 3개 선택지를 깔끔하게
        h.push('<div class="empty empty-avail"><b>현재 조건에 맞는 지원 가능 공고가 없어요</b>'
          + '<span class="empty-sub">조건을 넓히거나 조건부·전체 공고를 확인해 보세요.</span>'
          + '<div class="empty-actions">'
          + '<button type="button" class="empty-btn" data-action="set-filter" data-filter="cond">조건부 보기</button>'
          + '<button type="button" class="empty-btn" data-action="set-filter" data-filter="all">전체 보기</button>'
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

    // v8.6 — 실시간 공식 목록(일반 972건): 공식 OpenAPI 4종 · 공고 목록(원문 확인) · 필터·더 보기(25건씩)
    h.push(renderLiveGeneralSection(today));

    // v8.2 — 수집 범위 투명 표시(형님 피드백: 누락 오인 방지): 홈 하단 작은 1줄 + '기준 보기' 시트에 포함/미포함
    h.push(renderFootNote());
    el.innerHTML = h.join('');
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
    var kuText = ku ? (ku.name + (visibleUnits.length > 1 ? ' 외 ' + (visibleUnits.length - 1) + '개 단위' : '')) : '';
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
    if (kuText) h.push('<span class="pkey">' + esc(kuText) + '</span>');
    h.push('<span class="ptitle">' + esc(p.title) + '</span>');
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
          + (hiddenPro ? ' 내 조건 맨 위의 ‘면허직 포함’을 켜면 전문면허직을 함께 볼 수 있어요.' : ' 공고 카드의 ‘제외 단위 보기’로 열어 볼 수 있어요.') + '</span>'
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
        h.push('<div class="ev-name"><span>' + esc(u.name) + '</span>' + (v ? badgeHtml(v.status) : '') + '</div>');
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
    h.push('<span class="uname">' + esc(u.name) + '</span>');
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
    h.push('<span class="uname">' + esc(u.name) + '</span>');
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
    h.push('<h1 class="d-title">' + esc(u.name) + '</h1>');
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
    h.push('<button type="button" class="act-btn' + (st === 'applied' ? ' applied' : '') + '" data-action="toggle-apply" data-key="' + esc(u.key) + '">' + (st === 'applied' ? '✓ 지원함 표시됨' : '지원함으로 표시') + '</button>');
    h.push('<button type="button" class="act-btn" data-action="ics-one" data-key="' + esc(u.key) + '">폰 캘린더에 추가</button>');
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
        + '기본 목록에서는 숨겨지며, 내 조건 맨 위의 “면허직 포함” 토글을 켜면 함께 볼 수 있습니다.</div></div></div>');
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

  // ---------- 플래너 (내 일정 · 전체 마감) ----------
  function monthOf(dateStr) { return String(dateStr || '').slice(0, 7); }

  function plannerSpOn() { return state.profileSet && specialSelectedCerts(state.profile).length > 0; }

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

  function buildPlannerIndex() {
    var spOn = plannerSpOn();
    var map = {};
    function slot(ds) { if (!map[ds]) map[ds] = { posts: [], nara: [], naraMatch: [] }; return map[ds]; }
    POSTINGS.forEach(function (p) {
      if (!p.deadline.date) return;
      var s = slot(p.deadline.date);
      s.posts.push({ kind: 'posting', p: p, info: postingCalInfo(p) });
    });
    if (spOn) {
      SP_POSTINGS.forEach(function (p) {
        if (!p.deadline) return;
        var it = { kind: 'nara', p: p, match: naraIsMatch(p) };
        var s = slot(p.deadline);
        s.nara.push(it);
        if (it.match) s.naraMatch.push(it);
      });
    }
    return { spOn: spOn, map: map };
  }

  function plannerDayMarks(entry, ds, today) {
    if (!entry) return { n: 0, dots: [], nara: false };
    var n = entry.posts.length + entry.nara.length;
    if (!n) return { n: 0, dots: [], nara: false };
    var dots = [];
    var anySaved = entry.posts.some(function (x) { return x.info.my > 0; });
    if (anySaved) dots.push('saved');
    if (ds < today) {
      dots.push('other');
    } else {
      if (entry.posts.some(function (x) { return x.info.counts.avail > 0; })) dots.push('avail');
      if (entry.posts.some(function (x) { return x.info.counts.cond > 0; })) dots.push('cond');
      if (entry.naraMatch.length) dots.push('nara-match');
      if (entry.nara.length > entry.naraMatch.length) dots.push('nara-other');
      if (entry.posts.some(function (x) { return !x.info.my && !x.info.counts.avail && !x.info.counts.cond; })) dots.push('other');
    }
    if (!dots.length) dots.push('other');
    return { n: n, dots: dots.slice(0, 5), nara: entry.nara.length > 0 };
  }

  function plannerSortPosts(arr) {
    var rank = { avail: 0, cond: 1, hold: 2, reject: 3 };
    return arr.slice().sort(function (a, b) {
      var ma = a.info.my ? 0 : 1, mb = b.info.my ? 0 : 1;
      if (ma !== mb) return ma - mb;
      var ra = a.info.best ? rank[a.info.best.tone] : 4, rb = b.info.best ? rank[b.info.best.tone] : 4;
      if (ra !== rb) return ra - rb;
      return a.p.id < b.p.id ? -1 : 1;
    });
  }

  function plannerBestBadge(best) {
    if (!state.profileSet || !best) return '';
    var txt = best.tone === 'avail' ? '✓ 지원 가능 ' + best.n : best.tone === 'cond' ? '조건부 ' + best.n : best.tone === 'hold' ? '보류 ' + best.n : '지원 불가 ' + best.n;
    return '<span class="badge st-' + best.tone + '">' + esc(txt) + '</span>';
  }

  function plannerPostingCard(x, today) {
    var p = x.p, info = x.info;
    var h = [];
    h.push('<article class="day-item' + (info.my ? ' has-my' : '') + '" data-pid="' + esc(p.id) + '">');
    h.push(orgMarkHtml(p.org));
    h.push('<div class="di-body">');
    h.push('<div class="di-top"><span class="di-org">' + esc(p.org) + '</span><span class="di-flags">' + ddayHtml(p.deadline.date, today) + plannerBestBadge(info.best) + '</span></div>');
    if (info.ku) h.push('<div class="di-key">' + esc(info.ku.name) + (info.shown.length > 1 ? ' <small>외 ' + (info.shown.length - 1) + '개 단위</small>' : '') + '</div>');
    else h.push('<div class="di-key">' + esc(p.title) + '</div>');
    h.push('<div class="di-meta">');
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
    else h.push('<span class="di-counts">모집단위 ' + info.counts.shown + '</span>');
    h.push('</div>');
    h.push('<div class="di-actions">');
    h.push('<a class="di-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>');
    h.push('<button type="button" class="di-ics" data-action="ics-posting" data-pid="' + esc(p.id) + '">캘린더 추가</button>');
    h.push('<button type="button" class="di-open" data-action="cal-open" data-pid="' + esc(p.id) + '">공고 보기</button>');
    h.push('</div></div></article>');
    return h.join('');
  }

  function plannerNaraCard(it, today) {
    var p = it.p;
    var h = [];
    h.push('<article class="day-item nara-item' + (it.match ? ' is-match' : '') + '" data-nid="' + esc(p.id) + '">');
    h.push(orgMarkHtml(p.org));
    h.push('<div class="di-body">');
    h.push('<div class="di-top"><span class="di-org">' + esc(p.org) + '</span><span class="di-flags">' + (it.match ? '<span class="nbadge-match">목록 매칭</span>' : '') + ddayHtml(p.deadline, today) + '</span></div>');
    h.push('<div class="di-key">' + esc(p.job) + ' <small>' + esc(p.level) + ' · ' + esc(p.region) + '</small></div>');
    h.push('<div class="di-title">' + esc(p.title) + '</div>');
    if ((p.subjects || []).length) {
      h.push('<div class="di-subjs">' + p.subjects.slice(0, 6).map(function (s) { return '<span class="ntag subj">' + esc(s) + '</span>'; }).join('') + '</div>');
    }
    h.push('<div class="di-meta"><span class="di-when">목록 매칭 · 판정 없음(원문 확인)</span></div>');
    h.push('<div class="di-actions"><a class="di-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>'
      + '<button type="button" class="di-ics" data-action="ics-nara" data-nid="' + esc(p.id) + '">캘린더 추가</button></div>');
    h.push('</div></article>');
    return h.join('');
  }

  function renderPlannerDayPanel(idx, sel, today) {
    var entry = idx.map[sel];
    var parts = sel.split('-');
    var md = Number(parts[1]) + '.' + parts[2];
    var total = entry ? entry.posts.length + entry.nara.length : 0;
    var h = [];
    h.push('<section class="day-panel" data-date="' + esc(sel) + '" aria-label="선택한 날짜 일정">');
    h.push('<div class="day-head"><div class="day-title"><b>' + md + '</b><span class="day-dow">' + weekdayKo(sel) + '요일</span>'
      + (sel === today ? '<span class="day-today">오늘</span>' : '') + ddayHtml(sel, today) + '</div>'
      + '<span class="day-total">' + total + '건</span></div>');
    if (!total) {
      h.push('<div class="day-none">이 날은 예정된 마감·일정이 없어요.</div>');
      h.push('</section>');
      return h.join('');
    }
    if (entry.posts.length) {
      h.push('<div class="day-sec"><b>공공기관 공고 마감</b><span>' + entry.posts.length + '건</span></div>');
      h.push('<div class="day-items">');
      plannerSortPosts(entry.posts).forEach(function (x) { h.push(plannerPostingCard(x, today)); });
      h.push('</div>');
    }
    if (entry.nara.length) {
      h.push('<div class="day-sec"><b>교육청·학교 공고</b><span>' + entry.nara.length + '건 · 목록 매칭 ' + entry.naraMatch.length + '건</span></div>');
      h.push('<div class="day-items">');
      entry.naraMatch.concat(entry.nara.filter(function (x) { return !x.match; })).forEach(function (it) { h.push(plannerNaraCard(it, today)); });
      h.push('</div>');
    }
    h.push('</section>');
    return h.join('');
  }

  function plannerTimelinePosting(x, today) {
    var p = x.p, info = x.info;
    var sub = (info.ku ? info.ku.name : p.title) + (info.shown.length > 1 ? ' 외 ' + (info.shown.length - 1) + '개' : '');
    return '<button type="button" class="tl-item" data-action="cal-open" data-pid="' + esc(p.id) + '">'
      + orgMarkHtml(p.org, 'xs')
      + '<span class="tl-main"><span class="tl-org">' + esc(p.org) + '</span><span class="tl-sub">' + esc(sub) + '</span></span>'
      + '<span class="tl-right">' + (info.my ? '<span class="tag-my">★ 관심' + (info.my > 1 ? ' ' + info.my : '') + '</span>' : '')
      + (state.profileSet && info.best ? '<span class="badge st-' + info.best.tone + '">' + esc(verdictShort(info.best.status)) + '</span>' : '')
      + '</span></button>';
  }

  function plannerTimelineNara(item) {
    var p = item.p;
    return '<a class="tl-item tl-nara" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">'
      + orgMarkHtml(p.org, 'xs')
      + '<span class="tl-main"><span class="tl-org">' + esc(p.org) + '</span><span class="tl-sub">' + esc(p.job) + ' · ' + esc(truncateKo(p.title, 30)) + '</span></span>'
      + '<span class="tl-right"><span class="nbadge-match sm">매칭</span></span></a>';
  }

  function renderPlannerTimeline(idx, today) {
    var groups = {};
    function add(ds, kind, x) { (groups[ds] = groups[ds] || []).push({ kind: kind, x: x }); }
    POSTINGS.forEach(function (p) {
      if (!p.deadline.date || p.deadline.date < today) return;
      add(p.deadline.date, 'posting', { p: p, info: postingCalInfo(p) });
    });
    var naraN = 0;
    if (idx.spOn) {
      SP_POSTINGS.forEach(function (p) {
        if (!p.deadline || p.deadline < today || !naraIsMatch(p)) return;
        add(p.deadline, 'nara', { p: p, match: true });
        naraN++;
      });
    }
    var dates = Object.keys(groups).sort();
    var total = 0;
    dates.forEach(function (ds) { total += groups[ds].length; });

    var h = [];
    h.push('<section class="tl" aria-label="다가오는 일정">');
    h.push('<div class="tl-head"><h2>다가오는 일정</h2><span>' + (total ? '오늘부터 ' + total + '건' : '') + '</span></div>');
    if (!total) {
      h.push('<div class="tl-empty">오늘 이후 예정된 마감·일정이 없습니다.</div>');
      h.push('</section>');
      return h.join('');
    }
    h.push('<ol class="tl-list">');
    dates.forEach(function (ds) {
      var dd = ddayInfo(ds, today);
      var gp = ds.split('-');
      var items = groups[ds];
      var posts = items.filter(function (x) { return x.kind === 'posting'; });
      var naras = items.filter(function (x) { return x.kind === 'nara'; });
      h.push('<li class="tl-group t-' + dd.tone + '" data-date="' + esc(ds) + '">');
      h.push('<div class="tl-ghead"><span class="tl-date">' + Number(gp[1]) + '.' + gp[2] + ' <small>(' + weekdayKo(ds) + ')</small></span>' + ddayHtml(ds, today) + '<span class="tl-gcount">' + items.length + '건</span></div>');
      h.push('<div class="tl-items">');
      posts.sort(function (a, b) {
        var ma = a.x.info.my ? 0 : 1, mb = b.x.info.my ? 0 : 1;
        if (ma !== mb) return ma - mb;
        return a.x.p.id < b.x.p.id ? -1 : 1;
      }).forEach(function (x) { h.push(plannerTimelinePosting(x.x, today)); });
      naras.forEach(function (x) { h.push(plannerTimelineNara(x.x)); });
      h.push('</div></li>');
    });
    h.push('</ol>');
    if (naraN) h.push('<div class="tl-foot">교육청·학교 공고는 자격 키워드 일치(목록 매칭) ' + naraN + '건만 타임라인에 표시 · 판정 없음(원문 확인)</div>');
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
      var cls = 'cal-cell' + (wd === 0 ? ' sun' : wd === 6 ? ' sat' : '') + (marks.n ? ' has' : '') + (ds === today ? ' today' : '') + (sel === ds ? ' sel' : '') + (ds < today ? ' past' : '') + (marks.nara ? ' has-nara' : '');
      var mk = '';
      if (marks.n) {
        mk = '<span class="cal-mk"><span class="cdot-row">' + marks.dots.map(function (c) { return '<i class="cdot ' + c + '"></i>'; }).join('') + '</span>'
          + '<span class="cal-cnt">' + marks.n + '</span></span>';
      }
      var aria = mo + '월 ' + d + '일 ' + weekdayKo(ds) + '요일' + (ds === today ? ' (오늘)' : '') + (marks.n ? ', 일정 ' + marks.n + '건' : ', 일정 없음');
      h.push('<button type="button" class="' + cls + '" data-action="cal-select" data-date="' + ds + '" aria-pressed="' + (sel === ds) + '" aria-label="' + esc(aria) + '">'
        + '<span class="cal-num">' + d + '</span>' + mk + '</button>');
    }
    h.push('</div>');
    return h.join('');
  }

  function plannerMineCard(item, today) {
    var rec = item.rec, p = rec.posting, u = rec.unit;
    var v = state.verdicts[u.key] || null;
    var tag = item.st === 'applied' ? '<span class="tag-my applied">✓ 지원</span>' : '<span class="tag-my saved">★ 관심</span>';
    var h = [];
    h.push('<article class="day-item has-my" data-key="' + esc(u.key) + '">');
    h.push(orgMarkHtml(p.org));
    h.push('<div class="di-body">');
    h.push('<div class="di-top"><span class="di-org">' + esc(p.org) + '</span><span class="di-flags">' + ddayHtml(p.deadline.date, today) + (v ? badgeHtml(v.status) : '') + '</span></div>');
    h.push('<div class="di-key">' + esc(u.name) + '</div>');
    h.push('<div class="di-meta">' + tag + '<span class="di-when">' + esc(p.deadline.time ? p.deadline.time + ' 마감' : '마감일') + '</span>'
      + '<span class="di-counts">' + esc(u.employment_type) + ' · ' + esc((u.region || []).join('·')) + '</span></div>');
    h.push('<div class="di-actions">');
    h.push('<a class="di-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">원문 ↗</a>');
    h.push('<button type="button" class="di-ics" data-action="ics-one" data-key="' + esc(u.key) + '">캘린더 추가</button>');
    h.push('<button type="button" class="di-open" data-action="open-unit" data-key="' + esc(u.key) + '">자세히</button>');
    h.push('</div></div></article>');
    return h.join('');
  }

  function renderPlannerMine(today) {
    var marked = myMarkedList();
    var h = [];
    if (!marked.length) {
      h.push('<div class="pl-mine-empty"><div class="pme-icon" aria-hidden="true">☆</div>'
        + '<b>아직 내 일정이 없어요</b>'
        + '<p>홈에서 관심·지원 누른 공고가 여기에 모이고, 아래 버튼으로 전체 마감을 볼 수 있어요</p>'
        + '<button type="button" class="act-btn primary" data-action="planner-tab" data-val="all">전체 마감 보기</button></div>');
      return h.join('');
    }
    var mv = monthView(today);
    var ym = mv.ym, yr = mv.yr, mo = mv.mo, firstDow = mv.firstDow, daysInMonth = mv.daysInMonth, todayMonth = mv.todayMonth;
    var map = {};
    marked.forEach(function (it) {
      var ds = it.rec.posting.deadline.date;
      if (!ds) return;
      (map[ds] = map[ds] || []).push(it);
    });
    var mineDates = Object.keys(map).sort();
    var sel = state.calSelected;
    if (!sel) {
      if (map[today]) sel = today;
      else {
        var upcomingInMonth = mineDates.filter(function (ds) { return monthOf(ds) === ym && ds >= today; });
        if (upcomingInMonth.length) sel = upcomingInMonth[0];
        else {
          var inMonth = mineDates.filter(function (ds) { return monthOf(ds) === ym; });
          sel = inMonth.length ? inMonth[inMonth.length - 1] : ym + '-01';
        }
      }
    }
    var upcomingMine = marked.filter(function (it) { return (it.rec.posting.deadline.date || '') >= today; }).length;
    var todayMd = Number(today.slice(5, 7)) + '/' + Number(today.slice(8, 10));
    var isHere = (ym === todayMonth && sel === today);

    h.push('<div class="pl-summary">');
    h.push('<div class="pl-stat"><span class="pl-stat-lbl"><i class="cdot saved"></i>내 관심·지원</span><span class="pl-stat-val"><b>' + marked.length + '</b>건</span></div>');
    h.push('<div class="pl-stat"><span class="pl-stat-lbl"><i class="cdot avail"></i>다가오는 마감</span><span class="pl-stat-val"><b>' + upcomingMine + '</b>건</span></div>');
    h.push(todayBtnHtml(todayMd, isHere, today));
    h.push('</div>');

    h.push('<div class="cal-wrap">');
    h.push(plannerGridHtml(ym, yr, mo, firstDow, daysInMonth, sel, today, function (ds) {
      var items = map[ds];
      if (!items || !items.length) return { n: 0, dots: [], nara: false };
      return { n: items.length, dots: ['saved'], nara: false };
    }));
    h.push('<div class="cal-legend"><span><i class="cdot saved"></i>내 관심·지원</span><span><i class="cdot other"></i>기타·지난 마감</span></div>');
    h.push('</div>');

    // 선택한 날짜 — 내 일정만
    var parts = sel.split('-');
    var md = Number(parts[1]) + '.' + parts[2];
    var items = map[sel] || [];
    h.push('<section class="day-panel" data-date="' + esc(sel) + '" aria-label="선택한 날짜 내 일정">');
    h.push('<div class="day-head"><div class="day-title"><b>' + md + '</b><span class="day-dow">' + weekdayKo(sel) + '요일</span>'
      + (sel === today ? '<span class="day-today">오늘</span>' : '') + ddayHtml(sel, today) + '</div>'
      + '<span class="day-total">' + items.length + '건</span></div>');
    if (!items.length) {
      h.push('<div class="day-none">이 날은 예정된 내 일정이 없어요.</div>');
    } else {
      var sorted = items.slice().sort(function (a, b) {
        var ma = a.st === 'applied' ? 0 : 1, mb = b.st === 'applied' ? 0 : 1;
        if (ma !== mb) return ma - mb;
        return a.rec.unit.key < b.rec.unit.key ? -1 : 1;
      });
      h.push('<div class="day-sec"><b>내 관심·지원</b><span>' + items.length + '건</span></div>');
      h.push('<div class="day-items">');
      sorted.forEach(function (it) { h.push(plannerMineCard(it, today)); });
      h.push('</div>');
    }
    h.push('</section>');

    // 다가오는 내 일정 타임라인
    var upcomingDates = mineDates.filter(function (ds) { return ds >= today; });
    var upcomingCount = 0;
    upcomingDates.forEach(function (ds) { upcomingCount += map[ds].length; });
    h.push('<section class="tl" aria-label="다가오는 내 일정">');
    h.push('<div class="tl-head"><h2>다가오는 내 일정</h2><span>' + (upcomingCount ? '오늘부터 ' + upcomingCount + '건' : '') + '</span></div>');
    if (!upcomingDates.length) {
      h.push('<div class="tl-empty">오늘 이후 예정된 내 일정이 없어요.</div>');
    } else {
      h.push('<ol class="tl-list">');
      upcomingDates.forEach(function (ds) {
        var dd = ddayInfo(ds, today);
        var gp = ds.split('-');
        var list = map[ds];
        h.push('<li class="tl-group t-' + dd.tone + '" data-date="' + esc(ds) + '">');
        h.push('<div class="tl-ghead"><span class="tl-date">' + Number(gp[1]) + '.' + gp[2] + ' <small>(' + weekdayKo(ds) + ')</small></span>' + ddayHtml(ds, today) + '<span class="tl-gcount">' + list.length + '건</span></div>');
        h.push('<div class="tl-items">');
        list.forEach(function (it) {
          var p = it.rec.posting, u = it.rec.unit, v = state.verdicts[u.key] || null;
          h.push('<button type="button" class="tl-item" data-action="open-unit" data-key="' + esc(u.key) + '">'
            + orgMarkHtml(p.org, 'xs')
            + '<span class="tl-main"><span class="tl-org">' + esc(p.org) + '</span><span class="tl-sub">' + esc(u.name) + '</span></span>'
            + '<span class="tl-right">' + (it.st === 'applied' ? '<span class="tag-my applied">✓ 지원</span>' : '<span class="tag-my saved">★ 관심</span>') + (v ? '<span class="badge st-' + verdictTone(v.status) + '">' + esc(verdictShort(v.status)) + '</span>' : '') + '</span></button>');
        });
        h.push('</div></li>');
      });
      h.push('</ol>');
    }
    h.push('</section>');

    h.push('<div class="pl-export"><div class="pl-export-h"><b>캘린더에 저장</b><span>관심·지원한 일정을 폰 캘린더에 추가해요</span></div>');
    h.push('<div class="cal-actions"><button type="button" class="act-btn primary" data-action="ics-saved">내 일정 캘린더에 저장</button></div></div>');
    h.push('<div class="foot-note">관심·지원 표시는 이 브라우저에만 저장돼요 · 기준일 2026-12-25</div>');
    return h.join('');
  }

  function renderPlannerAll(today) {
    var mv = monthView(today);
    var ym = mv.ym, yr = mv.yr, mo = mv.mo, firstDow = mv.firstDow, daysInMonth = mv.daysInMonth, todayMonth = mv.todayMonth;
    var idx = buildPlannerIndex();
    var sel = state.calSelected;
    if (!sel) {
      if (ym === todayMonth) sel = today;
      else {
        sel = ym + '-01';
        for (var k = 1; k <= daysInMonth; k++) {
          var cand = ym + '-' + pad2(k);
          var ce = idx.map[cand];
          if (ce && (ce.posts.length || ce.nara.length)) { sel = cand; break; }
        }
      }
    }

    var upcoming = 0;
    POSTINGS.forEach(function (p) {
      if (monthOf(p.deadline.date) === ym && p.deadline.date >= today) upcoming++;
    });
    var myMonth = 0;
    UNITS.forEach(function (rec) {
      if (unitStatus(rec.unit.key) && monthOf(rec.posting.deadline.date) === ym) myMonth++;
    });
    var todayMd = Number(today.slice(5, 7)) + '/' + Number(today.slice(8, 10));
    var isHere = (ym === todayMonth && sel === today);

    var h = [];
    h.push('<div class="pl-summary">');
    h.push('<div class="pl-stat"><span class="pl-stat-lbl"><i class="cdot avail"></i>다가오는 마감</span><span class="pl-stat-val"><b>' + upcoming + '</b>건</span></div>');
    h.push('<div class="pl-stat"><span class="pl-stat-lbl"><i class="cdot saved"></i>내 지원·관심</span><span class="pl-stat-val"><b>' + myMonth + '</b>건</span></div>');
    h.push(todayBtnHtml(todayMd, isHere, today));
    h.push('</div>');

    h.push('<div class="cal-wrap">');
    h.push(plannerGridHtml(ym, yr, mo, firstDow, daysInMonth, sel, today, function (ds) { return plannerDayMarks(idx.map[ds], ds, today); }));
    h.push('<div class="cal-legend">');
    h.push('<span><i class="cdot avail"></i>지원 가능</span>');
    h.push('<span><i class="cdot cond"></i>조건부</span>');
    h.push('<span><i class="cdot saved"></i>내 관심·지원</span>');
    h.push('<span><i class="cdot other"></i>기타·지난 마감</span>');
    if (idx.spOn) h.push('<span><i class="cdot nara-match"></i>교육청·학교(매칭)</span>');
    h.push('</div>');
    if (idx.spOn) {
      h.push('<div class="cal-spnote">특수교사 자격증 선택됨 · 교육청·학교 공고 <b>' + SP_POSTINGS.length + '건</b>(목록 매칭 <b>' + SP_POSTINGS.filter(naraIsMatch).length + '건</b>)의 마감일을 블루 링으로 표시 — 판정 없음(원문 확인)</div>');
    }
    h.push('</div>');

    h.push(renderPlannerDayPanel(idx, sel, today));
    h.push(renderPlannerTimeline(idx, today));

    h.push('<div class="pl-export"><div class="pl-export-h"><b>캘린더에 저장</b><span>전체 공고 마감일을 폰 캘린더에 추가해요</span></div>');
    h.push('<div class="cal-actions">');
    h.push('<button type="button" class="act-btn primary" data-action="ics-all">전체 마감 캘린더에 저장</button>');
    h.push('</div></div>');

    h.push('<div class="foot-note">알리오 43공고 마감일은 채용기간 종료일 기준 · 교육청·학교 공고는 나라일터 2026-12-25 수집 스냅샷(목록 매칭만 · 판정 없음) · 실시간 수집 아님 · 저장은 이 브라우저에만.</div>');
    return h.join('');
  }

  var plannerSwitchAnim = false;
  var plannerLastAction = null;

  function renderCalendar() {
    var el = $('screen-calendar');
    var today = todayStr();
    if (!state.calMonth) state.calMonth = monthOf(today);
    var h = [];
    h.push('<div class="page-head"><h1>플래너</h1><p>관심·지원한 일정과 전체 공고 마감을 한눈에 봐요.</p></div>');
    h.push('<div class="subtab" role="tablist" aria-label="플래너 보기">'
      + '<button type="button" role="tab" aria-selected="' + (state.plannerTab === 'mine') + '" class="' + (state.plannerTab === 'mine' ? 'on' : '') + '" data-action="planner-tab" data-val="mine">내 일정</button>'
      + '<button type="button" role="tab" aria-selected="' + (state.plannerTab === 'all') + '" class="' + (state.plannerTab === 'all' ? 'on' : '') + '" data-action="planner-tab" data-val="all">전체 마감</button>'
      + '</div>');
    h.push('<div class="planner-body' + (plannerSwitchAnim ? ' switch-in' : '') + '" data-ptab="' + state.plannerTab + '">');
    h.push(state.plannerTab === 'mine' ? renderPlannerMine(today) : renderPlannerAll(today));
    h.push('</div>');
    plannerSwitchAnim = false;
    el.innerHTML = h.join('');

    if (plannerLastAction === 'cal-select') {
      plannerLastAction = null;
      var dp = el.querySelector('.day-panel');
      if (dp && dp.scrollIntoView) { try { dp.scrollIntoView({ block: 'nearest' }); } catch (e) { /* noop */ } }
    }
  }

  // ---------- 지원 현황 ----------
  function renderStatus() {
    var el = $('screen-status');
    var today = todayStr();
    var saved = [], applied = [];
    for (var i = 0; i < UNITS.length; i++) {
      var rec = UNITS[i], st = unitStatus(rec.unit.key);
      if (st === 'saved') saved.push(rec);
      else if (st === 'applied') applied.push(rec);
    }
    function byDeadline(a, b) { return (a.posting.deadline.date || '') < (b.posting.deadline.date || '') ? -1 : 1; }
    saved.sort(byDeadline); applied.sort(byDeadline);
    var pastN = saved.concat(applied).filter(function (r) { return r.posting.deadline.date && r.posting.deadline.date < today; }).length;

    var h = [];
    h.push('<div class="page-head"><h1>지원 현황</h1><p>저장·지원 표시는 이 브라우저에만 저장돼요.</p></div>');
    h.push('<div class="status-sum">'
      + '<div class="cell"><div class="num">' + saved.length + '</div><div class="lbl">관심 저장</div></div>'
      + '<div class="cell"><div class="num">' + applied.length + '</div><div class="lbl">지원함</div></div>'
      + '<div class="cell"><div class="num">' + pastN + '</div><div class="lbl">마감 지남</div></div></div>');

    h.push('<div class="cal-actions"><button type="button" class="act-btn primary" data-action="ics-saved">내 일정 캘린더에 저장</button></div>');

    if (!saved.length && !applied.length) {
      h.push('<div class="empty"><b>아직 저장한 모집단위가 없습니다</b>공고 카드나 상세 화면에서 ☆(관심 저장)이나 「지원함으로 표시」를 누르면 여기에 모입니다.</div>');
      el.innerHTML = h.join('');
      return;
    }

    [['saved', '관심 저장', saved], ['applied', '지원함', applied]].forEach(function (grp) {
      if (!grp[2].length) return;
      h.push('<div class="month-label"><b>' + grp[1] + '</b><span>' + grp[2].length + '건</span></div>');
      grp[2].forEach(function (rec) {
        var p = rec.posting, u = rec.unit, v = state.verdicts[u.key];
        var dd = ddayInfo(p.deadline.date, today);
        h.push('<div class="st-card" data-key="' + esc(u.key) + '">');
        h.push('<div class="sc-top"><div style="min-width:0"><div class="sc-org">' + esc(p.org) + ' · ' + esc(p.id) + '</div>'
          + '<div class="sc-name">' + esc(u.name) + '</div>'
          + '<div class="sc-meta">' + esc(fmtDateKo(p.deadline.date)) + (p.deadline.time ? ' ' + esc(p.deadline.time) : '') + ' · ' + esc(u.employment_type) + ' · ' + esc((u.region || []).join('·')) + '</div></div>'
          + '<div class="sc-side">' + (v ? badgeHtml(v.status) : '') + ddayHtml(p.deadline.date, today) + '</div></div>');
        h.push('<div class="sc-actions">');
        if (grp[0] === 'saved') {
          h.push('<button type="button" class="ok" data-action="toggle-apply" data-key="' + esc(u.key) + '">지원함으로 표시</button>');
        } else {
          h.push('<button type="button" data-action="toggle-save" data-key="' + esc(u.key) + '">관심으로 되돌리기</button>');
        }
        h.push('<button type="button" data-action="open-unit" data-key="' + esc(u.key) + '">상세 보기</button>');
        h.push('<button type="button" data-action="toggle-clear" data-key="' + esc(u.key) + '">표시 해제</button>');
        h.push('</div></div>');
      });
    });
    el.innerHTML = h.join('');
  }

  // ---------- 내 조건 ----------
  // 필수/선택 칩 — 판정 규칙(judgeRules R1~R10)이 그 값을 실제로 쓰는지로만 나눈다.
  function rqChip(kind) { return '<em class="rq-chip ' + (kind === '필수' ? 'req' : 'opt') + '">' + kind + '</em>'; }
  // v8.7.2 — 내 조건 맨 위 '면허직 포함' 통합 토글(전문면허직 + 교사·면허직을 하나로)
  //   OFF: 일반직 중심. ON: 바로 아래에 실측 데이터에 1건 이상 있는 직렬 칩이 펼쳐진다(다중 선택 · 전체 면허직).
  function renderLicenseUnifiedSection() {
    var on = !!state.showLicenseFact;
    var cats = licenseCatList(LIVE_LICENSE);
    var total = LIVE_N.license;
    var chosen = (state.licenseCats || []).filter(function (c) { return cats.some(function (x) { return x.key === c; }); });
    var h = [];
    h.push('<div class="sec license-fact-sec license-unified-sec" id="licenseFactSec"><h2>면허직 <small>교사·특수교사·보건/간호·약사 등 직렬별로 모아보기</small></h2><div class="sec-body">');
    h.push('<div class="toggle-row"><div class="t-text"><b>면허직 포함 (' + esc(fmtNum(total)) + ')</b><span>교사 ' + esc(fmtNum(LIVE_N.teacher)) + ' · 전문면허직 ' + esc(fmtNum(LIVE_N.pro)) + ' — 켜면 바로 아래에서 어떤 직렬을 볼지 고를 수 있어요</span></div>'
      + '<button type="button" class="switch' + (on ? ' on' : '') + '" id="licenseFactToggle" data-action="toggle-license-fact" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" aria-label="면허직 포함"></button></div>');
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
        ? '고른 직렬: <b>' + esc(chosen.join(' · ')) + '</b> — 홈 면허직 탭에서 이 직렬 공고만 모아 보여요.'
        : '직렬을 고르지 않으면 전체 면허직 ' + fmtNum(total) + '건을 보여요.') + '</div>');
      h.push('</div>');
    }
    h.push('<div class="fhint" id="licenseFactNote">켜면 홈에 교사·면허직 탭(' + esc(fmtNum(total)) + '건: 교사 ' + esc(fmtNum(LIVE_N.teacher)) + ' · 전문면허직 ' + esc(fmtNum(LIVE_N.pro)) + ')이 열려요. 공공데이터포털 공식 OpenAPI 4종 ' + esc(LIVE_N.snapshot) + ' 실시간 목록이며, 첨부 공고문은 판독하지 않아 지원 가능/불가 판정 없이 팩트만 보여요. 일반 공고·스펙업 추천에는 섞이지 않아요.</div>');
    h.push('</div></div>');
    return h.join('');
  }
  function renderProfile() {
    var el = $('screen-profile');
    var p = state.profile;
    var h = [];
    h.push('<div class="page-head"><h1>내 조건</h1><p>바꾸면 홈의 공고 판정이 바로 바뀌어요.</p></div>');
    // v8.7.2 — 흩어졌던 ‘전문면허직 포함’·‘교사·면허직 포함’ 토글을 ‘면허직 포함’ 하나로 묶어 내 조건 맨 위에 둔다.
    h.push(renderLicenseUnifiedSection());
    if (!state.profileSet) {
      h.push('<div class="unset-note">아직 내 조건이 없어요. 아래에서 직접 입력하거나 <b>예시로 체험</b>해 보세요. 조건을 바꾸면 내 조건으로 저장돼요.</div>');
    }

    // 예시로 체험 (P1~P5 · 특수교사(예시))
    h.push('<div class="sec preset-sec"><h2>예시로 체험 <small>실측 검증 프로필 P1~P5 · 특수교사(예시)</small></h2><div class="sec-body">');
    h.push('<div class="preset-row">');
    PRESETS.forEach(function (pr) {
      var active = state.profileSet && p.presetId === pr.id;
      var lbl = pr.age + '세 ' + (pr.gender === '남성' ? '남' : '여') + ' · ' + pr.education + ' · ' + (pr.region_flexible ? '지역무관' : pr.region);
      if (pr.id === SPECIAL_PRESET_ID) lbl += ' · ' + (pr.licenses || []).join(', ');
      h.push('<button type="button" class="preset' + (active ? ' active' : '') + (pr.id === SPECIAL_PRESET_ID ? ' preset-special' : '') + '" data-action="preset" data-preset="' + esc(pr.id) + '"><b>' + esc(presetTitle(pr)) + '</b><span>' + esc(lbl) + '</span></button>');
    });
    h.push('</div>');
    h.push('<div class="preset-note">누르면 그 조건으로 홈 판정이 바로 바뀌어요. <b>특수교사(예시)</b>는 특수교사 자격증을 고른 경우로, 홈에 교육청·학교 공고가 함께 매칭됩니다.</div>');
    h.push('</div></div>');

    // 기본
    h.push('<div class="sec"><h2>기본</h2><div class="sec-body">');
    h.push('<div class="row2"><div class="field"><div class="flabel"><b>나이 (만)</b>' + rqChip('필수') + '</div>'
      + '<input class="num-input" type="number" inputmode="numeric" min="15" max="80" step="1" data-field="age" placeholder="예: 36" value="' + esc(p.age == null ? '' : p.age) + '">'
      + '<div class="fhint">비워두면 연령·정년 제한을 확인하지 않아요</div></div>'
      + '<div class="field"><div class="flabel"><b>경력 (년)</b>' + rqChip('선택') + '</div>'
      + '<input class="num-input" type="number" inputmode="numeric" min="0" max="60" step="1" data-field="experience_years" placeholder="0" value="' + esc(p.experience_years) + '">'
      + '<div class="fhint">비워두면 신입(0년) 기준으로 판정해요</div></div></div>');
    h.push('<div class="field"><div class="flabel"><b>성별</b>' + rqChip('필수') + '</div><div class="seg">'
      + ['남성', '여성'].map(function (g) { return '<button type="button" class="' + (p.gender === g ? 'on' : '') + '" data-action="set-gender" data-val="' + g + '">' + g + '</button>'; }).join('')
      + '</div><div class="fhint">비워두면 남성·여성 제한 모집단위는 모두 지원 불가로 판정돼요</div></div>');
    h.push('<div class="field"><div class="flabel"><b>최종 학력</b>' + rqChip('필수') + '</div>'
      + '<select class="sel-input" data-field="education">' + EDUS.map(function (e) { return '<option value="' + e + '"' + (p.education === e ? ' selected' : '') + '>' + e + '</option>'; }).join('') + '</select>'
      + '<div class="fhint">학력무관은 누구나 통과해요 · 비워두면 학력 요건이 있는 모집단위는 모두 지원 불가로 판정돼요</div></div>');
    h.push('</div></div>');

    // 지역
    h.push('<div class="sec"><h2>희망 지역</h2><div class="sec-body">');
    h.push('<div class="field"><div class="flabel"><b>시·도</b>' + rqChip('필수') + '</div>'
      + '<select class="sel-input" data-field="region">' + REGION_OPTIONS.map(function (r) { return '<option value="' + r + '"' + (p.region === r ? ' selected' : '') + '>' + r + '</option>'; }).join('') + '</select>'
      + '<div class="fhint">전국 모집 단위는 지역과 관계없이 자동 노출돼요 · 비워두면 전국 단위를 뺀 공고는 모두 지원 불가로 판정돼요</div></div>');
    h.push('<div class="field"><div class="toggle-row"><div class="t-text"><b>지역 무관 (전국 지원)' + rqChip('선택') + '</b><span>켜면 지역과 관계없이 모든 모집단위를 판정해요</span></div>'
      + '<button type="button" class="switch' + (p.region_flexible ? ' on' : '') + '" data-action="toggle-region-flex" role="switch" aria-checked="' + (!!p.region_flexible) + '" aria-label="지역 무관"></button></div></div>');
    h.push('</div></div>');

    // 고용형태
    h.push('<div class="sec"><h2>허용 고용형태 ' + rqChip('필수') + ' <small>복수 선택</small></h2><div class="sec-body"><div class="emp-chips">');
    EMP_FAMILIES.forEach(function (f) {
      var on = (p.employment_allowed || []).indexOf(f) !== -1;
      h.push('<button type="button" class="chip' + (on ? ' active' : '') + '" data-action="toggle-emp" data-val="' + f + '">' + f + '</button>');
    });
    h.push('</div><div class="fhint">고른 고용형태 밖의 모집단위는 지원 불가로 판정돼요 · 모두 해제하면 모든 모집단위가 지원 불가로 판정돼요</div></div></div>');

    // 자격증
    h.push('<div class="sec"><h2>자격증 ' + rqChip('선택') + ' <small>Q-Net 국가기술자격 전 종목 검색 · 목록 외 직접 추가</small></h2><div class="sec-body">');
    h.push('<div class="fhint" style="margin-top:0; margin-bottom:6px">비워두면 \'보유 없음\'으로 보고, 필수 자격증이 있는 모집단위는 지원 불가로 판정돼요</div>');
    h.push('<div class="cert-search-wrap"><input class="text-input" id="certSearch" type="search" autocomplete="off" placeholder="자격증 이름 검색 (예: 식물보호기사, 컴퓨터활용능력, 전기기능사)" value="' + esc(state.certQuery) + '" aria-label="자격증 검색"></div>');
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
    var cc = certCatalogCounts();
    h.push('<div class="cert-hint">자격증 사전 ' + CERTS.length + '종 중 일반 자격증 ' + GENERAL_CERTS.length + '종에서 골라요 — Q-Net 국가기술자격 ' + cc.qnet + '종(기술사·기능장·기사·산업기사·기능사·서비스 분야, 2026-12-28 큐넷 공개 목록 542종 + 2025-12-31 공공데이터포털 공식 파일 513종 합집합) · 과거·통합 자격 ' + cc.legacy + '종 · 운전면허 ' + cc.driver + '종 · 특수교사 교원자격 ' + cc.teacher + '종 · 기타 자격·면허 ' + cc.other + '종. 의사·약사·간호사·변호사 등 전문면허 ' + cc.pro + '종은 이 목록에 나오지 않아요(맨 위 ‘면허직 포함’ 토글에서 별도로 보기). <b>특수교사 자격증</b>을 고르면 홈에 교육청·학교 공고(나라일터 실측 50건)가 <b>목록 매칭</b>으로 함께 보여요. 목록에 없는 자격은 검색어 그대로 <b>‘직접 추가’</b>로 담을 수 있어요.</div>');
    h.push('</div></div>');

    // 스펙업 추천 (v7)
    h.push(specupSectionHtml(todayStr()));

    // 기타 자격
    h.push('<div class="sec"><h2>기타 자격·우대</h2><div class="sec-body">');
    h.push('<div class="field"><div class="toggle-row"><div class="t-text"><b>장애인' + rqChip('선택') + '</b><span>비워두면 \'해당 없음\'으로 보고 장애인 제한경쟁 단위는 지원 불가로 판정돼요</span></div>'
      + '<div class="seg" style="width:132px"><button type="button" class="' + (p.disability === '없음' ? 'on' : '') + '" data-action="set-disability" data-val="없음">없음</button><button type="button" class="' + (p.disability === '있음' ? 'on' : '') + '" data-action="set-disability" data-val="있음">있음</button></div></div></div>');
    h.push('<div class="field"><div class="toggle-row"><div class="t-text"><b>보훈 취업지원대상자' + rqChip('선택') + '</b><span>비워두면 \'아님\'으로 보고 보훈 제한경쟁 단위는 지원 불가로 판정돼요</span></div>'
      + '<div class="seg" style="width:132px"><button type="button" class="' + (p.veteran !== '취업지원대상자' ? 'on' : '') + '" data-action="set-veteran" data-val="없음">아님</button><button type="button" class="' + (p.veteran === '취업지원대상자' ? 'on' : '') + '" data-action="set-veteran" data-val="취업지원대상자">대상자</button></div></div></div>');
    h.push('</div></div>');

    // v8.7.2 — 아래 두 섹션(전문면허직 공고 보기 · 교사·면허직 공고 보기)은 내 조건 맨 위 ‘면허직 포함’ 하나로 통합했다.
    h.push('<div class="profile-foot"><button type="button" class="ghost-btn" data-action="profile-reset">조건 비우기</button><button type="button" class="ghost-btn go" data-action="goto-home">피드 보기 →</button></div>');
    h.push('<div class="foot-note">내 조건은 이 브라우저에만 저장돼요. 서버로 보내지 않아요.</div>');
    el.innerHTML = h.join('');
    renderCertResults();
    var activePreset = el.querySelector('.preset.active');
    if (activePreset && activePreset.parentNode) {
      try { activePreset.parentNode.scrollLeft = Math.max(0, activePreset.offsetLeft - 16); } catch (e) { /* noop */ }
    }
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
    if (state.naraRegionAuto && state.profileSet && !state.profile.region_flexible) return state.profile.region;
    return state.naraRegion;
  }

  function renderNaraBlock(today, spCerts) {
    var total = SP_POSTINGS.length;
    var matchN = SP_POSTINGS.filter(naraIsMatch).length;
    var regionLocked = !!(state.profileSet && !state.profile.region_flexible);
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
      + '<div class="nara-sub">내 자격증 <b>' + esc(spCerts.join(', ')) + '</b> · 나라일터 실측 <b>' + total + '건</b> · 2026-12-25 수집 스냅샷 · 실시간 수집 연결 예정</div>'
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
  var obSel = { region: '', education: '', certs: [], none: false };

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
      var on = obSel.region === r;
      h.push('<button type="button" class="ob-chip' + (on ? ' on' : '') + '" data-action="ob-region" data-val="' + esc(r) + '" aria-pressed="' + on + '">' + esc(r) + '</button>');
    });
    var allOn = obSel.region === ONBOARDING_REGION_ALL;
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
        var done = g === 'region' ? !!obSel.region : g === 'education' ? !!obSel.education : (obSel.none || obSel.certs.length > 0);
        f.classList.toggle('done', done);
      });
    }
  }
  function showOnboardingIfNeeded() {
    if (!onboardingEligible()) return false;
    obSel = { region: '', education: '', certs: [], none: false };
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
    var nStatus = Object.keys(state.statuses).length;
    var bd = $('statusBadge');
    if (bd) { bd.hidden = !nStatus; bd.textContent = String(nStatus); }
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

  // ---------- v8.7 첨부 공고문 판독 결과 시트 ----------
  function parsedSheetHtml(id) {
    var j = LIVE_BY_ID[id], p = LIVE_PARSED[id];
    if (!j || !p) return '';
    var fields = parsedFields(p);
    var sum = parsedSummary(p);
    var dd = liveDday(j, todayStr());
    var srcName = LIVE_SOURCES[j.src] || j.src;
    var needFieldN = sum.need + sum.api;
    var h = [];
    h.push('<h2 id="sheetTitle">원문 판독 결과</h2>');
    h.push('<p class="sheet-sub">첨부 공고문을 판독해 요건을 정리한 내용이에요. 합격·지원 가능 여부를 판정한 것이 아니며, 공고문에서 확인되지 않은 항목은 <b>원문 확인 필요</b>로 표시했어요. 최종 확인은 원문 공고로 해 주세요.</p>');
    h.push('<div class="ps-head">');
    h.push('<div class="ps-headtop"><span class="ps-org">' + esc(j.org || '기관 미상') + '</span><span class="src-badge src-' + esc(j.src) + '">' + esc(srcName) + '</span></div>');
    h.push('<div class="ps-title">' + esc(j.title || '') + '</div>');
    h.push('<div class="ps-meta">');
    h.push('<span class="lc-mi"><i>지역</i>' + esc(j.reg || '—') + '</span>');
    if (j.emp) h.push('<span class="lc-mi"><i>고용형태</i>' + esc(j.emp) + '</span>');
    h.push('<span class="lc-mi"><i>마감</i>' + (dd.rolling ? '상시 모집' : esc(fmtDateKo(j.deadline)) + ' ' + esc(dd.label)) + '</span>');
    h.push('<span class="lc-mi"><i>판독</i>확인됨 ' + sum.ok + '필드 · 원문 확인 필요 ' + needFieldN + '필드</span>');
    h.push('</div></div>');
    if (p.notes && p.notes.length) {
      h.push('<ul class="ps-notes">');
      for (var ni = 0; ni < p.notes.length; ni++) h.push('<li>' + esc(p.notes[ni]) + '</li>');
      h.push('</ul>');
    }
    h.push('<div class="ps-fields">');
    for (var fi = 0; fi < fields.length; fi++) {
      var f = fields[fi];
      var cls = f.status === PARSED_STATUS.OK ? 'ok' : (f.status === PARSED_STATUS.API ? 'api' : 'need');
      h.push('<section class="ps-field" data-field="' + esc(f.name) + '" data-status="' + esc(f.status) + '">');
      h.push('<div class="ps-fhead"><span class="ps-fname">' + esc(f.name) + '</span><span class="ps-chip ' + cls + '">' + esc(f.status) + '</span></div>');
      if (f.items.length) {
        h.push('<ul class="ps-vals">');
        for (var ii = 0; ii < f.items.length; ii++) {
          var it = f.items[ii];
          h.push('<li class="ps-val"><div class="ps-vtext">' + esc(it.value) + '</div>'
            + (it.quote ? '<blockquote class="ps-quote"><span class="ps-qtag">근거 문장</span>' + esc(it.quote) + '</blockquote>' : '') + '</li>');
        }
        h.push('</ul>');
      }
      if (f.need && f.need.length) {
        h.push('<ul class="ps-needs">');
        for (var nk = 0; nk < f.need.length; nk++) {
          var nd = f.need[nk];
          h.push('<li class="ps-needitem"><div class="ps-nline"><span class="ps-ntag">원문 확인 필요</span><span class="ps-nval">' + esc(nd.value) + '</span></div>'
            + (nd.note ? '<div class="ps-nnote">' + esc(nd.note) + '</div>' : '') + '</li>');
        }
        h.push('</ul>');
      }
      if (f.status === PARSED_STATUS.NEED && !f.items.length && !(f.need && f.need.length)) {
        h.push('<div class="ps-needmsg"><span class="ps-ntag">원문 확인 필요</span><span>공고문에서 이 항목을 확인하지 못했어요</span></div>');
      }
      if (f.apiMetaFallback) {
        h.push('<div class="ps-needitem"><div class="ps-nline"><span class="ps-ntag">원문 확인 필요</span><span class="ps-nval">' + esc(f.apiMetaFallback) + '</span></div>'
          + '<div class="ps-nnote">첨부 공고문에서는 확인되지 않아 공식 API 목록의 지역 정보로 보완했어요 — 원문 확인 필요</div></div>');
      }
      h.push('</section>');
    }
    h.push('</div>');
    h.push('<div class="ps-foot">첨부 공고문 자동 판독 결과'
      + (LIVE_PARSED_META.generated_at ? ' (' + esc(String(LIVE_PARSED_META.generated_at).slice(0, 10)) + ' 기준)' : '')
      + ' · 확인됨 ' + sum.items + '개 항목 · 원문 확인 필요 ' + (sum.ungrounded + needFieldN) + '개 항목. 자동 판독이라 누락·오류가 있을 수 있어요.</div>');
    h.push('<div class="sheet-actions"><a class="act-btn primary ps-orig" href="' + esc(j.url) + '" target="_blank" rel="noopener noreferrer">원문 공고 보기 ↗</a><button type="button" class="act-btn" data-action="sheet-close">닫기</button></div>');
    return h.join('');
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
    var ev = META.eval || {};
    var cn = META.counts || {};
    var h = [];
    h.push('<h2 id="sheetTitle">이 베타의 기준</h2>');
    h.push('<p class="sheet-sub">2026-12-25에 수집·판정한 43공고 스냅샷(판정 데이터는 실시간 자동 수집이 아닙니다) + 2026-12-28 06:09 공공데이터포털 공식 OpenAPI 4종 실시간 목록 ' + fmtNum(LIVE_N.total) + '건 · 아래 숫자와 한계를 그대로 공개해요</p>');
    // v8.2 — 수집 범위 투명 표시(형님 피드백: “이 앱만 봤다가 놓치는 공고가 있으면 쓰는 의미가 없다”)
    // v8.6 — 실제 데이터 출처 4종(잡알리오 · 나라일터 · 클린아이 · 서울교육일자리포털)과 판정 스냅샷(43공고 + 특수교사 나라일터 50건)을 구분해 공개 · 미포함 범위도 숨김 없이.
    h.push('<div class="scope-box" id="scopeBox">');
    h.push('<div class="scope-row scope-in"><b>현재 포함</b><ul>');
    h.push('<li><b>실시간 공식 OpenAPI 4종</b> — 잡알리오 ' + (LIVE_COUNTS.by_source ? LIVE_COUNTS.by_source.alio : '-') + ' · 나라일터 ' + (LIVE_COUNTS.by_source ? LIVE_COUNTS.by_source.narajob : '-') + ' · 클린아이 ' + (LIVE_COUNTS.by_source ? LIVE_COUNTS.by_source.cleaneye : '-') + ' · 서울교육일자리포털 ' + (LIVE_COUNTS.by_source ? LIVE_COUNTS.by_source.seoul_edu : '-') + ' = 활성 ' + fmtNum(LIVE_N.total) + '건 (일반 ' + fmtNum(LIVE_N.general) + ' · 교사·면허직 ' + fmtNum(LIVE_N.license) + ' [교사 ' + fmtNum(LIVE_N.teacher) + ' · 전문면허직 ' + fmtNum(LIVE_N.pro) + ']) — ' + esc(LIVE_N.snapshot) + ' · <b>공고 목록 · 원문 확인</b> (첨부 공고문 판독 전) · 혼합 공고는 교사·면허직 트랙에만 둡니다</li>');
    h.push('<li><b>잡알리오(ALIO)</b> 공고 ' + cn.postings + '건 — 2026-12-25 스냅샷 · ' + cn.postings + '공고 / ' + cn.units + '모집단위 (기본 표시 ' + cn.visible_units_default + ' · 전문면허직 ' + cn.pro_license_units + ' · 면허 확인 필요 ' + cn.check_required_units + ') · 첨부 공고문 판정 완료</li>');
    if (LIVE_N.parsed > 0) {
      var pm = LIVE_PARSED_META || {};
      h.push('<li><b>첨부 공고문 판독 완료</b> — 실시간 일반 목록 중 대구·경북 ' + fmtNum(LIVE_N.parsed) + '건(9개 요건 필드: 모집분야·채용인원·학력·경력·필수 자격증·지역·급여/보수·근무시간·접수마감) · 확인됨 ' + fmtNum(pm.confirmed || 0) + '필드 · 원문 확인 필요 ' + fmtNum((pm.need || 0) + (pm.api_meta || 0)) + '필드(API 메타 보완 ' + fmtNum(pm.api_meta || 0) + ' 포함) · 자동 접지(원문 근거 대조) 통과 항목만 확인됨으로 표시하고, 합격·지원 가능 여부 판정은 하지 않습니다</li>');
    }
    h.push('<li><b>나라일터</b> 교육청·학교 공고 ' + SP_POSTINGS.length + '건 — 2026-12-25 스냅샷 · 내 조건에 특수교사 자격증을 고른 경우 <b>목록 매칭</b>으로 표시(판정 아님)</li>');
    h.push('<li>텍스트 공고문 ' + cn.postings + '건을 판정 대상으로 사용 — 이미지 공고 ' + cn.image_postings_excluded + '건 제외</li>');
    h.push('</ul></div>');
    h.push('<div class="scope-row scope-out"><b>아직 미포함</b><ul>');
    h.push('<li>시·도 교육청 자체 게시판(17곳)</li>');
    h.push('<li>시·군·구 지자체·보건소 자체 공고</li>');
    h.push('<li>공식 OpenAPI 4종 공고의 첨부 공고문(PDF·HWP) 판독 — 현재 대구·경북 일반 ' + fmtNum(LIVE_N.parsed) + '건을 뺀 나머지 ' + fmtNum(Math.max(0, LIVE_N.general - LIVE_N.parsed)) + '건은 첨부를 판독하지 않아 임의 판정 없이 공고 정보만 표시합니다(교사·면허직 포함)</li>');
    h.push('</ul><p class="scope-plan">아직 수집하지 않는 범위예요 · 실시간 수집 확대 예정</p></div>');
    h.push('</div>');
    h.push('<table class="eval-table">');
    h.push('<tr><th>수집 기준</th><td>2026-12-25 스냅샷 · ' + cn.postings + '공고 · ' + cn.units + '모집단위 (텍스트 공고문)</td></tr>');
    h.push('<tr><th>이번 베타에서 제외</th><td>이미지 공고 ' + cn.image_postings_excluded + '건 제외 · 전문면허직 ' + cn.pro_license_units + '단위(기본 숨김 · 내 조건 ‘면허직 포함’ 토글 OFF) · 면허 확인 필요 ' + cn.check_required_units + '단위 기본 숨김</td></tr>');
    h.push('<tr><th>판정 정확도 (4가지 판정)</th><td>' + (ev.verdict_accuracy * 100).toFixed(2) + '% (' + ev.verdict_correct + '/' + ev.verdict_pairs + ')</td></tr>');
    h.push('<tr><th>모집단위 인식</th><td>F1 ' + (ev.unit_f1 * 100).toFixed(2) + '% (재현율 ' + (ev.unit_recall * 100).toFixed(2) + '% · 정밀도 ' + (ev.unit_precision * 100).toFixed(2) + '% · ' + ev.matched + '/' + ev.gt_units + ')</td></tr>');
    h.push('<tr><th>위험한 오판</th><td>지원 가능 오판 ' + ev.M2 + '건 · 불가→조건부 ' + ev.M3 + '건 · 양성 누락 ' + ev.M1 + '건</td></tr>');
    h.push('<tr><th>양성 적중</th><td>' + ev.positive_hits + '/' + ev.positive_support + ' (지원 가능 6/6 · 조건부 0/8)</td></tr>');
    h.push('<tr><th>판정 보류율</th><td>' + ev.hold_rate + '% (' + ev.hold_total + '/' + ev.verdict_pairs + ')</td></tr>');
    h.push('<tr><th>전부 불가로 찍은 기준선 대비</th><td>' + ev.all_not_eligible_baseline_same_units + '% 대비 +' + (ev.verdict_accuracy * 100 - ev.all_not_eligible_baseline_same_units).toFixed(2) + '%p</td></tr>');
    h.push('</table>');
    h.push('<ul class="note-list">');
    (META.honesty_notes || []).forEach(function (n) { h.push('<li>' + esc(n) + '</li>'); });
    h.push('<li><b>교육청·학교 공고</b>: 나라일터 실측 ' + SP_POSTINGS.length + '건(2026-12-25 스냅샷) — 내 조건의 자격증에 특수교사 자격증을 선택하면 홈에 <b>목록 매칭</b>으로 함께 표시됩니다. 자격 키워드 일치일 뿐 모집단위 판정(지원 가능 여부)이 아니며, 원문 공고 확인이 기준입니다. 실시간 수집 확대 예정.</li>');
    h.push('<li><b>실시간 공식 목록(교사·면허직 포함)</b>: 공공데이터포털 OpenAPI 4종에서 ' + esc(LIVE_N.snapshot) + '에 수집한 활성 공고 ' + fmtNum(LIVE_N.total) + '건(일반 ' + fmtNum(LIVE_N.general) + ' · 교사·면허직 ' + fmtNum(LIVE_N.license) + ') 중 일반 대구·경북 ' + fmtNum(LIVE_N.parsed) + '건은 첨부 공고문까지 판독해 요건을 정리했고(판정 아님), 나머지는 첨부 공고문을 아직 판독하지 않아 <b>공고 목록 · 원문 확인</b>으로만 표시합니다. 내 조건 맨 위의 <b>면허직 포함</b> 토글(기본 OFF)을 켜면 홈에 교사·면허직 팩트 전용 탭이 열리고, 바로 아래 직렬 칩(교사·특수교사·보건/간호·약사 등 실측 1건 이상인 직렬)으로 좁혀 볼 수 있으며 임의 판정은 하지 않습니다. 일반 공고·스펙업 추천에는 섞이지 않습니다.</li>');
    h.push('<li><b>급여</b>: 서울교육일자리포털은 API 급여 금액이 0(미제공)으로만 내려와 급여를 표시하지 않습니다(원문 확인). 클린아이에서 확인된 양수 급여만 표시하며, 금액이 없는 값은 표시하지 않습니다.</li>');
    h.push('<li>면허 필터: 결정적 재분류(단위명+필수조건)로 ' + (cn.pro_license_units + cn.check_required_units) + '개 단위 제외(전문면허직 ' + cn.pro_license_units + ' · 면허 확인 필요 ' + cn.check_required_units + '). 모델이 표시한 저장 플래그와 ' + cn.model_flag_disagree + '건 불일치.</li>');
    h.push('<li><b>전문면허직</b>: 의사·약사·간호사·변호사 등 ' + cn.pro_license_units + '단위는 지원 가능 여부를 임의 판정하지 않습니다. 내 조건 맨 위의 ‘면허직 포함’ 토글(기본 OFF)을 켜면 개별 모집단위는 ‘' + esc(PRO_DASH) + '’ 표시(' + esc(PRO_DASH_ARIA) + ')만, 공고 카드 펼침 상단 안내에 ‘원문 보기’ 링크 1개만 보여 줍니다. 일반 자격증 목록·스펙업 추천에는 섞이지 않습니다.</li>');
    h.push('<li>근무조건은 공고문 원문에서 정리한 내용이라 누락·오류가 있을 수 있습니다 — 원문 공고와 함께 확인하세요.</li>');
    h.push('<li>지역 표기가 다르게 적힌 단위(예: 충청·경상북도·김해·지방)는 희망 지역과 맞지 않는 것으로 보수적으로 처리돼요. 「지역 무관」을 켜거나 원문 공고에서 근무지를 확인하세요.</li>');
    h.push('<li>API 키 0 · 외부 요청 0 · 저장은 이 브라우저 localStorage에만.</li>');
    h.push('</ul>');
    h.push('<div class="sheet-actions"><button type="button" class="act-btn primary" data-action="sheet-close">닫기</button></div>');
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
    var screenLabel = rec ? '모집단위 상세' : (state.tab === 'home' ? '홈(공고 피드)' : state.tab === 'calendar' ? '플래너' : state.tab === 'status' ? '지원 현황' : '내 조건');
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
    var keys = Object.keys(state.statuses);
    if (!keys.length) { showToast('관심·지원 표시한 공고가 없어요. 먼저 ☆를 눌러 주세요.'); return null; }
    var items = keys.filter(function (k) { return !!UNIT_BY_KEY[k]; }).map(function (k) { return icsItemForUnit(UNIT_BY_KEY[k]); });
    var ics = buildICS(items);
    downloadText('nextjob-saved-deadlines-20261225.ics', ics, 'text/calendar');
    showToast('내 일정 ' + items.length + '건을 캘린더 파일로 저장했어요');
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
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) {
      var tabBtn = e.target.closest ? e.target.closest('.tab') : null;
      if (tabBtn) goTab(tabBtn.dataset.tab);
      return;
    }
    var action = el.dataset.action;
    var key = el.dataset.key;
    if (action === 'set-filter') { state.filter = el.dataset.filter; render(); }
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
    else if (action === 'onboarding-skip') skipOnboarding();
    else if (action === 'onboarding-submit') submitOnboarding();
    else if (action === 'ob-region') { obSel.region = el.dataset.val; renderOnboarding(); }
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
      showToast(cur === 'saved' ? '관심 저장 해제' : (cur === 'applied' ? '관심 저장으로 변경' : '관심 저장됨 ☆'));
      render();
    }
    else if (action === 'toggle-apply') {
      var cur2 = unitStatus(key);
      setUnitStatus(key, cur2 === 'applied' ? null : 'applied');
      showToast(cur2 === 'applied' ? '지원함 표시 해제' : '지원함으로 표시 ✓');
      render();
    }
    else if (action === 'toggle-clear') {
      setUnitStatus(key, null); showToast('표시 해제'); render();
    }
    else if (action === 'open-info') openInfoSheet();
    else if (action === 'open-parsed') { openParsedSheet(el.dataset.lid); }
    else if (action === 'specup-open') {
      var spHtml = specupSheetHtml(el.dataset.name);
      if (spHtml) openSheet(spHtml);
    }
    else if (action === 'specup-toggle') {
      var spName = el.dataset.name;
      if (state.openSpecup[spName]) delete state.openSpecup[spName]; else state.openSpecup[spName] = 1;
      render();
    }
    else if (action === 'specup-add') {
      var addName = el.dataset.name;
      if (addName && state.profile.licenses.indexOf(addName) === -1) {
        state.profile.licenses.push(addName);
        markCustom();
        state.certQuery = '';
        saveProfile();
        if (!$('sheetBackdrop').hidden) closeSheet();
        render();
        showToast(addName + ' 추가 · 지원 가능 +' + (el.dataset.n || '0') + '곳');
      }
    }
    else if (action === 'specup-goto-profile') {
      closeSheet();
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
    else if (action === 'planner-tab') { state.plannerTab = el.dataset.val === 'all' ? 'all' : 'mine'; state.calSelected = null; plannerSwitchAnim = true; render(); }
    else if (action === 'cal-open') { var cpid = el.dataset.pid; state.openPostings[cpid] = 1; goTab('home'); }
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
    else if (action === 'set-gender') { markCustom(); state.profile.gender = el.dataset.val; saveProfile(); render(); }
    else if (action === 'toggle-emp') { markCustom(); toggleArr(state.profile.employment_allowed, el.dataset.val); saveProfile(); render(); }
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
      render();
    }
    else if (action === 'license-cat-clear') {
      state.licenseCats = [];
      saveLicenseCats();
      state.liveL.limit = LIVE_PAGE_SIZE;
      render();
    }
    else if (action === 'home-track') {
      state.homeTrack = el.dataset.track === 'license' ? 'license' : 'general';
      render();
      var hm = $('main'); if (hm) hm.scrollTop = 0;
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
    else if (f === 'experience_years') state.profile.experience_years = String(t.value).trim() === '' ? 0 : clampInt(t.value, 0, 60, state.profile.experience_years);
    else if (f === 'education') state.profile.education = EDUS.indexOf(t.value) !== -1 ? t.value : state.profile.education;
    else if (f === 'region') state.profile.region = REGION_OPTIONS.indexOf(t.value) !== -1 ? t.value : state.profile.region;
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
    var skip = $('splashSkip');
    if (skip) skip.addEventListener('click', hideSplash);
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
