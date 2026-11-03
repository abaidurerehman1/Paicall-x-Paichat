/** Files people attach to records (finance records, tasks): the types accepted and the size limit. */
export const FILE_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};
export const MAX_FILE_MB = 10;
