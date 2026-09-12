export type SourceDoc = {
  id: string;
  path: string;
  name: string;
  numPages: number;
  title: string | null;
};

export type OutputItem = {
  uid: string;
  path: string;
  page: number;
  sourceName: string;
};
