import type { DevkitCheckResult, DevkitFailure } from "./devkit-client";

// DEVKIT-ADMIN-FRONT-1210: 배포키트 화면 안내 문구(서버 code → 우리말 한 줄). 키 값·주소 원문은 문구에 넣지 않는다.
export const devkitConcurrencyNote = "다른 창이나 기기에서 같은 키트의 백업·복원을 동시에 하지 마세요.";

export const devkitCheckMessages: Record<DevkitCheckResult["code"], string> = {
  ok: "사이트와 키트 DB가 모두 응답했어요.",
  site_unreachable: "사이트에 연결하지 못했어요. 주소를 확인해 주세요.",
  site_status: "사이트가 정상 응답(2xx·3xx)을 주지 않았어요.",
  site_blocked: "이 주소는 확인할 수 없는 주소예요(내부망·사설 주소는 막아 두었어요).",
  key_missing: "키트 DB 관리자 키가 없어 설치 상태는 확인하지 않았어요.",
  key_rejected: "키트 DB가 관리자 키를 거절했어요. 키를 다시 등록해 주세요.",
  not_installed: "키트 DB에 설치 확인 표가 없어요. 설치 마법사를 끝까지 실행했는지 확인해 주세요.",
  supabase_unreachable: "키트 DB(Supabase)에 연결하지 못했어요.",
  timed_out: "응답이 늦어 확인을 멈췄어요. 잠시 뒤 다시 확인해 주세요.",
};

const codeMessages: Record<string, string> = {
  storage_unavailable: "서버 설정 저장소에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  unknown_kit: "알 수 없는 키트예요.",
  invalid_input: "보낸 값의 형식이 맞지 않아요.",
  invalid_site_url: "사이트 주소를 받아들이지 않았어요. https로 시작하는 공개 주소만 등록할 수 있어요.",
  invalid_supabase_url: "키트 Supabase 주소를 받아들이지 않았어요. https로 시작하는 공개 주소만 등록할 수 있어요.",
  key_needs_supabase_url: "관리자 키를 저장하려면 키트 Supabase 주소도 함께 넣어 주세요.",
  key_needs_reentry: "키트 Supabase 주소를 바꾸면 관리자 키를 다시 넣어야 해요. '새 키로 바꾸기'를 골라 키를 함께 넣어 주세요.",
  stale: "다른 곳에서 먼저 바꿨어요. 최신 상태를 불러왔으니 확인한 뒤 다시 해 주세요.",
  not_registered: "먼저 사이트를 등록해 주세요.",
  key_missing: "키트 DB 관리자 키가 등록되어 있지 않아요.",
  no_kit_version: "아직 배포판이 없는 키트라 백업할 수 없어요.",
  changed: "백업하는 동안 키트 DB 행이 바뀌었어요. 잠시 뒤 다시 백업해 주세요.",
  busy: "이 키트에서 다른 작업이 실행 중이에요. 끝난 뒤 다시 시도해 주세요.",
  lease_lost: "실행 권한이 끊겨 멈췄어요. 잠시 뒤 다시 시도해 주세요.",
  key_rejected: "키트 DB가 관리자 키를 거절했어요. 키를 다시 등록해 주세요.",
  too_many_rows: "행이 너무 많아 한 번에 백업할 수 없어요.",
  too_large: "파일이 너무 커요.",
  confirm_required: "확인 글자가 맞지 않아 복원하지 않았어요.",
  unknown_backup: "이 관리자 페이지에서 만든 백업 파일이 아니에요(기록된 백업만 복원할 수 있어요).",
  kit_mismatch: "다른 키트의 백업 파일이에요.",
  version_mismatch: "지금 키트와 배포판이 다른 백업 파일이에요.",
  not_json: "백업 파일을 읽지 못했어요. 내려받은 .json 파일을 그대로 골라 주세요.",
  timed_out: "응답이 늦어 멈췄어요. 잠시 뒤 다시 시도해 주세요.",
  blocked: "이 주소는 확인할 수 없는 주소예요.",
  unreachable: "키트 DB에 연결하지 못했어요.",
  bad_response: "키트 DB 응답을 읽지 못했어요.",
  not_installed: "키트 DB에 설치 확인 표가 없어요.",
  supabase_unreachable: "키트 DB(Supabase)에 연결하지 못했어요.",
};

const opNames: Record<string, string> = { backup: "백업", restore: "복원" };

/** 실패 한 줄. restore_partial은 어느 표에서 멈췄는지와 이미 되넣은 표 수를 함께 적는다. busy·lease_lost는 DEVKIT-LEASE-1212 응답을 읽는다. */
export function devkitFailureText(outcome: DevkitFailure): string {
  if (outcome.kind === "login") return "로그인이 끝났어요. 다시 로그인해 주세요.";
  if (outcome.kind === "forbidden") return "이 계정에는 배포키트 운영 권한이 없어요.";
  if (outcome.kind === "lost") return "응답을 받지 못했어요. 처리됐을 수 있으니 최신 상태를 다시 불러와 확인해 주세요.";
  if (outcome.kind !== "code") return "요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
  if (outcome.code === "restore_partial") {
    const table = typeof outcome.extra?.failedTable === "string" ? outcome.extra.failedTable : "알 수 없는 표";
    const done = Array.isArray(outcome.extra?.done) ? outcome.extra.done.length : 0;
    return `복원이 '${table}' 표에서 멈췄어요. 그 앞 ${done}개 표는 되넣었고, '${table}' 표도 일부 행이 이미 들어갔을 수 있어요. 연결 확인으로 상태를 본 뒤 다시 복원할지 정해 주세요.`;
  }
  if (outcome.code === "busy") {
    const op = typeof outcome.extra?.op === "string" ? opNames[outcome.extra.op] : undefined;
    const after = typeof outcome.extra?.retryAfter === "number" ? outcome.extra.retryAfter : undefined;
    const what = op ? `다른 곳에서 이 키트의 ${op}을 실행 중이에요.` : "이 키트에서 다른 작업이 실행 중이에요.";
    return after === undefined ? `${what} 끝난 뒤 다시 시도해 주세요.` : `${what} 약 ${Math.max(1, after)}초 뒤 다시 시도해 주세요.`;
  }
  if (outcome.code === "lease_lost") {
    if (!Array.isArray(outcome.extra?.done)) return "백업하는 동안 실행 권한이 끊겨 멈췄어요. 백업 파일과 기록은 만들지 않았어요. 잠시 뒤 다시 백업해 주세요.";
    const done = outcome.extra.done.length;
    return `복원하는 동안 실행 권한이 끊겨 멈췄어요. 앞의 ${done}개 표는 되넣었고, 그다음 표부터는 쓰지 않았어요. 자동으로 다시 보내지 않았으니 연결 확인으로 상태를 본 뒤 다시 복원할지 정해 주세요.`;
  }
  return codeMessages[outcome.code] ?? "요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
}
