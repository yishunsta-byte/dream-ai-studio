import type { History, Task, WorkRequest } from "./model";
import type { DocumentSource, ProjectView } from "./projects";

export const devDocsSnapshots = "dream_dev_docs_snapshots";

export type PublishedProject = { project: ProjectView; refreshedAt: string };
export type WorkSnapshot = { tasks: Task[]; requests: WorkRequest[]; asOf: number };
export type PublishedHistory = Record<string, History[]>;
export type PublishedDocument = DocumentSource | { unavailable: true };
export type PublishedEntry = {
  item_key: string;
  payload: PublishedProject | WorkSnapshot | PublishedHistory | PublishedDocument;
};
