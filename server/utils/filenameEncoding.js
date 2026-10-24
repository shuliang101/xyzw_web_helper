// Multipart filename headers may contain UTF-8 bytes decoded as Latin-1.
// Only reverse that conversion when it is lossless; preserve valid Unicode names.
export const decodeUploadFilename = (value = "") => {
  const name = String(value || "");
  if (!name || [...name].some((char) => char.codePointAt(0) > 255)) return name;
  const bytes = Buffer.from(name, "latin1");
  const decoded = bytes.toString("utf8");
  return Buffer.from(decoded, "utf8").equals(bytes) ? decoded : name;
};
