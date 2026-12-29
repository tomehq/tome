export interface AnalyticsSummary {
  totalPageViews: number;
  uniqueVisitors: number;
  topPages: { url: string; views: number }[];
  topReferrers: { referrer: string; count: number }[];
  viewsByDay: { date: string; views: number }[];
  totalSearches: number;
  topSearchQueries: { query: string; count: number }[];
  zeroResultQueries: { query: string; count: number }[];
  thumbsUp: number;
  thumbsDown: number;
  feedback: { id: string; pageId: string; rating: "up" | "down"; comment: string | null; createdAt: string }[];
}
