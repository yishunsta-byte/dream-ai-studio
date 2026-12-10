import "server-only";
// 배포키트 경로들이 함께 쓰는 처리기 한 벌(바쁨 표시를 경로 사이에 공유한다).
import { createDevkitHttp } from "./devkit-http";

export const devkitHandlers = createDevkitHttp();
