// DESIGN-RENDER-QUEUE-UI-1209: 대기열 응답 상태 분류(화면과 분리한 순수 함수).
// 401은 다시 로그인, 403 PROJECT_READ_NOT_APPROVED는 승인 요청 안내, 그 밖의 403은 권한 안내,
// 503은 연결 안내와 다시 조회로 나눈다. 로그인한 미승인 계정에 로그인 링크를 보여 주지 않는다.
export type QueueProblem = "login" | "notApproved" | "forbidden" | "unavailable" | "failed";

export function queueProblemFromResponse(status: number, body: unknown): QueueProblem {
  if (status === 401) return "login";
  if (status === 403) {
    const code = typeof body === "object" && body !== null && "code" in body ? (body as { code: unknown }).code : undefined;
    return code === "PROJECT_READ_NOT_APPROVED" ? "notApproved" : "forbidden";
  }
  if (status === 503) return "unavailable";
  return "failed";
}

// 다시 로그인해야 하는 상태에서만 다시 조회 단추를 숨긴다. 승인·권한은 바뀔 수 있어 다시 조회를 남긴다.
export const queueAllowsRetry = (kind: string) => kind !== "login";
