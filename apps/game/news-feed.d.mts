export type NewsEntry = {
  gid: string;
  date: string;
  title: string;
  description: string;
  image: string | null;
  link: string;
};

export type NewsHandlerOptions = {
  fetcher?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  now?: () => number;
};

export function parseCs2NewsFeed(payload: unknown): NewsEntry[];
export function createNewsHandler(
  options?: NewsHandlerOptions,
): (request: Request) => Promise<Response>;
export function newsFeedPlugin(): import("vite").Plugin;
