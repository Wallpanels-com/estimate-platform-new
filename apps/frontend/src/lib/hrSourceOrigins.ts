/** Verified source ancestry; no employee or candidate records. */
export type HRSourceOrigin = {
  parentTitle: string;
  parentUrl?: string;
  note: string;
  kind: "drive_folder" | "drive_shortcut" | "direct" | "unverified";
};
